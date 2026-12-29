<?php

namespace App\Modules\Inventory\Support;

use App\Modules\Notifications\Services\InAppNotificationService;
use App\Modules\Notifications\Services\TenantNotificationService;
use App\Modules\Realtime\Services\RealtimeBroker;
use App\Modules\Tenancy\Http\Controllers\TenantProfileController;
use App\Support\TenantSettings;
use App\Support\UrlResolver;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use RuntimeException;

/**
 * 7-Stage Production Purchase Order Lifecycle State Machine:
 *   1. po_created          (retailer)
 *   2. quotation_sent      (supplier) -> retailer sees "PO Received / Quotation Received"
 *   3. quotation_accepted  (retailer) -> supplier sees "Quotation Accepted"
 *   4. order_confirmed     (supplier) -> retailer sees "Order Updated – Will be delivered soon"
 *   5. delivery_date_set   (supplier) -> repeatable; retailer notified on every update
 *   6. order_delivered     (supplier) -> generates delivery QR (if enabled) & GRN ready
 *   7. payment_clearance   (retailer) -> GRN accepted, moves to payment clearance
 */
class PurchaseLifecycleStateMachine
{
    public const STAGES = [
        'po_created',
        'quotation_sent',
        'quotation_accepted',
        'order_confirmed',
        'delivery_date_set',
        'order_delivered',
        'partially_received',
        'payment_clearance',
        'cancelled',
    ];

    /**
     * Allowed transitions: from_stage => [to_stage => required_actor_role]
     *
     * @var array<string, array<string, string>>
     */
    private const TRANSITIONS = [
        'po_created' => [
            'quotation_sent' => 'supplier',
            'order_confirmed' => 'supplier',
            'cancelled' => 'retailer',
        ],
        'quotation_sent' => [
            'quotation_sent' => 'supplier', // supplier can revise quotation
            'quotation_accepted' => 'retailer',
            'cancelled' => 'retailer',
        ],
        'quotation_accepted' => [
            'order_confirmed' => 'supplier',
            'delivery_date_set' => 'supplier',
            'cancelled' => 'retailer',
        ],
        'order_confirmed' => [
            'delivery_date_set' => 'supplier',
            'order_delivered' => 'supplier',
            'cancelled' => 'retailer',
        ],
        'delivery_date_set' => [
            'delivery_date_set' => 'supplier', // repeatable delivery date updates
            'order_delivered' => 'supplier',
            'cancelled' => 'retailer',
        ],
        'order_delivered' => [
            'partially_received' => 'retailer',
            'payment_clearance' => 'retailer',
        ],
        'partially_received' => [
            'delivery_date_set' => 'supplier',
            'order_delivered' => 'supplier',
            'partially_received' => 'retailer',
            'payment_clearance' => 'retailer',
            'cancelled' => 'retailer',
        ],
        'payment_clearance' => [],
        'cancelled' => [],
    ];

    public static function retailerLabel(string $stage): string
    {
        return match ($stage) {
            'po_created' => 'PO Created',
            'quotation_sent' => 'PO Received / Quotation Received',
            'quotation_accepted' => 'Quotation Accepted',
            'order_confirmed' => 'Order Updated – Will be delivered soon',
            'delivery_date_set' => 'Delivery Date Scheduled',
            'order_delivered' => 'Order Delivered (GRN Ready)',
            'partially_received' => 'Partially Received (GRN Open)',
            'payment_clearance' => 'GRN Accepted – Payment Clearance',
            'cancelled' => 'Cancelled',
            default => ucfirst(str_replace('_', ' ', $stage)),
        };
    }

    public static function supplierLabel(string $stage): string
    {
        return match ($stage) {
            'po_created' => 'New PO Received',
            'quotation_sent' => 'Quotation Sent',
            'quotation_accepted' => 'Quotation Accepted',
            'order_confirmed' => 'Order Updated / Confirmed',
            'delivery_date_set' => 'Delivery Date Set',
            'order_delivered' => 'Order Delivered',
            'partially_received' => 'Partially Received (Balance Pending)',
            'payment_clearance' => 'GRN Accepted – Payment Clearance',
            'cancelled' => 'Cancelled',
            default => ucfirst(str_replace('_', ' ', $stage)),
        };
    }

    /**
     * Validate and execute a lifecycle transition with audit logging and multi-channel notifications.
     *
     * @param  array<string, mixed>  $extraUpdates
     * @param  array<string, mixed>  $metadata
     */
    public static function transition(
        object $po,
        string $toStage,
        string $actorRole,
        ?string $actorUserId = null,
        ?string $note = null,
        array $extraUpdates = [],
        array $metadata = []
    ): object {
        if (! in_array($toStage, self::STAGES, true)) {
            throw new RuntimeException("Invalid lifecycle stage: {$toStage}.");
        }

        $updated = DB::transaction(function () use ($po, $toStage, $actorRole, $actorUserId, $note, $extraUpdates, $metadata): object {
            $locked = DB::table('purchase_orders')
                ->where('id', $po->id)
                ->lockForUpdate()
                ->first();
            if (! $locked) {
                throw new RuntimeException('Purchase order not found.');
            }

            $fromStage = (string) ($locked->lifecycle_stage ?? 'po_created');
            $allowedNext = self::TRANSITIONS[$fromStage] ?? [];
            if (! array_key_exists($toStage, $allowedNext)) {
                throw new RuntimeException(
                    "Invalid purchase order transition from '{$fromStage}' to '{$toStage}'."
                );
            }

            $requiredRole = $allowedNext[$toStage];
            if ($actorRole !== $requiredRole) {
                throw new RuntimeException(
                    "Only {$requiredRole} can transition a purchase order to '{$toStage}'."
                );
            }

            $updates = array_merge($extraUpdates, [
                'lifecycle_stage' => $toStage,
                'updated_at' => now(),
            ]);

            // Keep legacy status/supplier_stage columns synchronized for backwards compatibility
            if ($toStage === 'quotation_sent') {
                $updates['quotation_status'] = 'submitted';
                $updates['supplier_stage'] = 'quoted';
            } elseif ($toStage === 'quotation_accepted') {
                $updates['quotation_status'] = 'accepted';
                $updates['status'] = 'approved';
                $updates['supplier_stage'] = 'accepted';
            } elseif ($toStage === 'order_confirmed') {
                $updates['status'] = 'sent';
                $updates['supplier_stage'] = 'preparing';
                $updates['supplier_status'] = 'accepted';
                $updates['supplier_accepted_at'] = $locked->supplier_accepted_at ?? now();
            } elseif ($toStage === 'delivery_date_set') {
                $updates['supplier_stage'] = 'dispatched';
                $updates['supplier_status'] = 'dispatched';
                $updates['supplier_dispatched_at'] = $locked->supplier_dispatched_at ?? now();
            } elseif ($toStage === 'order_delivered') {
                $updates['supplier_stage'] = 'delivered';
                $updates['supplier_status'] = 'delivered';
                // Generate Delivery QR token if tenant has Supplier Delivery QR enabled (default true)
                $storeSettingsRaw = DB::table('stores')->where('id', $locked->store_id)->value('settings');
                $storeSettings = is_string($storeSettingsRaw) ? (json_decode($storeSettingsRaw, true) ?: []) : [];
                $qrEnabled = ($storeSettings['tenant']['supplierDeliveryQrEnabled'] ?? true) !== false;
                if ($qrEnabled && empty($locked->delivery_qr_token)) {
                    $updates['delivery_qr_token'] = 'GRN-'.strtoupper(Str::random(24));
                }
            } elseif ($toStage === 'payment_clearance') {
                $updates['grn_accepted_at'] = now();
                $updates['payment_clearance_at'] = now();
            } elseif ($toStage === 'cancelled') {
                $updates['status'] = 'cancelled';
            }

            DB::table('purchase_orders')->where('id', $locked->id)->update($updates);

            self::recordLog(
                (string) $locked->tenant_id,
                (string) $locked->id,
                $fromStage,
                $toStage,
                $actorUserId,
                $actorRole,
                $note,
                $metadata
            );

            return DB::table('purchase_orders')->where('id', $locked->id)->first() ?? $locked;
        });

        self::dispatchNotifications($updated, $toStage, $note, $metadata);

        return $updated;
    }

    /**
     * Record initial PO Created audit log and immediately notify Supplier.
     */
    public static function recordCreated(object $po, ?string $actorUserId = null): void
    {
        self::recordLog(
            (string) $po->tenant_id,
            (string) $po->id,
            null,
            'po_created',
            $actorUserId,
            'retailer',
            'Purchase order created and sent to supplier.'
        );

        self::dispatchNotifications($po, 'po_created');
    }

    /**
     * @param  array<string, mixed>  $metadata
     */
    public static function recordLog(
        string $tenantId,
        string $poId,
        ?string $fromStage,
        string $toStage,
        ?string $actorUserId,
        string $actorRole,
        ?string $note = null,
        array $metadata = []
    ): void {
        if (! Schema::hasTable('purchase_order_status_logs')) {
            return;
        }
        DB::table('purchase_order_status_logs')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenantId,
            'purchase_order_id' => $poId,
            'from_stage' => $fromStage,
            'to_stage' => $toStage,
            'actor_user_id' => $actorUserId,
            'actor_role' => $actorRole,
            'note' => $note,
            'metadata_json' => $metadata !== [] ? json_encode($metadata) : null,
            'created_at' => now(),
        ]);
    }

    /**
     * @param  array<string, mixed>  $metadata
     */
    public static function dispatchNotifications(object $po, string $stage, ?string $note = null, array $metadata = []): void
    {
        try {
            $tenantId = (string) $po->tenant_id;
            $eventKey = $stage === 'payment_clearance' ? 'grn_accepted' : $stage;
            $profile = TenantSettings::forTenant($tenantId);
            $matrix = TenantProfileController::mergeSupplierNotificationDefaults(
                is_array($profile['supplier_order_events'] ?? null) ? $profile['supplier_order_events'] : []
            );
            $toggles = $matrix[$eventKey] ?? ['email' => true, 'sms' => true, 'whatsapp' => true];

            $notifySupplier = in_array($stage, ['po_created', 'quotation_accepted', 'partially_received', 'payment_clearance', 'cancelled'], true);
            $appUrl = UrlResolver::consoleUrl('', $tenantId);
            $poId = (string) $po->id;
            $poNum = (string) ($po->number ?? $po->id);
            $storeId = ! empty($po->store_id) ? (string) $po->store_id : null;
            $supplierId = ! empty($po->supplier_id) ? (string) $po->supplier_id : null;

            $supplier = $supplierId !== null
                ? DB::table('suppliers')->where('id', $supplierId)->first()
                : null;
            $store = $storeId !== null
                ? DB::table('stores')->where('id', $storeId)->first()
                : null;

            $actionUrl = $notifySupplier
                ? "{$appUrl}/suppliers/orders/{$poId}"
                : "{$appUrl}/purchases/{$poId}";

            $deliveryInfo = ! empty($metadata['delivery_date'])
                ? " Expected delivery: {$metadata['delivery_date']}."
                : (! empty($po->supplier_delivery_date) ? " Delivery date: {$po->supplier_delivery_date}." : '');

            $label = $notifySupplier ? self::supplierLabel($stage) : self::retailerLabel($stage);
            $subject = "[{$poNum}] {$label}";
            $inAppBody = "Purchase Order {$poNum} status updated to: {$label}.{$deliveryInfo}"
                .($note ? " Note: {$note}." : '');
            $text = $inAppBody." Respond / view details: {$actionUrl}";

            $inAppActionPath = $notifySupplier ? "/suppliers/orders/{$poId}" : "/purchases/{$poId}";
            $inAppMeta = array_merge($metadata, [
                'purchase_order_id' => $poId,
                'po_number' => $poNum,
                'stage' => $stage,
                'status' => (string) ($po->status ?? ''),
                'supplier_id' => $supplierId,
                'store_id' => $storeId,
            ]);

            if (! $notifySupplier || $supplierId !== null) {
                InAppNotificationService::dispatch(
                    tenantId: $tenantId,
                    category: 'purchase',
                    eventKey: "po.{$stage}",
                    title: $subject,
                    body: $inAppBody,
                    actionUrl: $inAppActionPath,
                    meta: $inAppMeta,
                    storeId: $storeId,
                    audience: $notifySupplier ? 'supplier' : 'staff',
                    recipientUserId: null,
                    recipientSupplierId: $notifySupplier ? $supplierId : null,
                );
            }

            $rtPayload = [
                'purchase_order_id' => $poId,
                'po_number' => $poNum,
                'stage' => $stage,
                'status' => (string) ($po->status ?? ''),
                'supplier_id' => $supplierId,
                'store_id' => $storeId,
            ];
            RealtimeBroker::publish(
                tenantId: $tenantId,
                topic: 'po.updated',
                payload: $rtPayload,
                storeId: $storeId,
                audience: 'staff',
            );
            if ($supplierId !== null) {
                RealtimeBroker::publish(
                    tenantId: $tenantId,
                    topic: 'po.updated',
                    payload: $rtPayload,
                    storeId: $storeId,
                    audience: 'supplier',
                    supplierId: $supplierId,
                );
            }

            $html = "<div style='font-family:sans-serif;max-width:560px;padding:20px;'>"
                ."<h3 style='margin:0 0 8px;'>Purchase Order {$poNum}</h3>"
                ."<p style='margin:0 0 12px;'>Status: <strong>{$label}</strong></p>"
                .($deliveryInfo !== '' ? "<p style='margin:0 0 12px;'>{$deliveryInfo}</p>" : '')
                .($note ? "<p style='margin:0 0 12px;'>Note: ".htmlspecialchars($note, ENT_QUOTES, 'UTF-8').'</p>' : '')
                ."<p><a href='{$actionUrl}' style='display:inline-block;background:#7c3aed;color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none;font-weight:600;'>Open Order &amp; Respond</a></p>"
                .'</div>';

            $notifier = app(TenantNotificationService::class);

            if ($notifySupplier && $supplier) {
                $targetEmail = trim((string) ($supplier->email ?? ''));
                $targetSmsPhone = trim((string) ($supplier->phone ?: ($supplier->whatsapp_number ?? '')));
                $targetWhatsappPhone = trim((string) ($supplier->whatsapp_number ?: ($supplier->phone ?? '')));
            } else {
                $owner = DB::table('users as u')
                    ->join('staff_profiles as sp', 'sp.user_id', '=', 'u.id')
                    ->where('sp.tenant_id', $tenantId)
                    ->orderBy('sp.created_at')
                    ->first(['u.id', 'u.email', 'u.phone_e164']);
                $targetEmail = trim((string) ($store->email ?? ($owner->email ?? '')));
                $targetSmsPhone = trim((string) ($store->phone ?? ($owner->phone_e164 ?? '')));
                $targetWhatsappPhone = $targetSmsPhone;
            }

            $opts = [
                'store_id' => (string) ($po->store_id ?? ''),
                'event_key' => "po.{$stage}",
                'reference_id' => (string) $po->id,
            ];

            if ($toggles['email'] && $targetEmail !== '' && filter_var($targetEmail, FILTER_VALIDATE_EMAIL)) {
                $notifier->sendEmail($tenantId, $targetEmail, $subject, $html, $opts);
            }
            if ($toggles['sms'] && $targetSmsPhone !== '') {
                $notifier->sendTenantSmsOrFallback($tenantId, $targetSmsPhone, $text, $opts);
            }
            if ($toggles['whatsapp'] && $targetWhatsappPhone !== '') {
                $notifier->sendWhatsAppText($tenantId, $targetWhatsappPhone, $text, $opts);
            }
        } catch (\Throwable) {
            // Notifications never abort state transitions
        }
    }
}
