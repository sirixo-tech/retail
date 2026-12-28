<?php

namespace App\Modules\Printing\Http\Controllers;

use App\Modules\Identity\Support\PermissionResolver;
use App\Modules\Printing\Enums\DocumentKind;
use App\Modules\Printing\Services\PrintProfileService;
use App\Support\ActivityLogger;
use App\Support\ApiResponse;
use App\Support\SettingsDiffHelper;
use App\Support\Tenancy\TenantContext;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

class PrintProfileController
{
    public function __construct(
        private PrintProfileService $profileService,
        private TenantContext $tenantContext,
    ) {}

    /**
     * Get print profiles for a store.
     */
    public function index(Request $request): JsonResponse
    {
        $storeId = $request->query('store_id') ?: $this->resolveStoreId($request);
        if (! $storeId) {
            return ApiResponse::error('validation.failed', 'store_id parameter is required.', 422);
        }

        if ($denied = $this->assertStoreAccess($request, (string) $storeId)) {
            return $denied;
        }

        $profiles = $this->profileService->getStoreProfiles((string) $storeId);

        return ApiResponse::ok($profiles);
    }

    /**
     * Create or update a print profile routing configuration.
     */
    public function save(Request $request): JsonResponse
    {
        $data = $request->validate([
            'store_id' => ['required', 'string'],
            'document_kind' => ['required', 'string', 'in:receipt,label,pick_list,delivery_note,invoice_pdf,report_pdf'],
            'printer_id' => ['required', 'string'],
            'template_id' => ['nullable', 'string'],
            'driver_name' => ['nullable', 'string', 'in:escpos,system,epson_epos,star_webprnt,sdk'],
            'cut_mode' => ['nullable', 'string', 'in:none,partial,full'],
            'open_drawer_on' => ['nullable', 'string', 'in:never,cash,all_payments'],
            'orientation' => ['nullable', 'string', 'in:portrait,landscape'],
        ]);

        if ($denied = $this->assertStoreAccess($request, (string) $data['store_id'])) {
            return $denied;
        }

        $tenantId = $this->resolveTenantId($request);
        $printerQuery = DB::table('printers')
            ->where('id', $data['printer_id'])
            ->where('store_id', $data['store_id'])
            ->whereNull('deleted_at');
        if ($tenantId) {
            $printerQuery->where('tenant_id', $tenantId);
        }
        if (! $printerQuery->exists()) {
            return ApiResponse::error('validation.failed', 'Selected printer does not belong to this store.', 422);
        }

        $kind = DocumentKind::from($data['document_kind']);
        $existingProfile = DB::table('print_profiles')
            ->where('store_id', $data['store_id'])
            ->where('document_kind', $data['document_kind'])
            ->first();
        $beforeProfile = $existingProfile ? [
            'printer_id' => $existingProfile->printer_id ?? null,
            'template_id' => $existingProfile->template_id ?? null,
            'driver_name' => $existingProfile->driver_name ?? null,
            'cut_mode' => $existingProfile->cut_mode ?? null,
            'open_drawer_on' => $existingProfile->open_drawer_on ?? null,
            'orientation' => $existingProfile->orientation ?? null,
        ] : [];

        $profile = $this->profileService->saveProfile(
            $data['store_id'],
            $kind,
            $data
        );

        $afterProfile = [
            'printer_id' => $profile->printer_id ?? ($data['printer_id'] ?? null),
            'template_id' => $profile->template_id ?? ($data['template_id'] ?? null),
            'driver_name' => $profile->driver_name ?? ($data['driver_name'] ?? null),
            'cut_mode' => $profile->cut_mode ?? ($data['cut_mode'] ?? null),
            'open_drawer_on' => $profile->open_drawer_on ?? ($data['open_drawer_on'] ?? null),
            'orientation' => $profile->orientation ?? ($data['orientation'] ?? null),
        ];
        $diff = SettingsDiffHelper::diff($beforeProfile, $afterProfile);
        ActivityLogger::record(
            tenantId: $tenantId,
            actorId: $request->user()?->id ? (string) $request->user()->id : null,
            module: 'devices',
            action: $existingProfile ? 'print_profile.updated' : 'print_profile.created',
            entityType: 'print_profile',
            entityId: isset($profile->id) ? (string) $profile->id : (string) $data['printer_id'],
            entityLabel: (string) $data['document_kind'],
            before: $existingProfile ? $diff['before'] : null,
            after: $existingProfile ? $diff['after'] : $afterProfile,
            request: $request,
            storeId: (string) $data['store_id'],
        );

        return ApiResponse::ok($profile);
    }

    private function resolveTenantId(Request $request): ?string
    {
        $fromToken = (string) ($request->attributes->get('token_tenant_id') ?? '');
        if ($fromToken !== '') {
            return $fromToken;
        }
        $fromCtx = (string) ($this->tenantContext->id() ?? '');
        if ($fromCtx !== '') {
            return $fromCtx;
        }
        $fromSession = $request->hasSession() ? (string) ($request->session()->get('tenant_id') ?? '') : '';
        if ($fromSession !== '') {
            return $fromSession;
        }

        return null;
    }

    private function assertStoreAccess(Request $request, string $storeId): ?JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if (! $tenantId) {
            return ApiResponse::error('auth.unauthorized', 'Active tenant context is required.', 401);
        }

        $ownsStore = DB::table('stores')
            ->where('id', $storeId)
            ->where('tenant_id', $tenantId)
            ->exists();
        if (! $ownsStore) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }

        if ($request->user()) {
            $resolver = app(PermissionResolver::class);
            $allowed = method_exists($resolver, 'assignedStoreIds')
                ? $resolver->assignedStoreIds((string) $request->user()->id, $tenantId)
                : null;
            if ($allowed !== null && ! in_array($storeId, $allowed, true)) {
                return ApiResponse::error('auth.forbidden', 'You are not authorized to manage print profiles for this branch.', 403);
            }
        }

        return null;
    }

    private function resolveStoreId(Request $request): ?string
    {
        $tenantId = $this->resolveTenantId($request);
        if (! $tenantId) {
            return null;
        }

        return DB::table('stores')
            ->where('tenant_id', $tenantId)
            ->where('is_default', true)
            ->value('id') ?: DB::table('stores')->where('tenant_id', $tenantId)->value('id');
    }
}
