<?php

declare(strict_types=1);

namespace App\Modules\Notifications\Services;

use App\Modules\Realtime\Services\RealtimeBroker;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;

/**
 * Unified persistent in-app notification dispatcher for Staff & Suppliers.
 *
 * Persists structured records into `in_app_notifications` and immediately
 * publishes a `notification.created` event to `RealtimeBroker` for live SSE delivery.
 */
class InAppNotificationService
{
    /** @var list<string> */
    public const CATEGORIES = ['order', 'purchase', 'transfer', 'damage', 'delivery', 'system'];

    /**
     * Persist an in-app notification and emit a live SSE event via RealtimeBroker.
     *
     * @param  array<string, mixed>  $meta
     * @return array<string, mixed>|null
     */
    public static function dispatch(
        string $tenantId,
        string $category,
        string $eventKey,
        string $title,
        ?string $body = null,
        ?string $actionUrl = null,
        array $meta = [],
        ?string $storeId = null,
        string $audience = 'staff',
        ?string $recipientUserId = null,
        ?string $recipientSupplierId = null,
    ): ?array {
        $tenantId = trim($tenantId);
        if ($tenantId === '') {
            return null;
        }

        try {
            if (! Schema::hasTable('in_app_notifications')) {
                return null;
            }

            $normalizedAudience = strtolower(trim($audience)) === 'supplier' ? 'supplier' : 'staff';
            $rawCategory = strtolower(trim($category));
            $normalizedCategory = in_array($rawCategory, self::CATEGORIES, true)
                ? $rawCategory
                : ($rawCategory !== '' ? mb_substr($rawCategory, 0, 32) : 'system');
            $normalizedEventKey = mb_substr(trim($eventKey) ?: 'system.notice', 0, 80);
            $normalizedTitle = mb_substr(trim($title) ?: 'Notification', 0, 180);
            $normalizedBody = $body !== null && trim($body) !== '' ? trim($body) : null;
            $normalizedActionUrl = $actionUrl !== null && trim($actionUrl) !== ''
                ? mb_substr(trim($actionUrl), 0, 255)
                : null;
            $normalizedStoreId = $storeId !== null && trim($storeId) !== '' ? trim($storeId) : null;
            $normalizedUserId = $recipientUserId !== null && trim($recipientUserId) !== ''
                ? trim($recipientUserId)
                : null;
            $normalizedSupplierId = $recipientSupplierId !== null && trim($recipientSupplierId) !== ''
                ? trim($recipientSupplierId)
                : null;

            $id = (string) Str::uuid7();
            $now = now();

            DB::table('in_app_notifications')->insert([
                'id' => $id,
                'tenant_id' => $tenantId,
                'store_id' => $normalizedStoreId,
                'recipient_user_id' => $normalizedUserId,
                'recipient_supplier_id' => $normalizedSupplierId,
                'audience' => $normalizedAudience,
                'category' => $normalizedCategory,
                'event_key' => $normalizedEventKey,
                'title' => $normalizedTitle,
                'body' => $normalizedBody,
                'action_url' => $normalizedActionUrl,
                'meta_json' => $meta !== [] ? json_encode($meta) : null,
                'read_at' => null,
                'created_at' => $now,
                'updated_at' => $now,
            ]);

            $payload = [
                'id' => $id,
                'tenant_id' => $tenantId,
                'store_id' => $normalizedStoreId,
                'recipient_user_id' => $normalizedUserId,
                'recipient_supplier_id' => $normalizedSupplierId,
                'audience' => $normalizedAudience,
                'category' => $normalizedCategory,
                'event_key' => $normalizedEventKey,
                'title' => $normalizedTitle,
                'body' => $normalizedBody,
                'action_url' => $normalizedActionUrl,
                'meta' => $meta,
                'read_at' => null,
                'created_at' => $now->utc()->toIso8601ZuluString(),
            ];

            RealtimeBroker::publish(
                tenantId: $tenantId,
                topic: 'notification.created',
                payload: $payload,
                storeId: $normalizedStoreId,
                audience: $normalizedAudience,
                supplierId: $normalizedSupplierId,
                userId: $normalizedUserId,
            );

            return $payload;
        } catch (\Throwable $e) {
            Log::warning('In-app notification dispatch failed', [
                'tenant_id' => $tenantId,
                'event_key' => $eventKey,
                'error' => $e->getMessage(),
            ]);

            return null;
        }
    }
}
