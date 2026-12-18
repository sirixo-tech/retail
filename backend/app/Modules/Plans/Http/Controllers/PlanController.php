<?php

namespace App\Modules\Plans\Http\Controllers;

use App\Modules\Plans\Models\Plan;
use App\Modules\Plans\Models\PlanFeature;
use App\Modules\Plans\Models\PlanPrice;
use App\Support\ApiResponse;
use App\Support\AuditLog;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

class PlanController
{
    public function index(Request $request): JsonResponse
    {
        $isPlatform = $request->user() !== null && method_exists($request->user(), 'isPlatform') && $request->user()->isPlatform();

        $subCounts = $isPlatform
            ? DB::table('subscriptions')
                ->selectRaw('plan_id, count(*) as total')
                ->groupBy('plan_id')
                ->pluck('total', 'plan_id')
            : collect();

        $allFeatures = DB::table('features')->orderBy('key')->get(['id', 'key', 'name', 'value_type']);

        $query = Plan::query()
            ->when(! ($isPlatform && $request->boolean('include_inactive')), fn ($q) => $q->where('status', 'active'))
            ->with(['prices', 'features.feature'])
            ->orderBy('sort');

        if ($request->filled('target_kind') && in_array($request->query('target_kind'), ['single_store', 'organization'], true)) {
            $tk = (string) $request->query('target_kind');
            $query->where('target_kind', $tk);
        }

        $plans = $query
            ->get()
            ->map(function (Plan $plan) use ($subCounts, $allFeatures, $isPlatform) {
                $featureMap = $plan->features->keyBy(fn ($row) => $row->feature?->key ?? '');

                $limits = $allFeatures
                    ->filter(fn ($f) => str_starts_with($f->key, 'limit.'))
                    ->map(function ($f) use ($featureMap) {
                        $row = $featureMap->get($f->key);

                        return [
                            'key' => $f->key,
                            'name' => $f->name,
                            'value' => $row ? (int) $row->value : 0,
                        ];
                    })->values();

                $features = $allFeatures
                    ->filter(fn ($f) => ! str_starts_with($f->key, 'limit.'))
                    ->map(function ($f) use ($featureMap) {
                        $row = $featureMap->get($f->key);
                        $val = $row ? (int) $row->value : 0;

                        return [
                            'key' => $f->key,
                            'name' => $f->name,
                            'value' => $val,
                            'enabled' => $val > 0,
                        ];
                    })->values();

                $isMultiStore = ($featureMap->get('module.multi_store')?->value ?? 0) > 0;
                $targetKind = ($plan->target_kind ?? '') === 'organization' || $isMultiStore ? 'organization' : 'single_store';

                $monthlyPrice = $plan->prices->firstWhere('cycle', 'monthly');
                $annualPrice = $plan->prices->firstWhere('cycle', 'annual')
                    ?? $plan->prices->firstWhere('cycle', 'yearly');

                $normalizedPrices = collect([$monthlyPrice, $annualPrice])
                    ->filter()
                    ->map(fn ($price) => [
                        'cycle' => $price->cycle === 'yearly' ? 'annual' : $price->cycle,
                        'amount_paise' => (int) $price->amount_paise,
                        'compare_at_paise' => $price->compare_at_paise ? (int) $price->compare_at_paise : null,
                        'trial_days' => (int) $price->trial_days,
                    ])
                    ->values();

                $payload = [
                    'id' => $plan->id,
                    'code' => $plan->code,
                    'name' => $plan->name,
                    'description' => $plan->description ?? '',
                    'target_kind' => $targetKind,
                    'status' => $plan->status,
                    'prices' => $normalizedPrices,
                    'limits' => $limits,
                    'features' => $features,
                ];
                if ($isPlatform) {
                    $payload['subscribers_count'] = (int) ($subCounts[$plan->id] ?? 0);
                }

                return $payload;
            });

        return ApiResponse::ok($plans);
    }

    public function store(Request $request): JsonResponse
    {
        $data = $request->validate([
            'name' => ['required', 'string', 'max:80'],
            'code' => ['required', 'string', 'max:40'],
            'description' => ['nullable', 'string', 'max:500'],
            'target_kind' => ['nullable', 'in:single_store,organization'],
            'monthly_paise' => ['required', 'integer', 'min:0'],
            'annual_paise' => ['nullable', 'integer', 'min:0'],
            'trial_days' => ['nullable', 'integer', 'min:0', 'max:365'],
            'limits' => ['nullable', 'array'],
            'features' => ['nullable', 'array'],
        ]);

        $code = Str::slug($data['code']);
        if (Plan::query()->where('code', $code)->exists()) {
            return ApiResponse::error('conflict.duplicate', 'A plan with that code already exists.', 422);
        }

        $features = is_array($data['features'] ?? null) ? $data['features'] : [];
        $targetKind = $data['target_kind'] ?? (! empty($features['module.multi_store']) ? 'organization' : 'single_store');
        if ($targetKind === 'organization') {
            $features['module.multi_store'] = 1;
        } else {
            $features['module.multi_store'] = 0;
        }

        $maxSort = (int) Plan::query()->max('sort');
        $plan = Plan::query()->create([
            'code' => $code,
            'name' => $data['name'],
            'description' => $data['description'] ?? null,
            'target_kind' => $targetKind,
            'status' => 'active',
            'sort' => $maxSort + 1,
            'is_public' => true,
        ]);

        $trial = (int) ($data['trial_days'] ?? 14);
        PlanPrice::query()->create([
            'plan_id' => $plan->id,
            'cycle' => 'monthly',
            'amount_paise' => (int) $data['monthly_paise'],
            'compare_at_paise' => null,
            'trial_days' => $trial,
        ]);

        $annualPaise = isset($data['annual_paise']) ? (int) $data['annual_paise'] : (int) round($data['monthly_paise'] * 10);
        PlanPrice::query()->create([
            'plan_id' => $plan->id,
            'cycle' => 'annual',
            'amount_paise' => $annualPaise,
            'compare_at_paise' => (int) $data['monthly_paise'] * 12,
            'trial_days' => $trial,
        ]);

        $this->syncPlanFeatures($plan->id, $data['limits'] ?? [], $features);
        AuditLog::write(null, $request->user()?->id, 'platform.plan_created', $plan->code);

        return ApiResponse::ok(['id' => $plan->id, 'code' => $plan->code, 'target_kind' => $targetKind], 201);
    }

    public function update(Request $request, string $code): JsonResponse
    {
        $plan = Plan::query()->where('code', $code)->first();
        if (! $plan) {
            return ApiResponse::error('resource.not_found', 'Plan not found.', 404);
        }

        $data = $request->validate([
            'name' => ['sometimes', 'required', 'string', 'max:80'],
            'description' => ['nullable', 'string', 'max:500'],
            'target_kind' => ['nullable', 'in:single_store,organization'],
            'status' => ['nullable', 'in:active,inactive,archived'],
            'monthly_paise' => ['nullable', 'integer', 'min:0'],
            'annual_paise' => ['nullable', 'integer', 'min:0'],
            'trial_days' => ['nullable', 'integer', 'min:0', 'max:365'],
            'limits' => ['nullable', 'array'],
            'features' => ['nullable', 'array'],
            'new_features' => ['nullable', 'array'],
            'removed_features' => ['nullable', 'array'],
        ]);

        if (isset($data['name'])) {
            $plan->name = $data['name'];
        }
        if (array_key_exists('description', $data)) {
            $plan->description = $data['description'];
        }
        if (isset($data['target_kind'])) {
            $plan->target_kind = $data['target_kind'];
            $data['features'] = is_array($data['features'] ?? null) ? $data['features'] : [];
            $data['features']['module.multi_store'] = $data['target_kind'] === 'organization' ? 1 : 0;
        }
        if (isset($data['status'])) {
            $plan->status = $data['status'];
        }
        $plan->save();

        $monthly = PlanPrice::query()->where('plan_id', $plan->id)->where('cycle', 'monthly')->first();
        if (isset($data['monthly_paise'])) {
            if ($monthly) {
                $monthly->amount_paise = (int) $data['monthly_paise'];
                if (isset($data['trial_days'])) {
                    $monthly->trial_days = (int) $data['trial_days'];
                }
                $monthly->save();
            } else {
                $monthly = PlanPrice::query()->create([
                    'plan_id' => $plan->id,
                    'cycle' => 'monthly',
                    'amount_paise' => (int) $data['monthly_paise'],
                    'trial_days' => (int) ($data['trial_days'] ?? 14),
                ]);
            }
        } elseif (isset($data['trial_days']) && $monthly) {
            $monthly->trial_days = (int) $data['trial_days'];
            $monthly->save();
        }

        $annual = PlanPrice::query()->where('plan_id', $plan->id)->where('cycle', 'annual')->first()
            ?? PlanPrice::query()->where('plan_id', $plan->id)->where('cycle', 'yearly')->first();
        if (isset($data['annual_paise'])) {
            $compareAt = isset($data['monthly_paise']) ? ((int) $data['monthly_paise'] * 12) : ($monthly ? ((int) $monthly->amount_paise * 12) : null);
            if ($annual) {
                $annual->cycle = 'annual';
                $annual->amount_paise = (int) $data['annual_paise'];
                if ($compareAt !== null) {
                    $annual->compare_at_paise = $compareAt;
                }
                if (isset($data['trial_days'])) {
                    $annual->trial_days = (int) $data['trial_days'];
                }
                $annual->save();
            } else {
                PlanPrice::query()->create([
                    'plan_id' => $plan->id,
                    'cycle' => 'annual',
                    'amount_paise' => (int) $data['annual_paise'],
                    'compare_at_paise' => $compareAt,
                    'trial_days' => (int) ($data['trial_days'] ?? ($monthly?->trial_days ?? 14)),
                ]);
            }
        } elseif (isset($data['trial_days']) && $annual) {
            $annual->trial_days = (int) $data['trial_days'];
            $annual->save();
        }

        if (! empty($data['new_features']) && is_array($data['new_features'])) {
            foreach ($data['new_features'] as $nf) {
                $label = trim((string) ($nf['name'] ?? ''));
                if ($label === '') {
                    continue;
                }
                $key = trim((string) ($nf['key'] ?? '')) ?: 'module.'.Str::snake(preg_replace('/[^A-Za-z0-9 ]/', '', $label));
                $exists = DB::table('features')->where('key', $key)->first();
                if (! $exists) {
                    DB::table('features')->insert([
                        'id' => (string) Str::uuid7(),
                        'key' => $key,
                        'name' => $label,
                        'value_type' => str_starts_with($key, 'limit.') ? 'integer' : 'boolean',
                        'created_at' => now(),
                        'updated_at' => now(),
                    ]);
                }
                $data['features'][$key] = 1;
            }
        }

        if (! empty($data['removed_features']) && is_array($data['removed_features'])) {
            foreach ($data['removed_features'] as $remKey) {
                $fId = DB::table('features')->where('key', (string) $remKey)->value('id');
                if ($fId) {
                    PlanFeature::query()->where('plan_id', $plan->id)->where('feature_id', $fId)->update([
                        'value' => 0,
                        'updated_at' => now(),
                    ]);
                }
            }
        }

        $this->syncPlanFeatures($plan->id, $data['limits'] ?? [], $data['features'] ?? []);
        AuditLog::write(null, $request->user()?->id, 'platform.plan_updated', $plan->code);

        return ApiResponse::ok(['code' => $plan->code, 'updated' => true]);
    }

    public function updateFeature(Request $request, string $code): JsonResponse
    {
        $data = $request->validate([
            'key' => ['required', 'string', 'max:80'],
            'value' => ['required', 'integer'],
        ]);
        $plan = Plan::query()->where('code', $code)->first();
        $featureId = DB::table('features')->where('key', $data['key'])->value('id');
        if (! $plan || ! $featureId) {
            return ApiResponse::error('resource.not_found', 'Plan feature not found.', 404);
        }
        PlanFeature::query()->updateOrCreate(
            ['plan_id' => $plan->id, 'feature_id' => $featureId],
            ['value' => (int) $data['value']],
        );

        AuditLog::write(null, $request->user()?->id, 'platform.plan_feature_updated', $plan->code.':'.$data['key']);

        return ApiResponse::ok(['code' => $plan->code, 'key' => $data['key'], 'value' => (int) $data['value']]);
    }

    /**
     * @param  array<string, int|numeric-string>  $limits
     * @param  array<string, int|bool|numeric-string>  $features
     */
    private function syncPlanFeatures(string $planId, array $limits, array $features): void
    {
        $all = array_merge($limits, $features);
        foreach ($all as $key => $val) {
            $featureId = DB::table('features')->where('key', (string) $key)->value('id');
            if (! $featureId) {
                continue;
            }
            $intVal = is_bool($val) ? ($val ? 1 : 0) : (int) $val;
            $existing = PlanFeature::query()->where('plan_id', $planId)->where('feature_id', $featureId)->first();
            if ($existing) {
                $existing->value = $intVal;
                $existing->save();
            } else {
                PlanFeature::query()->create([
                    'plan_id' => $planId,
                    'feature_id' => $featureId,
                    'value' => $intVal,
                ]);
            }
        }
    }
}
