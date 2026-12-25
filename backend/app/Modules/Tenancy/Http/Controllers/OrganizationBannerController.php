<?php

declare(strict_types=1);

namespace App\Modules\Tenancy\Http\Controllers;

use App\Modules\Plans\Support\Entitlement;
use App\Modules\Tenancy\Models\Tenant;
use App\Support\ApiResponse;
use App\Support\AuditLog;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;

/**
 * Organization Promo Banners CRUD + Authenticated Media Uploader (Logo / Cover / Promo Banners / Kiosk Slides).
 */
class OrganizationBannerController
{
    public function index(Request $request): JsonResponse
    {
        $org = $this->resolveOrg($request);
        if ($org instanceof JsonResponse) {
            return $org;
        }

        return ApiResponse::ok($this->listBanners($org));
    }

    public function store(Request $request): JsonResponse
    {
        $org = $this->resolveOrg($request);
        if ($org instanceof JsonResponse) {
            return $org;
        }

        $data = $request->validate([
            'title' => ['required', 'string', 'max:160'],
            'subtitle' => ['nullable', 'string', 'max:280'],
            'image_url' => ['required', 'string', 'max:500'],
            'cta_label' => ['nullable', 'string', 'max:60'],
            'cta_url' => ['nullable', 'string', 'max:500'],
            'target_tenant_id' => ['nullable', 'uuid'],
            'starts_at' => ['nullable', 'date'],
            'ends_at' => ['nullable', 'date', 'after_or_equal:starts_at'],
            'is_active' => ['sometimes', 'boolean'],
        ]);

        $targetTenantId = ! empty($data['target_tenant_id']) ? (string) $data['target_tenant_id'] : null;
        if ($targetTenantId !== null) {
            $validMember = Tenant::query()
                ->where('id', $targetTenantId)
                ->where('organization_id', $org->id)
                ->exists();
            if (! $validMember) {
                return ApiResponse::error('validation.failed', 'Selected store does not belong to this organization.', 422);
            }
        }

        $maxOrder = (int) DB::table('organization_banners')->where('tenant_id', $org->id)->max('sort_order');
        $id = (string) Str::uuid7();
        $orgTz = self::resolveOrganizationTimezone($org);
        $startsAt = self::normalizeScheduleBoundary($data['starts_at'] ?? null, $orgTz, false);
        $endsAt = self::normalizeScheduleBoundary($data['ends_at'] ?? null, $orgTz, true);

        DB::table('organization_banners')->insert([
            'id' => $id,
            'tenant_id' => $org->id,
            'title' => trim($data['title']),
            'subtitle' => isset($data['subtitle']) ? (trim((string) $data['subtitle']) ?: null) : null,
            'image_url' => trim($data['image_url']),
            'cta_label' => isset($data['cta_label']) ? (trim((string) $data['cta_label']) ?: null) : null,
            'cta_url' => isset($data['cta_url']) ? (trim((string) $data['cta_url']) ?: null) : null,
            'target_tenant_id' => $targetTenantId,
            'sort_order' => $maxOrder + 1,
            'starts_at' => $startsAt,
            'ends_at' => $endsAt,
            'is_active' => (bool) ($data['is_active'] ?? true),
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        AuditLog::write($org->id, $request->user()?->id, 'organization.banner_created', $id, ['title' => $data['title']]);

        $payload = $this->listBanners($org);
        $payload['created_id'] = $id;

        return ApiResponse::ok($payload, 201);
    }

    public function update(Request $request, string $bannerId): JsonResponse
    {
        $org = $this->resolveOrg($request);
        if ($org instanceof JsonResponse) {
            return $org;
        }

        $existing = DB::table('organization_banners')
            ->where('tenant_id', $org->id)
            ->where('id', $bannerId)
            ->first();
        if (! $existing) {
            return ApiResponse::error('resource.not_found', 'Promo banner not found.', 404);
        }

        $data = $request->validate([
            'title' => ['sometimes', 'required', 'string', 'max:160'],
            'subtitle' => ['nullable', 'string', 'max:280'],
            'image_url' => ['sometimes', 'required', 'string', 'max:500'],
            'cta_label' => ['nullable', 'string', 'max:60'],
            'cta_url' => ['nullable', 'string', 'max:500'],
            'target_tenant_id' => ['nullable', 'uuid'],
            'starts_at' => ['nullable', 'date'],
            'ends_at' => ['nullable', 'date'],
            'is_active' => ['sometimes', 'boolean'],
        ]);

        $targetTenantId = array_key_exists('target_tenant_id', $data)
            ? (! empty($data['target_tenant_id']) ? (string) $data['target_tenant_id'] : null)
            : $existing->target_tenant_id;

        if ($targetTenantId !== null) {
            $validMember = Tenant::query()
                ->where('id', $targetTenantId)
                ->where('organization_id', $org->id)
                ->exists();
            if (! $validMember) {
                return ApiResponse::error('validation.failed', 'Selected store does not belong to this organization.', 422);
            }
        }

        $orgTz = self::resolveOrganizationTimezone($org);
        $startsAt = array_key_exists('starts_at', $data)
            ? self::normalizeScheduleBoundary($data['starts_at'], $orgTz, false)
            : $existing->starts_at;
        $endsAt = array_key_exists('ends_at', $data)
            ? self::normalizeScheduleBoundary($data['ends_at'], $orgTz, true)
            : $existing->ends_at;

        if ($startsAt !== null && $endsAt !== null && Carbon::parse($endsAt, 'UTC')->lt(Carbon::parse($startsAt, 'UTC'))) {
            return ApiResponse::error('validation.failed', 'The end date must be on or after the start date.', 422);
        }

        DB::table('organization_banners')
            ->where('tenant_id', $org->id)
            ->where('id', $bannerId)
            ->update([
                'title' => array_key_exists('title', $data) ? trim((string) $data['title']) : $existing->title,
                'subtitle' => array_key_exists('subtitle', $data) ? (trim((string) ($data['subtitle'] ?? '')) ?: null) : $existing->subtitle,
                'image_url' => array_key_exists('image_url', $data) ? trim((string) $data['image_url']) : $existing->image_url,
                'cta_label' => array_key_exists('cta_label', $data) ? (trim((string) ($data['cta_label'] ?? '')) ?: null) : $existing->cta_label,
                'cta_url' => array_key_exists('cta_url', $data) ? (trim((string) ($data['cta_url'] ?? '')) ?: null) : $existing->cta_url,
                'target_tenant_id' => $targetTenantId,
                'starts_at' => $startsAt,
                'ends_at' => $endsAt,
                'is_active' => array_key_exists('is_active', $data) ? (bool) $data['is_active'] : (bool) $existing->is_active,
                'updated_at' => now(),
            ]);

        AuditLog::write($org->id, $request->user()?->id, 'organization.banner_updated', $bannerId);

        return ApiResponse::ok($this->listBanners($org));
    }

    public function destroy(Request $request, string $bannerId): JsonResponse
    {
        $org = $this->resolveOrg($request);
        if ($org instanceof JsonResponse) {
            return $org;
        }

        $deleted = DB::table('organization_banners')
            ->where('tenant_id', $org->id)
            ->where('id', $bannerId)
            ->delete();
        if (! $deleted) {
            return ApiResponse::error('resource.not_found', 'Promo banner not found.', 404);
        }

        AuditLog::write($org->id, $request->user()?->id, 'organization.banner_deleted', $bannerId);

        return ApiResponse::ok($this->listBanners($org));
    }

    public function reorder(Request $request): JsonResponse
    {
        $org = $this->resolveOrg($request);
        if ($org instanceof JsonResponse) {
            return $org;
        }

        $data = $request->validate([
            'ordered_ids' => ['required', 'array', 'min:1'],
            'ordered_ids.*' => ['uuid'],
        ]);

        foreach (array_values($data['ordered_ids']) as $idx => $id) {
            DB::table('organization_banners')
                ->where('tenant_id', $org->id)
                ->where('id', $id)
                ->update(['sort_order' => $idx, 'updated_at' => now()]);
        }

        return ApiResponse::ok($this->listBanners($org));
    }

    /**
     * POST /api/v1/organization/media
     * Upload organization logo, cover image, promo banner, or kiosk slide (images up to 5MB, videos up to 50MB).
     */
    public function uploadMedia(Request $request): JsonResponse
    {
        $org = $this->resolveOrg($request);
        if ($org instanceof JsonResponse) {
            return $org;
        }

        $kind = strtolower(trim((string) $request->input('kind', 'banner')));
        $allowVideo = $kind === 'kiosk_slide';

        $rules = $allowVideo
            ? ['file' => ['required', 'file', 'mimes:png,jpg,jpeg,webp,mp4,webm,mov', 'max:51200']]
            : ['file' => ['required', 'file', 'mimes:png,jpg,jpeg,webp', 'max:5120']];

        $request->validate($rules);
        $file = $request->file('file');

        try {
            app(Entitlement::class)->assertStorage((string) $org->id, (int) ($file->getSize() ?: 0));
        } catch (\RuntimeException $e) {
            if ($e->getMessage() === 'entitlement.limit_exceeded') {
                return ApiResponse::error('entitlement.limit_exceeded', 'Storage quota exceeded for your current plan.', 402);
            }
            throw $e;
        }

        $ext = strtolower($file->getClientOriginalExtension() ?: 'png');
        $mediaType = in_array($ext, ['mp4', 'webm', 'mov'], true) ? 'video' : 'image';
        $safeKind = preg_replace('/[^a-z0-9_-]/', '', $kind) ?: 'asset';
        $diskName = (string) config('filesystems.media_disk', config('filesystems.default', 'public'));
        if ($diskName === '' || $diskName === 'local') {
            $diskName = 'public';
        }
        $disk = Storage::disk($diskName);
        $filename = $safeKind.'-'.Str::lower(Str::random(12)).'.'.$ext;
        $storedPath = $disk->putFileAs("branding/organizations/{$org->id}", $file, $filename, ['visibility' => 'public']);
        $url = $diskName === 'public'
            ? '/storage/'.ltrim((string) $storedPath, '/')
            : $disk->url((string) $storedPath);

        return ApiResponse::ok([
            'url' => $url,
            'media_type' => $mediaType,
            'kind' => $safeKind,
        ], 201);
    }

    /**
     * @return array<string, mixed>
     */
    private function listBanners(Tenant $org): array
    {
        $rows = DB::table('organization_banners')
            ->where('tenant_id', $org->id)
            ->orderBy('sort_order')
            ->orderByDesc('created_at')
            ->get();

        $members = Tenant::query()
            ->where('organization_id', $org->id)
            ->orderBy('name')
            ->get(['id', 'name', 'slug'])
            ->keyBy('id');

        $banners = $rows->map(function ($b) use ($members) {
            $target = $b->target_tenant_id ? $members->get($b->target_tenant_id) : null;

            return [
                'id' => (string) $b->id,
                'title' => (string) $b->title,
                'subtitle' => $b->subtitle,
                'image_url' => (string) $b->image_url,
                'cta_label' => $b->cta_label,
                'cta_url' => $b->cta_url,
                'target_tenant_id' => $b->target_tenant_id ? (string) $b->target_tenant_id : null,
                'target_store_name' => $target?->name,
                'target_store_slug' => $target?->slug,
                'sort_order' => (int) $b->sort_order,
                'starts_at' => $b->starts_at,
                'ends_at' => $b->ends_at,
                'is_active' => (bool) $b->is_active,
                'created_at' => $b->created_at,
            ];
        })->values();

        return [
            'banners' => $banners,
            'stats' => [
                'total' => $banners->count(),
                'active' => $banners->where('is_active', true)->count(),
                'inactive' => $banners->where('is_active', false)->count(),
            ],
            'member_stores' => $members->values()->map(fn (Tenant $m) => [
                'id' => (string) $m->id,
                'name' => (string) $m->name,
                'slug' => (string) $m->slug,
            ])->values(),
        ];
    }

    public static function resolveOrganizationTimezone(Tenant $org): string
    {
        $settings = is_array($org->settings) ? $org->settings : [];
        $candidates = [
            $settings['timezone'] ?? null,
            $settings['general']['timezone'] ?? null,
            $settings['tenant']['timezone'] ?? null,
            $settings['storefront']['timezone'] ?? null,
        ];

        $validTimezones = timezone_identifiers_list();
        foreach ($candidates as $candidate) {
            $tz = trim((string) ($candidate ?? ''));
            if ($tz !== '' && in_array($tz, $validTimezones, true)) {
                return $tz;
            }
        }

        $storeTz = trim((string) (DB::table('stores')->where('tenant_id', $org->id)->value('timezone') ?? ''));
        if ($storeTz !== '' && in_array($storeTz, $validTimezones, true)) {
            return $storeTz;
        }

        return 'Asia/Kolkata';
    }

    public static function normalizeScheduleBoundary(mixed $raw, string $tz, bool $isEnd): ?string
    {
        if ($raw === null) {
            return null;
        }
        $clean = trim((string) $raw);
        if ($clean === '') {
            return null;
        }

        if (preg_match('/^\d{4}-\d{2}-\d{2}$/', $clean) === 1) {
            $dt = Carbon::createFromFormat('Y-m-d', $clean, $tz);

            return ($isEnd ? $dt->endOfDay() : $dt->startOfDay())->utc()->toDateTimeString();
        }

        if (preg_match('/(Z|[+-]\d{2}:?\d{2})$/i', $clean) === 1) {
            return Carbon::parse($clean)->utc()->toDateTimeString();
        }

        return Carbon::parse($clean, $tz)->utc()->toDateTimeString();
    }

    private function resolveOrg(Request $request): Tenant|JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'No active organization found.', 401);
        }
        $org = Tenant::query()->find($tenantId);
        if (! $org || $org->kind !== 'organization') {
            return ApiResponse::error('auth.forbidden', 'This endpoint is only available inside an organization workspace.', 403);
        }

        return $org;
    }
}
