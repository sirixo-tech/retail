<?php

declare(strict_types=1);

namespace App\Modules\Promotions\Http\Controllers;

use App\Modules\Promotions\Services\GiftCardService;
use App\Modules\Tenancy\Models\Store;
use App\Support\ActivityLogger;
use App\Support\ApiResponse;
use App\Support\BusinessFeatures;
use App\Support\IsoTime;
use App\Support\Tenancy\TenantContext;
use App\Support\TenantSettings;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use RuntimeException;

class GiftCardController
{
    public function __construct(
        private readonly GiftCardService $giftCards,
    ) {}

    /**
     * GET /api/v1/gift-cards
     */
    public function index(Request $request): JsonResponse
    {
        $tenantId = $this->tenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $now = now();

        $query = DB::table('gift_cards')
            ->where('tenant_id', $tenantId)
            ->orderByDesc('created_at');

        $status = strtolower(trim((string) $request->query('status', '')));
        if ($status === 'active') {
            $query->where('status', 'active')
                ->where(function ($sub) use ($now): void {
                    $sub->whereNull('expires_at')->orWhere('expires_at', '>=', $now);
                });
        } elseif ($status === 'expired') {
            $query->where(function ($sub) use ($now): void {
                $sub->where('status', 'expired')
                    ->orWhere(function ($exp) use ($now): void {
                        $exp->where('status', 'active')
                            ->whereNotNull('expires_at')
                            ->where('expires_at', '<', $now);
                    });
            });
        } elseif ($status !== '' && $status !== 'all') {
            $query->where('status', $status);
        }
        if ($q = trim((string) $request->query('q', ''))) {
            $like = '%'.strtolower($q).'%';
            $query->where(function ($sub) use ($like): void {
                $sub->whereRaw('LOWER(code) LIKE ?', [$like])
                    ->orWhereRaw("LOWER(COALESCE(recipient_name, '')) LIKE ?", [$like])
                    ->orWhereRaw("LOWER(COALESCE(recipient_phone, '')) LIKE ?", [$like]);
            });
        }

        $cards = $query->limit(200)->get()->map(fn ($c): array => $this->giftCards->presentCard($c))->values()->all();

        $totalCards = (int) DB::table('gift_cards')->where('tenant_id', $tenantId)->count();
        $activeAgg = DB::table('gift_cards')
            ->where('tenant_id', $tenantId)
            ->where('status', 'active')
            ->where(function ($q) use ($now): void {
                $q->whereNull('expires_at')->orWhere('expires_at', '>=', $now);
            })
            ->selectRaw('COUNT(*) as active_cards, COALESCE(SUM(balance_paise), 0) as outstanding_liability_paise')
            ->first();

        $txnAgg = DB::table('gift_card_transactions')
            ->where('tenant_id', $tenantId)
            ->selectRaw("
                COALESCE(SUM(CASE WHEN type IN ('issue', 'topup') THEN amount_paise ELSE 0 END), 0) as total_issued_paise,
                COALESCE(SUM(CASE WHEN type = 'redeem' THEN amount_paise ELSE 0 END), 0) as gross_redeemed_paise,
                COALESCE(SUM(CASE WHEN type = 'refund_restore' THEN amount_paise ELSE 0 END), 0) as total_restored_paise
            ")
            ->first();

        $summary = [
            'total_cards' => $totalCards,
            'active_cards' => (int) ($activeAgg->active_cards ?? 0),
            'total_issued_paise' => (int) ($txnAgg->total_issued_paise ?? 0),
            'total_redeemed_paise' => max(0, (int) ($txnAgg->gross_redeemed_paise ?? 0) - (int) ($txnAgg->total_restored_paise ?? 0)),
            'outstanding_liability_paise' => (int) ($activeAgg->outstanding_liability_paise ?? 0),
        ];

        return ApiResponse::ok([
            'cards' => $cards,
            'summary' => $summary,
        ]);
    }

    /**
     * POST /api/v1/gift-cards
     */
    public function store(Request $request): JsonResponse
    {
        $tenantId = $this->tenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $data = $request->validate([
            'initial_amount_paise' => ['required', 'integer', 'min:100', 'max:50000000'],
            'code' => ['nullable', 'string', 'max:32'],
            'pin' => ['nullable', 'string', 'min:4', 'max:12'],
            'recipient_name' => ['nullable', 'string', 'max:120'],
            'recipient_phone' => ['nullable', 'string', 'max:32'],
            'recipient_email' => ['nullable', 'email', 'max:160'],
            'customer_id' => ['nullable', 'uuid'],
            'issued_store_id' => ['nullable', 'uuid'],
            'expires_at' => ['nullable', 'date'],
            'notes' => ['nullable', 'string', 'max:500'],
        ]);

        if (empty($data['issued_store_id']) && $request->hasSession()) {
            $data['issued_store_id'] = $request->session()->get('active_store_id') ?: null;
        }

        try {
            $card = $this->giftCards->issue($tenantId, $data, $request->user()?->id ? (string) $request->user()->id : null);
        } catch (RuntimeException $e) {
            return ApiResponse::error('validation.failed', $e->getMessage(), 422);
        }

        ActivityLogger::record(
            tenantId: $tenantId,
            actorId: $request->user()?->id ? (string) $request->user()->id : null,
            module: 'promotions',
            action: 'gift_card.issued',
            entityType: 'gift_card',
            entityId: (string) $card['id'],
            entityLabel: (string) $card['code'],
            after: [
                'code' => $card['code'],
                'initial_amount_paise' => $card['initial_amount_paise'],
                'balance_paise' => $card['balance_paise'],
                'status' => $card['status'],
                'expires_at' => $card['expires_at'],
                'requires_pin' => $card['requires_pin'],
                'recipient_name' => $card['recipient_name'],
            ],
            storeId: $card['issued_store_id'] ? (string) $card['issued_store_id'] : null,
            request: $request,
        );

        return ApiResponse::ok($card, 201);
    }

    /**
     * POST /api/v1/gift-cards/lookup
     */
    public function lookup(Request $request): JsonResponse
    {
        $tenantId = $this->tenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $data = $request->validate([
            'code' => ['required', 'string', 'max:32'],
            'pin' => ['nullable', 'string', 'max:12'],
        ]);

        $res = $this->giftCards->lookup($tenantId, $data['code'], $data['pin'] ?? null);
        if (! empty($res['not_found'])) {
            return ApiResponse::error('gift_card.not_found', (string) ($res['error'] ?? 'Gift card code not found.'), 404);
        }

        return ApiResponse::ok($res);
    }

    /**
     * POST /api/v1/gift-cards/{card}/topup
     */
    public function topup(Request $request, string $card): JsonResponse
    {
        $tenantId = $this->tenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $data = $request->validate([
            'amount_paise' => ['required', 'integer', 'min:100', 'max:50000000'],
            'store_id' => ['nullable', 'uuid'],
            'note' => ['nullable', 'string', 'max:255'],
        ]);

        $beforeCard = DB::table('gift_cards')->where('tenant_id', $tenantId)->where('id', $card)->first();

        try {
            $updated = $this->giftCards->topup(
                $tenantId,
                $card,
                (int) $data['amount_paise'],
                $request->user()?->id ? (string) $request->user()->id : null,
                $data['store_id'] ?? null,
                $data['note'] ?? null,
            );
        } catch (RuntimeException $e) {
            $code = $e->getMessage() === 'gift_card.not_found' ? 404 : 422;

            return ApiResponse::error($e->getMessage(), 'Unable to top up gift card.', $code);
        }

        ActivityLogger::record(
            tenantId: $tenantId,
            actorId: $request->user()?->id ? (string) $request->user()->id : null,
            module: 'promotions',
            action: 'gift_card.topped_up',
            entityType: 'gift_card',
            entityId: (string) $updated['id'],
            entityLabel: (string) $updated['code'],
            before: $beforeCard ? [
                'balance_paise' => (int) $beforeCard->balance_paise,
                'status' => (string) $beforeCard->status,
            ] : null,
            after: [
                'balance_paise' => (int) $updated['balance_paise'],
                'status' => (string) $updated['status'],
            ],
            metadata: [
                'amount_paise' => (int) $data['amount_paise'],
                'note' => $data['note'] ?? null,
            ],
            storeId: $data['store_id'] ?? ($updated['issued_store_id'] ? (string) $updated['issued_store_id'] : null),
            request: $request,
        );

        return ApiResponse::ok($updated);
    }

    /**
     * POST /api/v1/gift-cards/{card}/cancel
     */
    public function cancel(Request $request, string $card): JsonResponse
    {
        $tenantId = $this->tenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $data = $request->validate([
            'note' => ['nullable', 'string', 'max:255'],
        ]);

        $beforeCard = DB::table('gift_cards')->where('tenant_id', $tenantId)->where('id', $card)->first();

        try {
            $updated = $this->giftCards->cancel(
                $tenantId,
                $card,
                $request->user()?->id ? (string) $request->user()->id : null,
                $data['note'] ?? null,
            );
        } catch (RuntimeException $e) {
            return ApiResponse::error($e->getMessage(), 'Gift card not found.', 404);
        }

        ActivityLogger::record(
            tenantId: $tenantId,
            actorId: $request->user()?->id ? (string) $request->user()->id : null,
            module: 'promotions',
            action: 'gift_card.cancelled',
            entityType: 'gift_card',
            entityId: (string) $updated['id'],
            entityLabel: (string) $updated['code'],
            severity: 'warning',
            before: $beforeCard ? [
                'status' => (string) $beforeCard->status,
                'balance_paise' => (int) $beforeCard->balance_paise,
            ] : null,
            after: [
                'status' => 'cancelled',
                'balance_paise' => 0,
            ],
            metadata: [
                'note' => $data['note'] ?? null,
            ],
            storeId: $updated['issued_store_id'] ? (string) $updated['issued_store_id'] : null,
            request: $request,
        );

        return ApiResponse::ok($updated);
    }

    /**
     * GET /api/v1/gift-cards/{card}/ledger
     */
    public function ledger(Request $request, string $card): JsonResponse
    {
        $tenantId = $this->tenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $row = DB::table('gift_cards')->where('tenant_id', $tenantId)->where('id', $card)->first();
        if (! $row) {
            return ApiResponse::error('resource.not_found', 'Gift card not found.', 404);
        }

        $txns = DB::table('gift_card_transactions')
            ->where('tenant_id', $tenantId)
            ->where('gift_card_id', $card)
            ->orderByDesc('created_at')
            ->limit(200)
            ->get()
            ->map(static function (object $t): object {
                $t->created_at = IsoTime::toIso($t->created_at);

                return $t;
            })
            ->values()
            ->all();

        return ApiResponse::ok([
            'card' => $this->giftCards->presentCard($row),
            'transactions' => $txns,
        ]);
    }

    /**
     * POST /api/v1/public/stores/{slug}/gift-cards/lookup
     */
    public function publicLookup(Request $request, string $slug): JsonResponse
    {
        $store = Store::resolvePublic($slug);
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }
        app(TenantContext::class)->setTenantId((string) $store->tenant_id);
        if (! BusinessFeatures::isEnabledForTenant((string) $store->tenant_id, 'online_store.gift_cards')) {
            return ApiResponse::error('feature.disabled', 'Gift cards are not enabled for this store.', 403);
        }
        if (! TenantSettings::flag((string) $store->tenant_id, 'gift_voucher_enabled')) {
            return ApiResponse::error('gift_voucher.disabled', 'Gift cards are currently disabled for this store.', 422);
        }

        $data = $request->validate([
            'code' => ['required', 'string', 'max:32'],
            'pin' => ['nullable', 'string', 'max:12'],
        ]);

        $res = $this->giftCards->lookup((string) $store->tenant_id, $data['code'], $data['pin'] ?? null);
        if (! $res['valid']) {
            return ApiResponse::error('gift_card.invalid', (string) ($res['error'] ?? 'Invalid gift card.'), 422, [
                'requires_pin' => (bool) ($res['requires_pin'] ?? false),
            ]);
        }

        $card = $res['card'];

        return ApiResponse::ok([
            'valid' => true,
            'code' => $card['code'],
            'status' => $card['status'],
            'balance_paise' => $card['balance_paise'],
            'expires_at' => $card['expires_at'],
        ]);
    }

    private function tenantId(Request $request): string
    {
        if ($request->hasSession()) {
            $sid = (string) ($request->session()->get('tenant_id') ?? '');
            if ($sid !== '') {
                return $sid;
            }
        }

        return (string) ($request->attributes->get('token_tenant_id') ?? '');
    }
}
