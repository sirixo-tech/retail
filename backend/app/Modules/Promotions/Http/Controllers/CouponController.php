<?php

namespace App\Modules\Promotions\Http\Controllers;

use App\Support\ActivityLogger;
use App\Support\ApiResponse;
use App\Support\IsoTime;
use App\Support\SettingsDiffHelper;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;

/**
 * Store Coupons CRUD.
 * NOTE (User Q5): `coupons.value` for `fixed` coupons is stored strictly in whole RUPEES
 * (e.g., 150 = ₹150 off; percent = percentage points). Never convert `coupons.value` to paise in DB or UI.
 */
class CouponController
{
    public function index(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');

        $cols = ['id', 'code', 'kind', 'value', 'status', 'max_redemptions', 'redeemed_count', 'expires_at', 'created_at'];
        foreach (['description', 'min_order_paise', 'max_discount_paise', 'per_customer_limit', 'buy_qty', 'get_qty', 'applies_to_pos', 'rule_json'] as $extra) {
            if (Schema::hasColumn('coupons', $extra)) {
                $cols[] = $extra;
            }
        }

        $allRows = DB::table('coupons')
            ->where('tenant_id', $tenantId)
            ->orderByDesc('created_at')
            ->orderBy('code')
            ->get($cols)
            ->map(fn ($r): array => $this->present($r))
            ->values();

        $statusFilter = strtolower(trim((string) $request->query('status', '')));
        $rows = ($statusFilter !== '' && $statusFilter !== 'all')
            ? $allRows->filter(fn (array $r): bool => $r['effective_status'] === $statusFilter)->values()
            : $allRows;

        if ($request->query('with_summary')) {
            $totalCoupons = $allRows->count();
            $activeCoupons = $allRows->where('effective_status', 'active')->count();
            $expiredCoupons = $allRows->where('effective_status', 'expired')->count();
            $capReachedCoupons = $allRows->where('effective_status', 'cap_reached')->count();
            $pausedCoupons = $allRows->where('effective_status', 'paused')->count();
            $totalRedemptions = (int) $allRows->sum('redeemed_count');
            $totalDiscountGranted = Schema::hasTable('coupon_redemptions')
                ? (int) DB::table('coupon_redemptions')
                    ->where('tenant_id', $tenantId)
                    ->whereIn('status', ['reserved', 'applied'])
                    ->sum('discount_paise')
                : (int) DB::table('orders')
                    ->where('tenant_id', $tenantId)
                    ->whereNotIn('status', ['cancelled', 'rejected'])
                    ->sum('discount_paise');

            return ApiResponse::ok([
                'items' => $rows,
                'summary' => [
                    'total_coupons' => $totalCoupons,
                    'active_coupons' => $activeCoupons,
                    'expired_coupons' => $expiredCoupons,
                    'cap_reached_coupons' => $capReachedCoupons,
                    'paused_coupons' => $pausedCoupons,
                    'total_redemptions' => $totalRedemptions,
                    'total_discount_granted_paise' => $totalDiscountGranted,
                ],
            ]);
        }

        return ApiResponse::ok($rows);
    }

    public function store(Request $request): JsonResponse
    {
        $data = $request->validate([
            'code' => ['required', 'string', 'max:32'],
            'kind' => ['required', 'in:percent,fixed,bogo,buy_x_get_y'],
            'value' => ['required_unless:kind,bogo,buy_x_get_y', 'nullable', 'integer', 'min:0'],
            'description' => ['nullable', 'string', 'max:240'],
            'min_order_rupees' => ['nullable', 'integer', 'min:0', 'max:1000000'],
            'min_order_paise' => ['nullable', 'integer', 'min:0'],
            'max_discount_rupees' => ['nullable', 'integer', 'min:0', 'max:1000000'],
            'max_discount_paise' => ['nullable', 'integer', 'min:0'],
            'per_customer_limit' => ['nullable', 'integer', 'min:1', 'max:1000'],
            'max_redemptions' => ['nullable', 'integer', 'min:1'],
            'expires_at' => ['nullable', 'date'],
            'buy_qty' => ['nullable', 'integer', 'min:1', 'max:1000'],
            'get_qty' => ['nullable', 'integer', 'min:1', 'max:1000'],
            'applies_to_pos' => ['nullable', 'boolean'],
            'rule_json' => ['nullable', 'array'],
        ]);

        $val = (int) ($data['value'] ?? 0);
        if (in_array($data['kind'], ['percent', 'fixed'], true) && $val < 1) {
            return ApiResponse::error('validation.failed', 'Value must be at least 1.', 422);
        }
        if ($data['kind'] === 'percent' && $val > 100) {
            return ApiResponse::error('validation.failed', 'A percent coupon cannot be more than 100%.', 422);
        }

        $code = strtoupper(trim($data['code']));
        $tenantId = (string) $request->session()->get('tenant_id');

        if (DB::table('coupons')->where('tenant_id', $tenantId)->where('code', $code)->exists()) {
            return ApiResponse::error('validation.failed', 'That coupon code already exists.', 422);
        }

        $id = (string) Str::uuid7();
        $insert = [
            'id' => $id,
            'tenant_id' => $tenantId,
            'code' => $code,
            'kind' => $data['kind'],
            'value' => $val,
            'status' => 'active',
            'max_redemptions' => $data['max_redemptions'] ?? null,
            'redeemed_count' => 0,
            'expires_at' => $data['expires_at'] ?? null,
            'created_at' => now(),
            'updated_at' => now(),
        ];

        if (Schema::hasColumn('coupons', 'description')) {
            $insert['description'] = isset($data['description']) ? trim((string) $data['description']) : null;
        }
        if (Schema::hasColumn('coupons', 'min_order_paise')) {
            $insert['min_order_paise'] = isset($data['min_order_rupees'])
                ? ((int) $data['min_order_rupees']) * 100
                : (isset($data['min_order_paise']) ? (int) $data['min_order_paise'] : 0);
        }
        if (Schema::hasColumn('coupons', 'max_discount_paise')) {
            $insert['max_discount_paise'] = isset($data['max_discount_rupees'])
                ? ((int) $data['max_discount_rupees']) * 100
                : (isset($data['max_discount_paise']) ? (int) $data['max_discount_paise'] : 0);
        }
        if (Schema::hasColumn('coupons', 'per_customer_limit')) {
            $insert['per_customer_limit'] = $data['per_customer_limit'] ?? null;
        }
        if (Schema::hasColumn('coupons', 'buy_qty')) {
            $insert['buy_qty'] = $data['buy_qty'] ?? null;
        }
        if (Schema::hasColumn('coupons', 'get_qty')) {
            $insert['get_qty'] = $data['get_qty'] ?? null;
        }
        if (Schema::hasColumn('coupons', 'applies_to_pos')) {
            $insert['applies_to_pos'] = array_key_exists('applies_to_pos', $data) ? (bool) $data['applies_to_pos'] : true;
        }
        if (Schema::hasColumn('coupons', 'rule_json') && array_key_exists('rule_json', $data)) {
            $insert['rule_json'] = $data['rule_json'] !== null ? json_encode($data['rule_json']) : null;
        }

        DB::table('coupons')->insert($insert);
        $created = DB::table('coupons')->where('id', $id)->first();
        $presented = $this->present($created);

        ActivityLogger::record(
            tenantId: $tenantId,
            actorId: $request->user()?->id ? (string) $request->user()->id : null,
            module: 'promotions',
            action: 'coupon.created',
            entityType: 'coupon',
            entityId: $id,
            entityLabel: $code,
            after: $presented,
            request: $request,
        );

        return ApiResponse::ok($presented, 201);
    }

    public function update(Request $request, string $id): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $coupon = DB::table('coupons')->where('tenant_id', $tenantId)->where('id', $id)->first();
        if (! $coupon) {
            return ApiResponse::error('not_found', 'Coupon not found.', 404);
        }

        $data = $request->validate([
            'kind' => ['sometimes', 'in:percent,fixed,bogo,buy_x_get_y'],
            'value' => ['sometimes', 'integer', 'min:0'],
            'description' => ['nullable', 'string', 'max:240'],
            'min_order_rupees' => ['nullable', 'integer', 'min:0', 'max:1000000'],
            'min_order_paise' => ['nullable', 'integer', 'min:0'],
            'max_discount_rupees' => ['nullable', 'integer', 'min:0', 'max:1000000'],
            'max_discount_paise' => ['nullable', 'integer', 'min:0'],
            'per_customer_limit' => ['nullable', 'integer', 'min:1', 'max:1000'],
            'max_redemptions' => ['nullable', 'integer', 'min:1'],
            'expires_at' => ['nullable', 'date'],
            'buy_qty' => ['sometimes', 'nullable', 'integer', 'min:1', 'max:1000'],
            'get_qty' => ['sometimes', 'nullable', 'integer', 'min:1', 'max:1000'],
            'applies_to_pos' => ['sometimes', 'boolean'],
            'rule_json' => ['sometimes', 'nullable', 'array'],
        ]);

        $kind = $data['kind'] ?? $coupon->kind;
        $val = (int) ($data['value'] ?? $coupon->value);
        if ($kind === 'percent' && $val > 100) {
            return ApiResponse::error('validation.failed', 'A percent coupon cannot be more than 100%.', 422);
        }

        $update = ['updated_at' => now()];
        foreach (['kind', 'value', 'max_redemptions', 'expires_at'] as $k) {
            if (array_key_exists($k, $data)) {
                $update[$k] = $data[$k];
            }
        }
        if (array_key_exists('description', $data) && Schema::hasColumn('coupons', 'description')) {
            $update['description'] = $data['description'] !== null ? trim((string) $data['description']) : null;
        }
        if (array_key_exists('min_order_rupees', $data) && Schema::hasColumn('coupons', 'min_order_paise')) {
            $update['min_order_paise'] = ((int) ($data['min_order_rupees'] ?? 0)) * 100;
        } elseif (array_key_exists('min_order_paise', $data) && Schema::hasColumn('coupons', 'min_order_paise')) {
            $update['min_order_paise'] = (int) ($data['min_order_paise'] ?? 0);
        }
        if (array_key_exists('max_discount_rupees', $data) && Schema::hasColumn('coupons', 'max_discount_paise')) {
            $update['max_discount_paise'] = ((int) ($data['max_discount_rupees'] ?? 0)) * 100;
        } elseif (array_key_exists('max_discount_paise', $data) && Schema::hasColumn('coupons', 'max_discount_paise')) {
            $update['max_discount_paise'] = (int) ($data['max_discount_paise'] ?? 0);
        }
        if (array_key_exists('per_customer_limit', $data) && Schema::hasColumn('coupons', 'per_customer_limit')) {
            $update['per_customer_limit'] = $data['per_customer_limit'];
        }
        if (array_key_exists('buy_qty', $data) && Schema::hasColumn('coupons', 'buy_qty')) {
            $update['buy_qty'] = $data['buy_qty'];
        }
        if (array_key_exists('get_qty', $data) && Schema::hasColumn('coupons', 'get_qty')) {
            $update['get_qty'] = $data['get_qty'];
        }
        if (array_key_exists('applies_to_pos', $data) && Schema::hasColumn('coupons', 'applies_to_pos')) {
            $update['applies_to_pos'] = (bool) $data['applies_to_pos'];
        }
        if (array_key_exists('rule_json', $data) && Schema::hasColumn('coupons', 'rule_json')) {
            $update['rule_json'] = $data['rule_json'] !== null ? json_encode($data['rule_json']) : null;
        }

        $beforeSnapshot = $this->present($coupon);

        DB::table('coupons')->where('tenant_id', $tenantId)->where('id', $id)->update($update);
        $fresh = DB::table('coupons')->where('id', $id)->first();
        $afterSnapshot = $this->present($fresh);
        $diff = SettingsDiffHelper::diff($beforeSnapshot, $afterSnapshot);

        if ($diff['changes'] !== []) {
            ActivityLogger::record(
                tenantId: $tenantId,
                actorId: $request->user()?->id ? (string) $request->user()->id : null,
                module: 'promotions',
                action: 'coupon.updated',
                entityType: 'coupon',
                entityId: $id,
                entityLabel: (string) $coupon->code,
                before: $diff['before'],
                after: $diff['after'],
                metadata: ['changed_fields' => array_column($diff['changes'], 'field')],
                request: $request,
            );
        }

        return ApiResponse::ok($afterSnapshot);
    }

    public function toggle(Request $request, string $id): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $coupon = DB::table('coupons')
            ->where('tenant_id', $tenantId)
            ->where('id', $id)
            ->first();

        if (! $coupon) {
            return ApiResponse::error('not_found', 'Coupon not found.', 404);
        }

        $prevStatus = (string) $coupon->status;
        $nextStatus = $prevStatus === 'active' ? 'paused' : 'active';
        DB::table('coupons')
            ->where('tenant_id', $tenantId)
            ->where('id', $id)
            ->update([
                'status' => $nextStatus,
                'updated_at' => now(),
            ]);

        ActivityLogger::record(
            tenantId: $tenantId,
            actorId: $request->user()?->id ? (string) $request->user()->id : null,
            module: 'promotions',
            action: $nextStatus === 'active' ? 'coupon.activated' : 'coupon.paused',
            entityType: 'coupon',
            entityId: $id,
            entityLabel: (string) $coupon->code,
            before: ['status' => $prevStatus],
            after: ['status' => $nextStatus],
            request: $request,
        );

        return ApiResponse::ok(['id' => $id, 'status' => $nextStatus]);
    }

    public function destroy(Request $request, string $id): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $existing = DB::table('coupons')
            ->where('tenant_id', $tenantId)
            ->where('id', $id)
            ->first();

        if (! $existing) {
            return ApiResponse::error('not_found', 'Coupon not found.', 404);
        }

        DB::table('coupons')
            ->where('tenant_id', $tenantId)
            ->where('id', $id)
            ->delete();

        ActivityLogger::record(
            tenantId: $tenantId,
            actorId: $request->user()?->id ? (string) $request->user()->id : null,
            module: 'promotions',
            action: 'coupon.deleted',
            entityType: 'coupon',
            entityId: $id,
            entityLabel: (string) $existing->code,
            severity: 'warning',
            before: $this->present($existing),
            request: $request,
        );

        return ApiResponse::ok(['deleted' => true]);
    }

    private function computeEffectiveStatus(object $c): string
    {
        $rawStatus = strtolower(trim((string) ($c->status ?? 'active')));
        if ($rawStatus === 'paused') {
            return 'paused';
        }
        if ($rawStatus === 'expired') {
            return 'expired';
        }
        if (! empty($c->expires_at)) {
            $str = trim((string) $c->expires_at);
            if ($str !== '') {
                $exp = preg_match('/^\d{4}-\d{2}-\d{2}$/', $str) === 1
                    ? Carbon::parse($str)->endOfDay()
                    : Carbon::parse($str);
                if ($exp->isPast()) {
                    return 'expired';
                }
            }
        }
        $maxRedemptions = $c->max_redemptions !== null ? (int) $c->max_redemptions : null;
        $redeemedCount = (int) ($c->redeemed_count ?? 0);
        if ($maxRedemptions !== null && $maxRedemptions > 0 && $redeemedCount >= $maxRedemptions) {
            return 'cap_reached';
        }

        return $rawStatus !== '' ? $rawStatus : 'active';
    }

    /**
     * @return array<string, mixed>
     */
    private function present(object $c): array
    {
        $minPaise = (int) ($c->min_order_paise ?? 0);
        $maxDiscPaise = (int) ($c->max_discount_paise ?? 0);

        $ruleJson = null;
        if (property_exists($c, 'rule_json') && $c->rule_json !== null) {
            $ruleJson = is_string($c->rule_json) ? (json_decode($c->rule_json, true) ?: null) : $c->rule_json;
        }

        $effectiveStatus = $this->computeEffectiveStatus($c);

        return [
            'id' => (string) $c->id,
            'code' => (string) $c->code,
            'kind' => (string) $c->kind,
            'value' => (int) $c->value,
            'description' => (string) ($c->description ?? ''),
            'min_order_rupees' => (int) round($minPaise / 100),
            'min_order_paise' => $minPaise,
            'max_discount_rupees' => (int) round($maxDiscPaise / 100),
            'max_discount_paise' => $maxDiscPaise,
            'per_customer_limit' => isset($c->per_customer_limit) ? (int) $c->per_customer_limit : null,
            'buy_qty' => property_exists($c, 'buy_qty') && $c->buy_qty !== null ? (int) $c->buy_qty : null,
            'get_qty' => property_exists($c, 'get_qty') && $c->get_qty !== null ? (int) $c->get_qty : null,
            'applies_to_pos' => property_exists($c, 'applies_to_pos') && $c->applies_to_pos !== null ? (bool) $c->applies_to_pos : true,
            'rule_json' => $ruleJson,
            'status' => (string) $c->status,
            'effective_status' => $effectiveStatus,
            'max_redemptions' => $c->max_redemptions !== null ? (int) $c->max_redemptions : null,
            'redeemed_count' => (int) ($c->redeemed_count ?? 0),
            'expires_at' => IsoTime::toIso($c->expires_at),
            'created_at' => IsoTime::toIso($c->created_at ?? null),
        ];
    }
}
