<?php

declare(strict_types=1);

namespace App\Modules\Promotions\Http\Controllers;

use App\Modules\Promotions\Services\GiftCardService;
use App\Modules\Tenancy\Models\Store;
use App\Support\ApiResponse;
use App\Support\AuditLog;
use App\Support\Tenancy\TenantContext;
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

        $query = DB::table('gift_cards')
            ->where('tenant_id', $tenantId)
            ->orderByDesc('created_at');

        if ($status = trim((string) $request->query('status', ''))) {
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

        $summary = [
            'total_cards' => count($cards),
            'active_cards' => count(array_filter($cards, static fn (array $c): bool => $c['status'] === 'active')),
            'outstanding_liability_paise' => (int) array_sum(array_map(
                static fn (array $c): int => $c['status'] === 'active' ? (int) $c['balance_paise'] : 0,
                $cards
            )),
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

        AuditLog::write($tenantId, $request->user()?->id, 'gift_card.issued', (string) $card['id'], [
            'code' => $card['code'],
            'initial_amount_paise' => $card['initial_amount_paise'],
        ]);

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
        if (! $res['valid']) {
            return ApiResponse::error('gift_card.invalid', (string) ($res['error'] ?? 'Invalid gift card.'), 422, $res);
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
