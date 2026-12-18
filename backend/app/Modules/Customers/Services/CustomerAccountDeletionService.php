<?php

declare(strict_types=1);

namespace App\Modules\Customers\Services;

use App\Support\AuditLog;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use RuntimeException;

final class CustomerAccountDeletionService
{
    /**
     * Evaluate live financial & operational blockers preventing erasure of a customer account.
     *
     * @return array{
     *     khata_balance_paise: int,
     *     wallet_balance_paise: int,
     *     open_orders_count: int,
     *     open_returns_count: int,
     *     pending_utrs_count: int,
     *     can_delete: bool
     * }
     */
    public function evaluateBlockers(string $tenantId, object $customer): array
    {
        $customerId = (string) $customer->id;
        $phoneVariants = $this->phoneVariants($customer->phone_e164 ?? null);

        $khataBalancePaise = (int) ($customer->khata_balance_paise ?? 0);

        $walletBalancePaise = 0;
        if (Schema::hasTable('customer_wallets')) {
            $walletBalancePaise = (int) DB::table('customer_wallets')
                ->where('tenant_id', $tenantId)
                ->where('customer_id', $customerId)
                ->sum('balance_paise');
        }

        $openOrdersCount = 0;
        if (Schema::hasTable('orders')) {
            $hasOrderCustomerId = Schema::hasColumn('orders', 'customer_id');
            $openOrdersCount = (int) DB::table('orders')
                ->where('tenant_id', $tenantId)
                ->whereNotIn('status', ['delivered', 'picked_up', 'cancelled', 'rejected', 'completed'])
                ->where(function ($q) use ($customerId, $phoneVariants, $hasOrderCustomerId): void {
                    if ($hasOrderCustomerId) {
                        $q->where('customer_id', $customerId);
                        if ($phoneVariants !== []) {
                            $q->orWhereIn('customer_phone', $phoneVariants);
                        }
                    } elseif ($phoneVariants !== []) {
                        $q->whereIn('customer_phone', $phoneVariants);
                    } else {
                        $q->whereRaw('1 = 0');
                    }
                })
                ->count();
        }

        $openReturnsCount = 0;
        if (Schema::hasTable('order_returns')) {
            $openReturnsCount = (int) DB::table('order_returns')
                ->where('tenant_id', $tenantId)
                ->whereNotIn('status', ['refunded', 'rejected', 'cancelled', 'closed'])
                ->where(function ($q) use ($customerId, $phoneVariants): void {
                    $q->where('customer_id', $customerId);
                    if ($phoneVariants !== []) {
                        $q->orWhereIn('requester_phone', $phoneVariants);
                    }
                })
                ->count();
        }

        $pendingUtrsCount = 0;
        if (Schema::hasTable('customer_portal_payments')) {
            $pendingUtrsCount = (int) DB::table('customer_portal_payments')
                ->where('tenant_id', $tenantId)
                ->where('customer_id', $customerId)
                ->whereIn('status', ['pending', 'pending_verification'])
                ->count();
        }

        $canDelete = $khataBalancePaise === 0
            && $walletBalancePaise === 0
            && $openOrdersCount === 0
            && $openReturnsCount === 0
            && $pendingUtrsCount === 0;

        return [
            'khata_balance_paise' => $khataBalancePaise,
            'wallet_balance_paise' => $walletBalancePaise,
            'open_orders_count' => $openOrdersCount,
            'open_returns_count' => $openReturnsCount,
            'pending_utrs_count' => $pendingUtrsCount,
            'can_delete' => $canDelete,
        ];
    }

    /**
     * Fetch the most recent deletion request for a customer.
     */
    public function getLatestRequest(string $tenantId, string $customerId): ?object
    {
        if (! Schema::hasTable('customer_deletion_requests')) {
            return null;
        }

        $row = DB::table('customer_deletion_requests')
            ->where('tenant_id', $tenantId)
            ->where('customer_id', $customerId)
            ->orderByDesc('requested_at')
            ->orderByDesc('created_at')
            ->first();

        if ($row) {
            $row->blockers_snapshot = $this->decodeJson($row->blockers_snapshot ?? null);
        }

        return $row;
    }

    /**
     * Submit a customer account deletion request (idempotent while a pending request already exists).
     *
     * @return array{request: object, blockers: array<string, mixed>, already_pending: bool}
     */
    public function submitRequest(
        string $tenantId,
        object $customer,
        string $requestedVia,
        ?string $reason = null,
    ): array {
        $blockers = $this->evaluateBlockers($tenantId, $customer);
        $cleanReason = $reason !== null && trim($reason) !== '' ? trim($reason) : null;

        $existingPending = DB::table('customer_deletion_requests')
            ->where('tenant_id', $tenantId)
            ->where('customer_id', $customer->id)
            ->where('status', 'pending')
            ->orderByDesc('requested_at')
            ->first();

        if ($existingPending) {
            $updates = [
                'blockers_snapshot' => json_encode($blockers),
                'updated_at' => now(),
            ];
            if ($cleanReason !== null && ($existingPending->reason === null || trim((string) $existingPending->reason) === '')) {
                $updates['reason'] = $cleanReason;
            }
            DB::table('customer_deletion_requests')->where('id', $existingPending->id)->update($updates);

            $fresh = DB::table('customer_deletion_requests')->where('id', $existingPending->id)->first();
            if ($fresh) {
                $fresh->blockers_snapshot = $blockers;
            }

            return [
                'request' => $fresh ?? $existingPending,
                'blockers' => $blockers,
                'already_pending' => true,
            ];
        }

        $id = (string) Str::uuid7();
        $now = now();

        DB::table('customer_deletion_requests')->insert([
            'id' => $id,
            'tenant_id' => $tenantId,
            'customer_id' => $customer->id,
            'requested_via' => $requestedVia,
            'reason' => $cleanReason,
            'status' => 'pending',
            'blockers_snapshot' => json_encode($blockers),
            'requested_at' => $now,
            'created_at' => $now,
            'updated_at' => $now,
        ]);

        AuditLog::write($tenantId, null, 'customer.deletion_requested', $id, [
            'customer_id' => (string) $customer->id,
            'requested_via' => $requestedVia,
            'can_delete' => $blockers['can_delete'],
        ]);

        $created = DB::table('customer_deletion_requests')->where('id', $id)->first();
        if ($created) {
            $created->blockers_snapshot = $blockers;
        }

        return [
            'request' => $created,
            'blockers' => $blockers,
            'already_pending' => false,
        ];
    }

    /**
     * Cancel an active pending deletion request submitted by the customer.
     */
    public function cancelRequest(string $tenantId, string $customerId): ?object
    {
        $pending = DB::table('customer_deletion_requests')
            ->where('tenant_id', $tenantId)
            ->where('customer_id', $customerId)
            ->where('status', 'pending')
            ->orderByDesc('requested_at')
            ->first();

        if (! $pending) {
            return null;
        }

        DB::table('customer_deletion_requests')->where('id', $pending->id)->update([
            'status' => 'cancelled',
            'updated_at' => now(),
        ]);

        AuditLog::write($tenantId, null, 'customer.deletion_cancelled', (string) $pending->id, [
            'customer_id' => $customerId,
        ]);

        $fresh = DB::table('customer_deletion_requests')->where('id', $pending->id)->first();
        if ($fresh) {
            $fresh->blockers_snapshot = $this->decodeJson($fresh->blockers_snapshot ?? null);
        }

        return $fresh;
    }

    /**
     * Execute GST-safe erasure for an approved deletion request (Q4 = Option A):
     *  - Re-checks all live blockers under FOR UPDATE lock; throws 409 ('conflict.deletion_blocked') if any non-zero.
     *  - Hard-deletes ephemeral personal data & redacts marketing/closed support ticket PII.
     *  - If ZERO GST/financial rows exist -> hard-deletes the customers row permanently.
     *  - If ANY GST/financial rows exist -> permanently anonymizes all PII & sets deleted_at = now()
     *    while preserving GST tax invoices & financial ledgers intact and freeing phone_e164 immediately.
     *
     * @return array{
     *     customer_id: string,
     *     erasure_mode: string,
     *     had_financial_records: bool,
     *     blockers: array<string, mixed>,
     *     blocked?: bool
     * }
     */
    public function executeApprovedErasure(
        string $tenantId,
        object $customer,
        string $reviewerId,
        ?string $requestId = null,
        ?string $reviewNotes = null,
    ): array {
        $result = DB::transaction(function () use ($tenantId, $customer, $reviewerId, $requestId, $reviewNotes): array {
            $lockedCustomer = DB::table('customers')
                ->where('id', $customer->id)
                ->where('tenant_id', $tenantId)
                ->lockForUpdate()
                ->first();

            if (! $lockedCustomer || $lockedCustomer->deleted_at !== null) {
                throw new RuntimeException('resource.not_found:Customer not found or already deleted.');
            }

            $blockers = $this->evaluateBlockers($tenantId, $lockedCustomer);
            if (! $blockers['can_delete']) {
                return [
                    'blocked' => true,
                    'customer_id' => (string) $lockedCustomer->id,
                    'erasure_mode' => 'blocked',
                    'had_financial_records' => false,
                    'blockers' => $blockers,
                ];
            }

            $customerId = (string) $lockedCustomer->id;
            $phoneVariants = $this->phoneVariants($lockedCustomer->phone_e164 ?? null);
            $email = strtolower(trim((string) ($lockedCustomer->email ?? '')));
            $tenantStoreIds = DB::table('stores')
                ->where('tenant_id', $tenantId)
                ->pluck('id')
                ->all();

            // 1. Hard-delete personal & ephemeral data
            if (Schema::hasTable('customer_sessions')) {
                DB::table('customer_sessions')
                    ->where('tenant_id', $tenantId)
                    ->where('customer_id', $customerId)
                    ->delete();
            }

            if (Schema::hasTable('customer_addresses')) {
                DB::table('customer_addresses')
                    ->where('tenant_id', $tenantId)
                    ->where('customer_id', $customerId)
                    ->delete();
            }

            if (Schema::hasTable('customer_favourites') && $phoneVariants !== []) {
                DB::table('customer_favourites')
                    ->where('tenant_id', $tenantId)
                    ->whereIn('phone_e164', $phoneVariants)
                    ->delete();
            }

            if (Schema::hasTable('customer_otps') && $phoneVariants !== [] && $tenantStoreIds !== []) {
                DB::table('customer_otps')
                    ->whereIn('store_id', $tenantStoreIds)
                    ->whereIn('phone', $phoneVariants)
                    ->delete();
            }

            if (Schema::hasTable('push_device_tokens')) {
                DB::table('push_device_tokens')
                    ->where('tenant_id', $tenantId)
                    ->where('customer_id', $customerId)
                    ->delete();
            }

            if (Schema::hasTable('customer_segment_members')) {
                DB::table('customer_segment_members')
                    ->where('customer_id', $customerId)
                    ->delete();
            }

            if (Schema::hasTable('customer_feedback')) {
                DB::table('customer_feedback')
                    ->where('tenant_id', $tenantId)
                    ->where('customer_id', $customerId)
                    ->delete();
            }

            // 2. Redact PII in marketing logs & closed/resolved support tickets
            if (Schema::hasTable('marketing_campaign_recipients')) {
                DB::table('marketing_campaign_recipients')
                    ->where('tenant_id', $tenantId)
                    ->where(function ($q) use ($customerId, $phoneVariants, $email): void {
                        $q->where('customer_id', $customerId);
                        if ($phoneVariants !== []) {
                            $q->orWhereIn('destination', $phoneVariants);
                        }
                        if ($email !== '') {
                            $q->orWhereRaw('LOWER(destination) = ?', [$email]);
                        }
                    })
                    ->update([
                        'recipient_name' => null,
                        'destination' => 'redacted',
                        'customer_id' => null,
                        'updated_at' => now(),
                    ]);
            }

            if (Schema::hasTable('marketing_automation_logs')) {
                DB::table('marketing_automation_logs')
                    ->where('tenant_id', $tenantId)
                    ->where(function ($q) use ($customerId, $phoneVariants, $email): void {
                        $q->where('customer_id', $customerId);
                        if ($phoneVariants !== []) {
                            $q->orWhereIn('destination', $phoneVariants);
                        }
                        if ($email !== '') {
                            $q->orWhereRaw('LOWER(destination) = ?', [$email]);
                        }
                    })
                    ->update([
                        'destination' => 'redacted',
                        'customer_id' => null,
                    ]);
            }

            if (Schema::hasTable('support_tickets')) {
                $closedTickets = DB::table('support_tickets')
                    ->where('tenant_id', $tenantId)
                    ->whereIn('status', ['resolved', 'closed'])
                    ->where(function ($q) use ($customerId, $phoneVariants, $email): void {
                        $added = false;
                        if ($phoneVariants !== []) {
                            $q->whereIn('requester_phone', $phoneVariants);
                            $added = true;
                        }
                        if ($email !== '') {
                            if ($added) {
                                $q->orWhereRaw('LOWER(requester_email) = ?', [$email]);
                            } else {
                                $q->whereRaw('LOWER(requester_email) = ?', [$email]);
                                $added = true;
                            }
                        }
                        if ($added) {
                            $q->orWhereRaw('CAST(metadata AS TEXT) LIKE ?', ['%'.$customerId.'%']);
                        } else {
                            $q->whereRaw('CAST(metadata AS TEXT) LIKE ?', ['%'.$customerId.'%']);
                        }
                    })
                    ->pluck('id')
                    ->all();

                if ($closedTickets !== []) {
                    DB::table('support_tickets')
                        ->whereIn('id', $closedTickets)
                        ->update([
                            'requester_name' => 'Deleted Customer',
                            'requester_email' => null,
                            'requester_phone' => null,
                            'updated_at' => now(),
                        ]);
                }
            }

            // 3. Check if ANY GST tax / financial records exist for this customer
            $hasSales = Schema::hasTable('sales')
                && DB::table('sales')
                    ->where('tenant_id', $tenantId)
                    ->where('customer_id', $customerId)
                    ->exists();

            $hasOrders = false;
            if (Schema::hasTable('orders')) {
                $hasOrderCustomerId = Schema::hasColumn('orders', 'customer_id');
                $hasOrders = DB::table('orders')
                    ->where('tenant_id', $tenantId)
                    ->where(function ($q) use ($customerId, $phoneVariants, $hasOrderCustomerId): void {
                        if ($hasOrderCustomerId) {
                            $q->where('customer_id', $customerId);
                            if ($phoneVariants !== []) {
                                $q->orWhereIn('customer_phone', $phoneVariants);
                            }
                        } elseif ($phoneVariants !== []) {
                            $q->whereIn('customer_phone', $phoneVariants);
                        } else {
                            $q->whereRaw('1 = 0');
                        }
                    })
                    ->exists();
            }

            $hasKhataEntries = Schema::hasTable('khata_entries')
                && DB::table('khata_entries')
                    ->where('tenant_id', $tenantId)
                    ->where('customer_id', $customerId)
                    ->exists();

            $hasWalletTransactions = Schema::hasTable('wallet_transactions')
                && DB::table('wallet_transactions')
                    ->where('tenant_id', $tenantId)
                    ->where('customer_id', $customerId)
                    ->exists();

            $hasOrderReturns = Schema::hasTable('order_returns')
                && DB::table('order_returns')
                    ->where('tenant_id', $tenantId)
                    ->where(function ($q) use ($customerId, $phoneVariants): void {
                        $q->where('customer_id', $customerId);
                        if ($phoneVariants !== []) {
                            $q->orWhereIn('requester_phone', $phoneVariants);
                        }
                    })
                    ->exists();

            $hasFinancialRecords = $hasSales || $hasOrders || $hasKhataEntries || $hasWalletTransactions || $hasOrderReturns;
            $now = now();

            if (! $hasFinancialRecords) {
                // Zero GST / financial records -> permanently hard-delete the customer row & zero-balance sidecars
                if (Schema::hasTable('customer_wallets')) {
                    DB::table('customer_wallets')
                        ->where('tenant_id', $tenantId)
                        ->where('customer_id', $customerId)
                        ->delete();
                }
                if (Schema::hasTable('loyalty_entries')) {
                    DB::table('loyalty_entries')
                        ->where('tenant_id', $tenantId)
                        ->where('customer_id', $customerId)
                        ->delete();
                }
                if (Schema::hasTable('customer_portal_payments')) {
                    DB::table('customer_portal_payments')
                        ->where('tenant_id', $tenantId)
                        ->where('customer_id', $customerId)
                        ->delete();
                }

                DB::table('customers')
                    ->where('id', $customerId)
                    ->where('tenant_id', $tenantId)
                    ->delete();

                $erasureMode = 'hard_deleted';
            } else {
                // Q4 = Option A: GST tax / financial rows exist -> permanently anonymize ALL PII & soft-delete
                // while retaining GST tax invoices & financial ledgers intact and freeing phone_e164 immediately.
                $anonUpdates = [
                    'name' => 'Deleted Customer',
                    'phone_e164' => null,
                    'email' => null,
                    'deleted_at' => $now,
                    'updated_at' => $now,
                ];
                if (Schema::hasColumn('customers', 'gstin')) {
                    $anonUpdates['gstin'] = null;
                }
                if (Schema::hasColumn('customers', 'portal_password_hash')) {
                    $anonUpdates['portal_password_hash'] = null;
                }
                if (Schema::hasColumn('customers', 'google_sub')) {
                    $anonUpdates['google_sub'] = null;
                }
                if (Schema::hasColumn('customers', 'loyalty_points')) {
                    $anonUpdates['loyalty_points'] = 0;
                }

                DB::table('customers')
                    ->where('id', $customerId)
                    ->where('tenant_id', $tenantId)
                    ->update($anonUpdates);

                $erasureMode = 'anonymized_gst_retained';
            }

            $safeReviewerId = trim($reviewerId) !== '' ? trim($reviewerId) : null;

            if ($requestId !== null && Schema::hasTable('customer_deletion_requests')) {
                DB::table('customer_deletion_requests')
                    ->where('id', $requestId)
                    ->where('tenant_id', $tenantId)
                    ->update([
                        'status' => 'completed',
                        'blockers_snapshot' => json_encode($blockers),
                        'reviewed_by' => $safeReviewerId,
                        'review_notes' => $reviewNotes,
                        'reviewed_at' => $now,
                        'completed_at' => $now,
                        'updated_at' => $now,
                    ]);
            }

            AuditLog::write($tenantId, $safeReviewerId, 'customer.deletion_approved', $requestId ?? $customerId, [
                'customer_id' => $customerId,
                'erasure_mode' => $erasureMode,
                'had_financial_records' => $hasFinancialRecords,
            ]);

            return [
                'blocked' => false,
                'customer_id' => $customerId,
                'erasure_mode' => $erasureMode,
                'had_financial_records' => $hasFinancialRecords,
                'blockers' => $blockers,
            ];
        });

        if (! empty($result['blocked']) && $requestId !== null && Schema::hasTable('customer_deletion_requests')) {
            DB::table('customer_deletion_requests')
                ->where('id', $requestId)
                ->where('tenant_id', $tenantId)
                ->update([
                    'blockers_snapshot' => json_encode($result['blockers']),
                    'updated_at' => now(),
                ]);
        }

        return $result;
    }

    /**
     * Build unique normalized phone variants for reliable cross-table cleanup/matching.
     *
     * @return list<string>
     */
    private function phoneVariants(?string $rawPhone): array
    {
        $raw = trim((string) ($rawPhone ?? ''));
        if ($raw === '') {
            return [];
        }

        $variants = [$raw];
        $digits = preg_replace('/\D+/', '', $raw) ?? '';
        if ($digits !== '') {
            $variants[] = $digits;
            if (strlen($digits) >= 10) {
                $last10 = substr($digits, -10);
                $variants[] = $last10;
                $variants[] = '+91'.$last10;
                $variants[] = '91'.$last10;
            }
        }

        return array_values(array_unique(array_filter($variants, static fn (string $v): bool => $v !== '')));
    }

    /**
     * @return array<string, mixed>|null
     */
    private function decodeJson(mixed $value): ?array
    {
        if (is_array($value)) {
            return $value;
        }
        if (is_string($value) && trim($value) !== '') {
            $decoded = json_decode($value, true);

            return is_array($decoded) ? $decoded : null;
        }

        return null;
    }
}
