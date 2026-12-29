<?php

namespace App\Support;

use App\Modules\Notifications\Services\InAppNotificationService;
use App\Modules\Notifications\Services\TenantNotificationService;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;

class WorkflowNotifier
{
    /**
     * Notify managers & owners when an approval task is created.
     */
    public static function notifyApprovalRequired(string $tenantId, object $task): void
    {
        $profile = TenantSettings::forTenant($tenantId);
        $matrix = $profile['notification_matrix']['approval_required'] ?? ['in_app' => true, 'email' => true];

        $managers = self::tenantManagers($tenantId);
        $deepLink = '/approvals?task='.$task->id;
        $title = 'Approval Required: '.($task->reason ?: ucfirst(str_replace('_', ' ', (string) $task->family)));
        $amountStr = isset($task->amount_paise) && $task->amount_paise > 0
            ? ' (₹'.number_format(((int) $task->amount_paise) / 100, 2).')'
            : '';

        if (! empty($matrix['in_app'])) {
            $familyStr = strtolower((string) ($task->family ?? 'approval'));
            $category = match (true) {
                str_contains($familyStr, 'purchase'), str_contains($familyStr, 'po'), str_contains($familyStr, 'requisition') => 'purchase',
                str_contains($familyStr, 'transfer') => 'transfer',
                str_contains($familyStr, 'damage') => 'damage',
                str_contains($familyStr, 'order') => 'order',
                default => 'system',
            };
            $storeId = isset($task->store_id) && $task->store_id ? (string) $task->store_id : null;
            $bodyText = "Action required on {$task->family}{$amountStr}. Open {$deepLink}";
            $meta = ['approval_id' => $task->id, 'family' => $task->family, 'url' => $deepLink];

            if ($managers->isNotEmpty()) {
                foreach ($managers as $mgr) {
                    InAppNotificationService::dispatch(
                        tenantId: $tenantId,
                        category: $category,
                        eventKey: 'approval.required',
                        title: $title,
                        body: $bodyText,
                        actionUrl: $deepLink,
                        meta: $meta,
                        storeId: $storeId,
                        audience: 'staff',
                        recipientUserId: (string) $mgr->id,
                    );
                }
            } else {
                InAppNotificationService::dispatch(
                    tenantId: $tenantId,
                    category: $category,
                    eventKey: 'approval.required',
                    title: $title,
                    body: $bodyText,
                    actionUrl: $deepLink,
                    meta: $meta,
                    storeId: $storeId,
                    audience: 'staff',
                );
            }
        }

        if (! empty($matrix['email']) && ! app()->environment('testing')) {
            foreach ($managers as $mgr) {
                if (! empty($mgr->email)) {
                    self::sendEmail($tenantId, (string) $mgr->email, $title, "Hello {$mgr->name},\n\n{$title}{$amountStr}.\n\nReview and decide at: {$deepLink}");
                }
            }
        }
    }

    /**
     * Automatically create & dispatch an RFQ to mapped (or active) suppliers when a PR is approved
     * and procurement.rfq_send_mode === 'auto'.
     */
    public static function createAutoRfqForRequisition(string $tenantId, object $pr, ?string $actorId = null): ?object
    {
        if (! Schema::hasTable('purchase_rfqs')) {
            return null;
        }
        $existing = DB::table('purchase_rfqs')
            ->where('tenant_id', $tenantId)
            ->where('requisition_id', $pr->id)
            ->first();
        if ($existing) {
            return $existing;
        }

        $profile = TenantSettings::forTenant($tenantId);
        $lines = DB::table('purchase_requisition_lines')->where('requisition_id', $pr->id)->get();
        $storeItemIds = $lines->pluck('store_item_id')->filter()->values()->all();

        $supplierIds = [];
        if (! empty($storeItemIds) && Schema::hasTable('supplier_products')) {
            $supplierIds = DB::table('supplier_products')
                ->where('tenant_id', $tenantId)
                ->whereIn('store_item_id', $storeItemIds)
                ->distinct()
                ->pluck('supplier_id')
                ->all();
        }
        if (empty($supplierIds)) {
            $supplierIds = DB::table('suppliers')
                ->where('tenant_id', $tenantId)
                ->whereNull('deleted_at')
                ->limit(10)
                ->pluck('id')
                ->all();
        }

        $rfqId = (string) Str::uuid7();
        $seq = DB::table('purchase_rfqs')->where('tenant_id', $tenantId)->count() + 1;
        $rfqNumber = 'RFQ-'.str_pad((string) $seq, 5, '0', STR_PAD_LEFT);

        DB::table('purchase_rfqs')->insert([
            'id' => $rfqId,
            'tenant_id' => $tenantId,
            'requisition_id' => $pr->id,
            'store_id' => $pr->store_id ?: (string) DB::table('stores')->where('tenant_id', $tenantId)->value('id'),
            'rfq_number' => $rfqNumber,
            'title' => "RFQ for {$pr->number}",
            'status' => empty($supplierIds) ? 'draft' : 'sent',
            'send_mode' => 'auto',
            'delivery_location_id' => $pr->store_id,
            'notes' => $pr->notes,
            'lines_json' => json_encode($lines->map(fn ($l) => [
                'store_item_id' => $l->store_item_id,
                'item_name' => $l->item_name,
                'qty' => (float) $l->qty,
                'estimated_unit_cost_paise' => (int) ($l->estimated_unit_cost_paise ?? 0),
            ])->all()),
            'sent_at' => empty($supplierIds) ? null : now(),
            'created_by' => $actorId,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        foreach ($supplierIds as $supId) {
            $channels = self::notifySupplierRfq($tenantId, $rfqId, $rfqNumber, (string) $supId, $profile);
            DB::table('purchase_rfq_suppliers')->insert([
                'id' => (string) Str::uuid7(),
                'tenant_id' => $tenantId,
                'rfq_id' => $rfqId,
                'supplier_id' => $supId,
                'status' => 'sent',
                'notified_channels_json' => json_encode($channels),
                'sent_at' => now(),
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }

        return DB::table('purchase_rfqs')->where('id', $rfqId)->first();
    }

    /**
     * Dispatch RFQ notification to a supplier over portal, email, and/or WhatsApp.
     *
     * @return list<string>
     */
    public static function notifySupplierRfq(string $tenantId, string $rfqId, string $rfqNumber, string $supplierId, ?array $profile = null): array
    {
        $channels = ['portal'];
        $supplier = DB::table('suppliers')->where('id', $supplierId)->where('tenant_id', $tenantId)->first();
        if (! $supplier) {
            return $channels;
        }
        $profile = $profile ?? TenantSettings::forTenant($tenantId);
        $pref = (string) ($supplier->preferred_notify_channel ?? 'both');
        $portalLink = UrlResolver::consoleUrl('/login', $tenantId);

        if (in_array($pref, ['email', 'both'], true) && ! empty($supplier->email)) {
            $channels[] = 'email';
            if (! app()->environment('testing')) {
                self::sendEmail(
                    $tenantId,
                    (string) $supplier->email,
                    "Request for Quotation: {$rfqNumber}",
                    "Hello {$supplier->name},\n\nYou have received a new Request for Quotation ({$rfqNumber}).\nPlease review the items and submit your quote in the Supplier Portal:\n{$portalLink}"
                );
            }
        }

        if (in_array($pref, ['whatsapp', 'both'], true) && ! empty($supplier->whatsapp_number ?: $supplier->phone)) {
            $channels[] = 'whatsapp';
            if (! app()->environment('testing')) {
                self::sendTenantWhatsApp(
                    $tenantId,
                    (string) ($supplier->whatsapp_number ?: $supplier->phone),
                    "New RFQ {$rfqNumber} received. Submit your quotation on the Supplier Portal: {$portalLink}"
                );
            }
        }

        return $channels;
    }

    public static function notifySupplierPo(string $tenantId, object $po): void
    {
        if (app()->environment('testing')) {
            return;
        }
        $supplier = DB::table('suppliers')->where('id', $po->supplier_id)->where('tenant_id', $tenantId)->first();
        if (! $supplier) {
            return;
        }
        $portalLink = UrlResolver::consoleUrl('/login', $tenantId);
        if (! empty($supplier->email)) {
            self::sendEmail(
                $tenantId,
                (string) $supplier->email,
                "Purchase Order Issued: {$po->number}",
                "Hello {$supplier->name},\n\nPurchase Order {$po->number} has been issued.\nPlease confirm acceptance and delivery schedule on the Supplier Portal:\n{$portalLink}"
            );
        }
        if (! empty($supplier->whatsapp_number ?: $supplier->phone)) {
            self::sendTenantWhatsApp(
                $tenantId,
                (string) ($supplier->whatsapp_number ?: $supplier->phone),
                "Purchase Order {$po->number} issued. Confirm delivery date in Supplier Portal: {$portalLink}"
            );
        }
    }

    public static function sendEmail(string $tenantId, string $to, string $subject, string $body): bool
    {
        $html = nl2br(htmlspecialchars($body, ENT_QUOTES, 'UTF-8'));
        $res = app(TenantNotificationService::class)->sendEmail(
            $tenantId,
            $to,
            $subject,
            "<div style=\"font-family:sans-serif;font-size:14px;line-height:1.6;color:#0f172a;\">{$html}</div>",
            ['event_key' => 'workflow.email']
        );

        return ($res['status'] ?? '') === 'sent';
    }

    public static function sendTenantWhatsApp(string $tenantId, string $phone, string $text): bool
    {
        $res = app(TenantNotificationService::class)->sendWhatsAppText(
            $tenantId,
            $phone,
            $text,
            ['event_key' => 'workflow.whatsapp']
        );

        return ($res['status'] ?? '') === 'sent';
    }

    public static function sendTenantSms(string $tenantId, string $phone, string $text): bool
    {
        $res = app(TenantNotificationService::class)->sendSms(
            $tenantId,
            $phone,
            $text,
            ['event_key' => 'workflow.sms']
        );

        return ($res['status'] ?? '') === 'sent';
    }

    /**
     * @return Collection<int, object>
     */
    private static function tenantManagers(string $tenantId)
    {
        if (! Schema::hasTable('model_has_roles') || ! Schema::hasTable('roles')) {
            return collect();
        }

        return DB::table('model_has_roles')
            ->join('roles', 'roles.id', '=', 'model_has_roles.role_id')
            ->join('users', 'users.id', '=', 'model_has_roles.model_id')
            ->where(function ($q) use ($tenantId) {
                $q->where('model_has_roles.tenant_id', $tenantId)
                    ->orWhere('roles.tenant_id', $tenantId);
            })
            ->whereIn('roles.name', ApprovalGate::MANAGER_ROLES)
            ->distinct()
            ->get(['users.id', 'users.name', 'users.email', 'roles.name as role']);
    }
}
