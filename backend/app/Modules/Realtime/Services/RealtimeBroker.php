<?php

declare(strict_types=1);

namespace App\Modules\Realtime\Services;

use Illuminate\Support\Facades\Cache;

/**
 * Cache/Redis-backed event ring buffer for real-time Server-Sent Events (SSE).
 *
 * Strictly zero SQL queries: all sequence counters, ring buffers, and public
 * order token lookup indexes live in Cache/Redis with bounded memory & TTLs.
 */
class RealtimeBroker
{
    public const MAX_EVENTS = 100;

    public const RING_TTL_SECONDS = 180;

    private const SEQ_TTL_SECONDS = 86400;

    private const PUBLIC_TOKEN_INDEX_TTL_SECONDS = 1209600; // 14 days

    /**
     * Publish an event into a tenant's bounded ring buffer and return its monotonic sequence number.
     *
     * @param  array<string, mixed>  $payload
     */
    public static function publish(
        string $tenantId,
        string $topic,
        array $payload = [],
        ?string $storeId = null,
        ?string $audience = null,
        ?string $supplierId = null,
        ?string $userId = null,
    ): int {
        $tenantId = trim($tenantId);
        $topic = trim($topic);
        if ($tenantId === '' || $topic === '') {
            return 0;
        }

        $seqKey = self::tenantSeqKey($tenantId);
        $eventsKey = self::tenantEventsKey($tenantId);

        $seq = self::nextSequence($seqKey);
        $event = [
            'seq' => $seq,
            'topic' => $topic,
            'payload' => $payload,
            'store_id' => $storeId !== null && trim($storeId) !== '' ? trim($storeId) : null,
            'audience' => $audience !== null && trim($audience) !== '' ? strtolower(trim($audience)) : null,
            'supplier_id' => $supplierId !== null && trim($supplierId) !== '' ? trim($supplierId) : null,
            'user_id' => $userId !== null && trim($userId) !== '' ? trim($userId) : null,
            'ts' => now()->utc()->toIso8601ZuluString(),
        ];

        self::appendToRing($eventsKey, $event);

        return $seq;
    }

    /**
     * Read the latest published sequence number for a tenant.
     */
    public static function latestSeq(string $tenantId): int
    {
        $tenantId = trim($tenantId);
        if ($tenantId === '') {
            return 0;
        }

        return max(0, (int) Cache::get(self::tenantSeqKey($tenantId), 0));
    }

    /**
     * Return all tenant events with seq > $cursor visible to the caller's scope.
     *
     * @param  list<string>|null  $allowedStoreIds
     * @return list<array<string, mixed>>
     */
    public static function eventsSince(
        string $tenantId,
        int $cursor,
        ?string $audience = null,
        ?string $supplierId = null,
        ?string $userId = null,
        ?string $storeId = null,
        ?array $allowedStoreIds = null,
    ): array {
        $tenantId = trim($tenantId);
        if ($tenantId === '') {
            return [];
        }

        $events = Cache::get(self::tenantEventsKey($tenantId), []);
        if (! is_array($events) || $events === []) {
            return [];
        }

        $normAudience = $audience !== null && trim($audience) !== '' ? strtolower(trim($audience)) : null;
        $normSupplierId = $supplierId !== null && trim($supplierId) !== '' ? trim($supplierId) : null;
        $normUserId = $userId !== null && trim($userId) !== '' ? trim($userId) : null;
        $normStoreId = $storeId !== null && trim($storeId) !== '' ? trim($storeId) : null;

        $matched = [];
        foreach ($events as $ev) {
            if (! is_array($ev)) {
                continue;
            }
            $seq = (int) ($ev['seq'] ?? 0);
            if ($seq <= $cursor) {
                continue;
            }

            $evAudience = isset($ev['audience']) && is_string($ev['audience']) && $ev['audience'] !== ''
                ? strtolower($ev['audience'])
                : null;
            $evSupplierId = isset($ev['supplier_id']) && is_string($ev['supplier_id']) && $ev['supplier_id'] !== ''
                ? $ev['supplier_id']
                : null;
            $evUserId = isset($ev['user_id']) && is_string($ev['user_id']) && $ev['user_id'] !== ''
                ? $ev['user_id']
                : null;
            $evStoreId = isset($ev['store_id']) && is_string($ev['store_id']) && $ev['store_id'] !== ''
                ? $ev['store_id']
                : null;

            // Strict RBAC isolation for Supplier audience:
            // Suppliers ONLY receive events explicitly marked audience='supplier' addressed to them.
            if ($normAudience === 'supplier') {
                if ($evAudience !== 'supplier') {
                    continue;
                }
                if ($evSupplierId !== null) {
                    if ($normSupplierId === null || $evSupplierId !== $normSupplierId) {
                        continue;
                    }
                } elseif ($evUserId !== null) {
                    if ($normUserId === null || $evUserId !== $normUserId) {
                        continue;
                    }
                } else {
                    continue;
                }
            } elseif ($normAudience === 'staff') {
                if ($evAudience === 'supplier') {
                    continue;
                }
                if ($evUserId !== null && ($normUserId === null || $evUserId !== $normUserId)) {
                    continue;
                }
                if ($allowedStoreIds !== null && $evStoreId !== null && ! in_array($evStoreId, $allowedStoreIds, true)) {
                    continue;
                }
                if ($normStoreId !== null && $evStoreId !== null && $evStoreId !== $normStoreId) {
                    continue;
                }
            } else {
                if ($normSupplierId !== null && $evSupplierId !== null && $evSupplierId !== $normSupplierId) {
                    continue;
                }
                if ($normUserId !== null && $evUserId !== null && $evUserId !== $normUserId) {
                    continue;
                }
                if ($allowedStoreIds !== null && $evStoreId !== null && ! in_array($evStoreId, $allowedStoreIds, true)) {
                    continue;
                }
                if ($normStoreId !== null && $evStoreId !== null && $evStoreId !== $normStoreId) {
                    continue;
                }
            }

            $matched[] = [
                'seq' => $seq,
                'topic' => (string) ($ev['topic'] ?? 'message'),
                'payload' => is_array($ev['payload'] ?? null) ? $ev['payload'] : [],
                'store_id' => $evStoreId,
                'audience' => $evAudience,
                'ts' => (string) ($ev['ts'] ?? now()->utc()->toIso8601ZuluString()),
            ];
        }

        usort($matched, static fn (array $a, array $b): int => $a['seq'] <=> $b['seq']);

        return $matched;
    }

    /**
     * Publish a real-time event scoped to a customer's public order tracking token.
     *
     * @param  array<string, mixed>  $payload
     */
    public static function publishPublicOrder(string $trackingToken, string $topic, array $payload = []): int
    {
        $trackingToken = trim($trackingToken);
        $topic = trim($topic);
        if ($trackingToken === '' || $topic === '') {
            return 0;
        }

        $tokenHash = hash('sha256', $trackingToken);
        $seqKey = "rt:v1:pubord:{$tokenHash}:seq";
        $eventsKey = "rt:v1:pubord:{$tokenHash}:events";

        $seq = self::nextSequence($seqKey);
        $event = [
            'seq' => $seq,
            'topic' => $topic,
            'payload' => $payload,
            'ts' => now()->utc()->toIso8601ZuluString(),
        ];

        self::appendToRing($eventsKey, $event);

        return $seq;
    }

    public static function latestPublicOrderSeq(string $trackingToken): int
    {
        $trackingToken = trim($trackingToken);
        if ($trackingToken === '') {
            return 0;
        }

        $tokenHash = hash('sha256', $trackingToken);

        return max(0, (int) Cache::get("rt:v1:pubord:{$tokenHash}:seq", 0));
    }

    /**
     * @return list<array<string, mixed>>
     */
    public static function publicOrderEventsSince(string $trackingToken, int $cursor): array
    {
        $trackingToken = trim($trackingToken);
        if ($trackingToken === '') {
            return [];
        }

        $tokenHash = hash('sha256', $trackingToken);
        $events = Cache::get("rt:v1:pubord:{$tokenHash}:events", []);
        if (! is_array($events) || $events === []) {
            return [];
        }

        $matched = [];
        foreach ($events as $ev) {
            if (! is_array($ev)) {
                continue;
            }
            $seq = (int) ($ev['seq'] ?? 0);
            if ($seq <= $cursor) {
                continue;
            }
            $matched[] = [
                'seq' => $seq,
                'topic' => (string) ($ev['topic'] ?? 'order.updated'),
                'payload' => is_array($ev['payload'] ?? null) ? $ev['payload'] : [],
                'ts' => (string) ($ev['ts'] ?? now()->utc()->toIso8601ZuluString()),
            ];
        }

        usort($matched, static fn (array $a, array $b): int => $a['seq'] <=> $b['seq']);

        return $matched;
    }

    /**
     * Store a lightweight hashed token -> (order_id, tenant_id) lookup index in Cache
     * so public SSE subscribers can connect with only the HMAC tracking token.
     */
    public static function registerPublicOrderToken(string $trackingToken, string $orderId, string $tenantId): void
    {
        $trackingToken = trim($trackingToken);
        if ($trackingToken === '' || trim($orderId) === '' || trim($tenantId) === '') {
            return;
        }

        $tokenHash = hash('sha256', $trackingToken);
        Cache::put(
            "rt:v1:pubord_idx:{$tokenHash}",
            ['order_id' => trim($orderId), 'tenant_id' => trim($tenantId)],
            self::PUBLIC_TOKEN_INDEX_TTL_SECONDS
        );
    }

    /**
     * @return array{order_id: string, tenant_id: string}|null
     */
    public static function resolvePublicOrderToken(string $trackingToken): ?array
    {
        $trackingToken = trim($trackingToken);
        if ($trackingToken === '') {
            return null;
        }

        $tokenHash = hash('sha256', $trackingToken);
        $entry = Cache::get("rt:v1:pubord_idx:{$tokenHash}");
        if (! is_array($entry) || empty($entry['order_id']) || empty($entry['tenant_id'])) {
            return null;
        }

        return [
            'order_id' => (string) $entry['order_id'],
            'tenant_id' => (string) $entry['tenant_id'],
        ];
    }

    private static function tenantSeqKey(string $tenantId): string
    {
        return "rt:v1:tenant:{$tenantId}:seq";
    }

    private static function tenantEventsKey(string $tenantId): string
    {
        return "rt:v1:tenant:{$tenantId}:events";
    }

    private static function nextSequence(string $seqKey): int
    {
        if (! Cache::has($seqKey)) {
            Cache::add($seqKey, 0, self::SEQ_TTL_SECONDS);
        }

        $next = Cache::increment($seqKey);
        if (! is_int($next) || $next <= 0) {
            $next = max(1, (int) Cache::get($seqKey, 0) + 1);
            Cache::put($seqKey, $next, self::SEQ_TTL_SECONDS);
        }

        return $next;
    }

    /**
     * @param  array<string, mixed>  $event
     */
    private static function appendToRing(string $eventsKey, array $event): void
    {
        $events = Cache::get($eventsKey, []);
        if (! is_array($events)) {
            $events = [];
        }

        $events[] = $event;
        if (count($events) > self::MAX_EVENTS) {
            $events = array_slice($events, -self::MAX_EVENTS);
        }

        Cache::put($eventsKey, $events, self::RING_TTL_SECONDS);
    }
}
