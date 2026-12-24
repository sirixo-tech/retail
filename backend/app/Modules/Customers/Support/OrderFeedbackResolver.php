<?php

declare(strict_types=1);

namespace App\Modules\Customers\Support;

use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

final class OrderFeedbackResolver
{
    /**
     * Batch-fetch persisted delivery ratings keyed by order_id (single query, zero N+1).
     *
     * @param  list<string>  $orderIds
     * @return array<string, array{id: string, rating: int, tags: list<string>, comment: ?string, created_at: mixed, updated_at: mixed}>
     */
    public static function forOrderIds(array $orderIds, ?string $tenantId = null): array
    {
        $cleanIds = array_values(array_unique(array_filter(array_map('strval', $orderIds), static fn (string $v): bool => $v !== '')));
        if ($cleanIds === [] || ! Schema::hasTable('customer_feedback') || ! Schema::hasColumn('customer_feedback', 'order_id')) {
            return [];
        }

        $select = ['id', 'order_id', 'rating', 'comment', 'created_at'];
        $hasTags = Schema::hasColumn('customer_feedback', 'tags');
        $hasUpdatedAt = Schema::hasColumn('customer_feedback', 'updated_at');
        $hasDeliveryRating = Schema::hasColumn('customer_feedback', 'delivery_rating');
        $hasMerchantReply = Schema::hasColumn('customer_feedback', 'merchant_reply');
        $hasMerchantRepliedAt = Schema::hasColumn('customer_feedback', 'merchant_replied_at');
        if ($hasTags) {
            $select[] = 'tags';
        }
        if ($hasUpdatedAt) {
            $select[] = 'updated_at';
        }
        if ($hasDeliveryRating) {
            $select[] = 'delivery_rating';
        }
        if ($hasMerchantReply) {
            $select[] = 'merchant_reply';
        }
        if ($hasMerchantRepliedAt) {
            $select[] = 'merchant_replied_at';
        }

        $query = DB::table('customer_feedback')
            ->whereIn('order_id', $cleanIds)
            ->orderByDesc('created_at');

        if ($tenantId !== null && $tenantId !== '') {
            $query->where('tenant_id', $tenantId);
        }

        $rows = $query->get($select);
        $map = [];
        foreach ($rows as $row) {
            $oid = (string) ($row->order_id ?? '');
            if ($oid === '' || isset($map[$oid])) {
                continue;
            }
            $map[$oid] = self::formatRow($row);
        }

        return $map;
    }

    /**
     * @return array{id: string, rating: int, tags: list<string>, comment: ?string, created_at: mixed, updated_at: mixed}
     */
    public static function formatRow(object $row): array
    {
        $rawTags = property_exists($row, 'tags') ? $row->tags : null;
        $tags = [];
        if (is_string($rawTags) && $rawTags !== '') {
            $decoded = json_decode($rawTags, true);
            if (is_array($decoded)) {
                $tags = array_values(array_filter(array_map(
                    static fn ($t): string => is_string($t) ? trim($t) : '',
                    $decoded
                ), static fn (string $t): bool => $t !== ''));
            }
        } elseif (is_array($rawTags)) {
            $tags = array_values(array_filter(array_map(
                static fn ($t): string => is_string($t) ? trim($t) : '',
                $rawTags
            ), static fn (string $t): bool => $t !== ''));
        }

        return [
            'id' => (string) $row->id,
            'rating' => (int) $row->rating,
            'delivery_rating' => property_exists($row, 'delivery_rating') && $row->delivery_rating !== null
                ? (int) $row->delivery_rating
                : null,
            'tags' => $tags,
            'comment' => $row->comment !== null ? (string) $row->comment : null,
            'merchant_reply' => property_exists($row, 'merchant_reply') && $row->merchant_reply !== null
                ? (string) $row->merchant_reply
                : null,
            'merchant_replied_at' => property_exists($row, 'merchant_replied_at')
                ? $row->merchant_replied_at
                : null,
            'created_at' => $row->created_at,
            'updated_at' => property_exists($row, 'updated_at') ? $row->updated_at : $row->created_at,
        ];
    }
}
