<?php

namespace App\Modules\Plans\Support;

use App\Modules\Plans\Models\PlanFeature;
use App\Support\Licensing\Ed25519LicenseService;
use App\Support\Tenancy\TenantContext;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use RuntimeException;

class Entitlement
{
    public function assertOrders(string $tenantId): void
    {
        $limit = $this->value($tenantId, 'limit.orders_per_month');
        if ($limit < 0) {
            return;
        }
        $start = now()->startOfMonth();
        $orders = DB::table('orders')->where('tenant_id', $tenantId)->where('created_at', '>=', $start)->count();
        $counter = DB::table('sales')
            ->where('tenant_id', $tenantId)
            ->whereNull('order_id')
            ->where('created_at', '>=', $start)
            ->count();
        if ($orders + $counter >= $limit) {
            throw new RuntimeException('entitlement.limit_exceeded');
        }
    }

    public function allows(string $tenantId, string $feature): bool
    {
        return $this->value($tenantId, $feature) > 0;
    }

    /**
     * Enforce monthly SMS quota (`limit.sms_per_month`) for a tenant (`FLOW-10`).
     */
    public function assertSms(string $tenantId): void
    {
        if (! Schema::hasTable('features') || ! DB::table('features')->where('key', 'limit.sms_per_month')->exists()) {
            return;
        }
        $hasSub = DB::table('subscriptions')
            ->where('tenant_id', $tenantId)
            ->whereIn('status', ['active', 'trialing'])
            ->exists();
        if (! $hasSub && config('deployment.mode', 'saas') !== 'licensed') {
            return;
        }
        $limit = $this->value($tenantId, 'limit.sms_per_month');
        if ($limit < 0) {
            return;
        }
        if ($limit === 0) {
            throw new RuntimeException('entitlement.limit_exceeded');
        }
        if (! Schema::hasTable('sms_logs')) {
            return;
        }
        $sent = DB::table('sms_logs')
            ->where('tenant_id', $tenantId)
            ->where('created_at', '>=', now()->startOfMonth())
            ->whereIn('status', ['sent', 'delivered', 'queued'])
            ->count();
        if ($sent >= $limit) {
            throw new RuntimeException('entitlement.limit_exceeded');
        }
    }

    /**
     * Enforce per-tenant media storage cap (`limit.storage_mb`).
     * Negative value = unlimited; 0 or absent feature = no explicit storage cap configured yet.
     */
    public function assertStorage(string $tenantId, int $incomingBytes): void
    {
        $featureExists = DB::table('features')->where('key', 'limit.storage_mb')->exists();
        if (! $featureExists) {
            return;
        }

        $limitMb = $this->value($tenantId, 'limit.storage_mb');
        if ($limitMb < 0) {
            return;
        }
        if ($limitMb === 0) {
            // Check whether plan explicitly sets 0 vs feature unconfigured on plan
            $planId = $this->activePlanId($tenantId);
            $hasExplicitRow = $planId && PlanFeature::query()
                ->where('plan_id', $planId)
                ->whereHas('feature', fn ($q) => $q->where('key', 'limit.storage_mb'))
                ->exists();
            $hasOverride = DB::table('tenant_feature_overrides')
                ->join('features', 'features.id', '=', 'tenant_feature_overrides.feature_id')
                ->where('tenant_feature_overrides.tenant_id', $tenantId)
                ->where('features.key', 'limit.storage_mb')
                ->exists();
            if (! $hasExplicitRow && ! $hasOverride) {
                return;
            }
        }

        $usedBytes = 0;
        $brandingDir = public_path('branding/tenants');
        if (is_dir($brandingDir)) {
            foreach (glob($brandingDir.'/'.$tenantId.'.*') ?: [] as $f) {
                if (is_file($f)) {
                    $usedBytes += (int) filesize($f);
                }
            }
        }
        $tenantUploadDir = storage_path('app/public/tenants/'.$tenantId);
        if (is_dir($tenantUploadDir)) {
            $iter = new \RecursiveIteratorIterator(new \RecursiveDirectoryIterator($tenantUploadDir, \FilesystemIterator::SKIP_DOTS));
            foreach ($iter as $file) {
                if ($file->isFile()) {
                    $usedBytes += (int) $file->getSize();
                }
            }
        }

        if (($usedBytes + max(0, $incomingBytes)) > ($limitMb * 1024 * 1024)) {
            throw new RuntimeException('entitlement.limit_exceeded');
        }
    }

    public function value(string $tenantId, string $feature): int
    {
        if (config('deployment.mode', 'saas') === 'licensed') {
            return app(Ed25519LicenseService::class)->entitlementValue($feature);
        }

        $featureId = DB::table('features')->where('key', $feature)->value('id');
        if ($featureId) {
            $override = DB::table('tenant_feature_overrides')
                ->where('tenant_id', $tenantId)
                ->where('feature_id', $featureId)
                ->value('value');
            if ($override !== null) {
                return (int) $override;
            }
        }

        $context = $this->billingContext($tenantId);

        if ($context['effective_mode'] === 'organization_pays' && $context['organization_id']) {
            $orgPlanId = $this->activePlanId((string) $context['organization_id']);
            if (! $orgPlanId) {
                return 0;
            }
            // Q4: Under organization_pays, the org's `limit.stores` caps total member stores under the org,
            // while each individual member store defaults to 1 store outlet (unless overridden in org_governance.max_branches).
            if ($feature === 'limit.stores' && $context['tenant_kind'] === 'single_store') {
                $rawSettings = DB::table('tenants')->where('id', $tenantId)->value('settings');
                $memberSettings = $this->decodeSettings($rawSettings);
                $govMax = $memberSettings['org_governance']['max_branches'] ?? null;
                if (is_numeric($govMax) && (int) $govMax !== 0) {
                    return (int) $govMax;
                }

                return 1;
            }

            return $this->planFeatureValue($orgPlanId, $feature);
        }

        if ($context['effective_mode'] === 'hybrid' && $context['organization_id']) {
            $orgVal = 0;
            if ($context['is_tenant_covered']) {
                $coveredFeatures = $context['covered_features'];
                $isFeatureCovered = empty($coveredFeatures) || in_array($feature, $coveredFeatures, true);
                if ($isFeatureCovered) {
                    $orgPlanId = $this->activePlanId((string) $context['organization_id']);
                    if ($orgPlanId) {
                        $orgVal = $this->planFeatureValue($orgPlanId, $feature);
                    }
                }
            }

            $vendorPlanId = $this->activePlanId($tenantId);
            $vendorVal = $vendorPlanId ? $this->planFeatureValue($vendorPlanId, $feature) : 0;

            if ($orgVal < 0 || $vendorVal < 0) {
                return -1;
            }

            return max($orgVal, $vendorVal);
        }

        $planId = $this->activePlanId($tenantId);
        if (! $planId) {
            return 0;
        }

        return $this->planFeatureValue($planId, $feature);
    }

    /**
     * Resolve an enforceable numeric quota (>= 0), or null when unlimited (-1)
     * or when a minimal test fixture has neither a subscription nor an explicit feature row/override.
     */
    public function enforcedLimit(string $tenantId, string $feature): ?int
    {
        $limit = $this->value($tenantId, $feature);
        if ($limit < 0) {
            return null;
        }
        if ($limit > 0) {
            return $limit;
        }

        if (config('deployment.mode', 'saas') === 'licensed') {
            return 0;
        }

        $featureId = DB::table('features')->where('key', $feature)->value('id');
        if (! $featureId) {
            return null;
        }

        $hasOverride = DB::table('tenant_feature_overrides')
            ->where('tenant_id', $tenantId)
            ->where('feature_id', $featureId)
            ->exists();
        if ($hasOverride) {
            return 0;
        }

        $context = $this->billingContext($tenantId);
        $planHolderId = ($context['effective_mode'] === 'organization_pays' && ! empty($context['organization_id']))
            ? (string) $context['organization_id']
            : $tenantId;

        $hasAnySub = app(TenantContext::class)->withoutTenantScope(
            fn () => DB::table('subscriptions')->where('tenant_id', $planHolderId)->exists()
        );
        if (! $hasAnySub) {
            return null;
        }

        $activePlanId = $this->activePlanId($planHolderId);
        if (! $activePlanId) {
            // Subscription exists but is expired/cancelled/suspended -> fail closed
            return 0;
        }

        $hasExplicitPlanFeature = PlanFeature::query()
            ->where('plan_id', $activePlanId)
            ->where('feature_id', $featureId)
            ->exists();

        return $hasExplicitPlanFeature ? 0 : null;
    }

    /**
     * Resolve deterministic billing ownership and coverage rules for a tenant.
     *
     * @return array{
     *   tenant_id: string,
     *   tenant_kind: string,
     *   organization_id: string|null,
     *   organization_name: string|null,
     *   billing_mode: string,
     *   effective_mode: string,
     *   is_tenant_covered: bool,
     *   allow_vendor_plan_switch: bool,
     *   covered_features: list<string>
     * }
     */
    public function billingContext(string $tenantId): array
    {
        $tenant = DB::table('tenants')->where('id', $tenantId)->first();
        if (! $tenant) {
            return [
                'tenant_id' => $tenantId,
                'tenant_kind' => 'single_store',
                'organization_id' => null,
                'organization_name' => null,
                'billing_mode' => 'vendor_pays',
                'effective_mode' => 'vendor_pays',
                'is_tenant_covered' => false,
                'allow_vendor_plan_switch' => true,
                'covered_features' => [],
            ];
        }

        if ($tenant->kind === 'organization') {
            $orgSettings = $this->decodeSettings($tenant->settings ?? null);
            $mode = $this->normalizeBillingMode($tenant->billing_mode ?? ($orgSettings['billing']['mode'] ?? 'organization_pays'));

            return [
                'tenant_id' => $tenantId,
                'tenant_kind' => 'organization',
                'organization_id' => $tenant->id,
                'organization_name' => $tenant->name,
                'billing_mode' => $mode,
                'effective_mode' => $mode,
                'is_tenant_covered' => true,
                'allow_vendor_plan_switch' => true,
                'covered_features' => is_array($orgSettings['billing']['covered_features'] ?? null)
                    ? array_values($orgSettings['billing']['covered_features'])
                    : [],
            ];
        }

        $orgId = $tenant->organization_id ?? null;
        if (! $orgId) {
            return [
                'tenant_id' => $tenantId,
                'tenant_kind' => 'single_store',
                'organization_id' => null,
                'organization_name' => null,
                'billing_mode' => 'vendor_pays',
                'effective_mode' => 'vendor_pays',
                'is_tenant_covered' => false,
                'allow_vendor_plan_switch' => true,
                'covered_features' => [],
            ];
        }

        $org = DB::table('tenants')
            ->where('id', $orgId)
            ->whereNull('deleted_at')
            ->where('status', 'active')
            ->first();
        if (! $org) {
            return [
                'tenant_id' => $tenantId,
                'tenant_kind' => 'single_store',
                'organization_id' => null,
                'organization_name' => null,
                'billing_mode' => 'vendor_pays',
                'effective_mode' => 'vendor_pays',
                'is_tenant_covered' => false,
                'allow_vendor_plan_switch' => true,
                'covered_features' => [],
            ];
        }

        $orgSettings = $this->decodeSettings($org->settings ?? null);
        $billingConfig = is_array($orgSettings['billing'] ?? null) ? $orgSettings['billing'] : [];
        $mode = $this->normalizeBillingMode($org->billing_mode ?? ($billingConfig['mode'] ?? 'organization_pays'));

        $coveredTenantIds = is_array($billingConfig['covered_tenant_ids'] ?? null) ? $billingConfig['covered_tenant_ids'] : [];
        $coveredFeatures = is_array($billingConfig['covered_features'] ?? null) ? array_values($billingConfig['covered_features']) : [];
        $allowVendorSwitch = array_key_exists('allow_vendor_plan_switch', $billingConfig)
            ? (bool) $billingConfig['allow_vendor_plan_switch']
            : ($mode !== 'organization_pays');

        $tenantSettings = $this->decodeSettings($tenant->settings ?? null);
        $tenantOverrideMode = $tenantSettings['billing_mode_override'] ?? null;
        $effectiveMode = $mode;
        if ($tenantOverrideMode && in_array($tenantOverrideMode, ['organization_pays', 'vendor_pays', 'hybrid'], true)) {
            $effectiveMode = $tenantOverrideMode;
        }

        $isCovered = match ($effectiveMode) {
            'organization_pays' => true,
            'vendor_pays' => false,
            'hybrid' => empty($coveredTenantIds) || in_array($tenantId, $coveredTenantIds, true),
            default => true,
        };

        return [
            'tenant_id' => $tenantId,
            'tenant_kind' => 'single_store',
            'organization_id' => (string) $org->id,
            'organization_name' => (string) $org->name,
            'billing_mode' => $mode,
            'effective_mode' => $effectiveMode,
            'is_tenant_covered' => $isCovered,
            'allow_vendor_plan_switch' => $effectiveMode === 'vendor_pays' || ($effectiveMode !== 'organization_pays' && $allowVendorSwitch),
            'covered_features' => $coveredFeatures,
        ];
    }

    public function activePlanId(string $tenantId): ?string
    {
        $sub = app(TenantContext::class)->withoutTenantScope(
            fn () => DB::table('subscriptions')->where('tenant_id', $tenantId)->first()
        );
        if (! $sub) {
            return null;
        }

        if (in_array($sub->status, ['cancelled', 'expired', 'suspended'], true)) {
            return null;
        }

        if (in_array($sub->status, ['trialing', 'trial'], true) && ! empty($sub->trial_ends_at)) {
            $trialEnd = Carbon::parse($sub->trial_ends_at);
            $graceEnd = ! empty($sub->grace_ends_at) ? Carbon::parse($sub->grace_ends_at) : $trialEnd;
            if (now()->gt($trialEnd) && now()->gt($graceEnd)) {
                return null;
            }
        }

        if (in_array($sub->status, ['active', 'past_due'], true) && ! empty($sub->current_period_end)) {
            $periodEnd = Carbon::parse($sub->current_period_end);
            $graceEnd = ! empty($sub->grace_ends_at) ? Carbon::parse($sub->grace_ends_at) : $periodEnd;
            if (now()->gt($periodEnd) && now()->gt($graceEnd)) {
                return null;
            }
        }

        return (string) $sub->plan_id;
    }

    private function planFeatureValue(string $planId, string $feature): int
    {
        $value = PlanFeature::query()
            ->where('plan_id', $planId)
            ->whereHas('feature', fn ($query) => $query->where('key', $feature))
            ->value('value');

        return $value === null ? 0 : (int) $value;
    }

    private function normalizeBillingMode(?string $mode): string
    {
        return in_array($mode, ['organization_pays', 'vendor_pays', 'hybrid'], true)
            ? (string) $mode
            : 'organization_pays';
    }

    /**
     * @return array<string, mixed>
     */
    private function decodeSettings(mixed $raw): array
    {
        if (is_array($raw)) {
            return $raw;
        }
        if (is_string($raw) && $raw !== '') {
            $decoded = json_decode($raw, true);

            return is_array($decoded) ? $decoded : [];
        }

        return [];
    }
}
