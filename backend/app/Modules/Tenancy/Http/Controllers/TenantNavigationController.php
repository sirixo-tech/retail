<?php

declare(strict_types=1);

namespace App\Modules\Tenancy\Http\Controllers;

use App\Http\Controllers\Controller;
use App\Support\ApiResponse;
use App\Support\AuditLog;
use App\Support\Tenancy\TenantContext;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

/**
 * Tenant Sidebar Navigation Layout Customizer API.
 *
 * Powers:
 *  - GET  /api/v1/tenant/navigation-layout       (authenticated staff)
 *  - PUT  /api/v1/tenant/navigation-layout       (perm:settings.manage)
 *  - POST /api/v1/tenant/navigation-layout/reset (perm:settings.manage)
 */
class TenantNavigationController extends Controller
{
    /** @var list<string> */
    public const array LOCKED_ITEMS = ['/', '/settings'];

    public const int MIN_GROUPS = 1;

    public const int MAX_GROUPS = 12;

    public const int MAX_LABEL_LENGTH = 40;

    /**
     * Canonical 6-group default sidebar layout.
     *
     * @return array{
     *     show_headings: bool,
     *     groups: list<array{id: string, label: string, items: list<string>}>,
     *     hidden_items: list<string>
     * }
     */
    public static function defaultLayout(): array
    {
        return [
            'show_headings' => true,
            'groups' => [
                ['id' => 'main', 'label' => 'Main', 'items' => ['/']],
                ['id' => 'sales', 'label' => 'Sales', 'items' => ['/orders', '/pos-terminals', '/online-store', '/fleet']],
                ['id' => 'catalog', 'label' => 'Catalog', 'items' => ['/products', '/inventory']],
                ['id' => 'growth', 'label' => 'Growth', 'items' => ['/customers', '/loyalty', '/marketing', '/franchises']],
                ['id' => 'team', 'label' => 'Team', 'items' => ['/branches', '/hrm/company', '/attendance']],
                ['id' => 'system', 'label' => 'System', 'items' => ['/printers', '/reports', '/activity', '/settings', '/support']],
            ],
            'hidden_items' => [],
        ];
    }

    /**
     * Canonical list of all supported top-level console sidebar item hrefs.
     *
     * @return list<string>
     */
    public static function knownItemHrefs(): array
    {
        $hrefs = [];
        foreach (self::defaultLayout()['groups'] as $group) {
            foreach ($group['items'] as $href) {
                $hrefs[] = $href;
            }
        }

        return $hrefs;
    }

    /**
     * Normalize any raw tenant sidebar_layout payload into a safe, forward-compatible structure.
     * Callable from both HTTP endpoints and auth hydration (`LoginUser`).
     *
     * @param  array<string, mixed>|null  $raw
     * @return array{
     *     show_headings: bool,
     *     groups: list<array{id: string, label: string, items: list<string>}>,
     *     hidden_items: list<string>
     * }
     */
    public static function normalizeLayout(?array $raw): array
    {
        $default = self::defaultLayout();
        if ($raw === null || $raw === []) {
            return $default;
        }

        $knownSet = array_fill_keys(self::knownItemHrefs(), true);
        $lockedSet = array_fill_keys(self::LOCKED_ITEMS, true);

        $defaultGroupByHref = [];
        foreach ($default['groups'] as $defaultGroup) {
            foreach ($defaultGroup['items'] as $href) {
                $defaultGroupByHref[$href] = $defaultGroup['id'];
            }
        }

        $showHeadings = array_key_exists('show_headings', $raw)
            ? (bool) $raw['show_headings']
            : true;

        $normalizedGroups = [];
        $seenGroupIds = [];
        $seenItems = [];

        $rawGroups = is_array($raw['groups'] ?? null) ? $raw['groups'] : [];
        foreach (array_slice($rawGroups, 0, self::MAX_GROUPS) as $index => $group) {
            if (! is_array($group)) {
                continue;
            }

            $label = self::sanitizeLabel(is_string($group['label'] ?? null) ? $group['label'] : '');
            if ($label === '') {
                $label = 'Section '.($index + 1);
            }

            $rawId = is_string($group['id'] ?? null) ? trim($group['id']) : '';
            $baseSlug = Str::slug($rawId !== '' ? $rawId : $label, '-');
            if ($baseSlug === '') {
                $baseSlug = 'section-'.($index + 1);
            }
            $baseSlug = substr($baseSlug, 0, 48);

            $slug = $baseSlug;
            $suffix = 2;
            while (isset($seenGroupIds[$slug])) {
                $suffixStr = '-'.$suffix;
                $slug = substr($baseSlug, 0, 48 - strlen($suffixStr)).$suffixStr;
                $suffix++;
            }
            $seenGroupIds[$slug] = true;

            $items = [];
            $rawItems = is_array($group['items'] ?? null) ? $group['items'] : [];
            foreach ($rawItems as $candidate) {
                if (! is_string($candidate)) {
                    continue;
                }
                $href = trim($candidate);
                if (! isset($knownSet[$href]) || isset($seenItems[$href])) {
                    continue;
                }
                $seenItems[$href] = true;
                $items[] = $href;
            }

            $normalizedGroups[] = [
                'id' => $slug,
                'label' => $label,
                'items' => $items,
            ];
        }

        if ($normalizedGroups === []) {
            $normalizedGroups = $default['groups'];
            $seenItems = $knownSet;
        } else {
            // Forward-compatibility: append any canonical item omitted from saved groups into its default/fallback group.
            $groupIndexById = [];
            foreach ($normalizedGroups as $idx => $group) {
                $groupIndexById[$group['id']] = $idx;
            }

            foreach (self::knownItemHrefs() as $href) {
                if (isset($seenItems[$href])) {
                    continue;
                }
                $defaultGroupId = $defaultGroupByHref[$href] ?? null;
                if ($defaultGroupId !== null && isset($groupIndexById[$defaultGroupId])) {
                    $targetIdx = $groupIndexById[$defaultGroupId];
                } elseif ($href === '/') {
                    $targetIdx = 0;
                } else {
                    $targetIdx = count($normalizedGroups) - 1;
                }
                $normalizedGroups[$targetIdx]['items'][] = $href;
                $seenItems[$href] = true;
            }
        }

        $hiddenItems = [];
        $seenHidden = [];
        $rawHidden = is_array($raw['hidden_items'] ?? null) ? $raw['hidden_items'] : [];
        foreach ($rawHidden as $candidate) {
            if (! is_string($candidate)) {
                continue;
            }
            $href = trim($candidate);
            if (! isset($knownSet[$href]) || isset($lockedSet[$href]) || isset($seenHidden[$href])) {
                continue;
            }
            $seenHidden[$href] = true;
            $hiddenItems[] = $href;
        }

        return [
            'show_headings' => $showHeadings,
            'groups' => array_values($normalizedGroups),
            'hidden_items' => array_values($hiddenItems),
        ];
    }

    /**
     * GET /api/v1/tenant/navigation-layout
     */
    public function show(Request $request): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === null) {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $tenant = DB::table('tenants')->where('id', $tenantId)->first();
        if ($tenant === null) {
            return ApiResponse::error('tenant.not_found', 'Active tenant was not found.', 404);
        }

        $settings = self::decodeSettings($tenant->settings ?? null);
        $rawLayout = is_array($settings['sidebar_layout'] ?? null) ? $settings['sidebar_layout'] : null;
        $layout = self::normalizeLayout($rawLayout);

        return ApiResponse::ok($this->buildPayload($layout, $rawLayout !== null));
    }

    /**
     * PUT /api/v1/tenant/navigation-layout
     */
    public function update(Request $request): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === null) {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $tenant = DB::table('tenants')->where('id', $tenantId)->first();
        if ($tenant === null) {
            return ApiResponse::error('tenant.not_found', 'Active tenant was not found.', 404);
        }

        $knownHrefs = self::knownItemHrefs();

        $validated = $request->validate([
            'show_headings' => ['required', 'boolean'],
            'groups' => ['required', 'array', 'min:'.self::MIN_GROUPS, 'max:'.self::MAX_GROUPS],
            'groups.*.id' => ['required', 'string', 'min:1', 'max:48', 'regex:/^[a-z0-9]+(?:-[a-z0-9]+)*$/'],
            'groups.*.label' => ['required', 'string', 'min:1', 'max:'.self::MAX_LABEL_LENGTH],
            'groups.*.items' => ['present', 'array'],
            'groups.*.items.*' => ['required', 'string', Rule::in($knownHrefs)],
            'hidden_items' => ['sometimes', 'array'],
            'hidden_items.*' => ['required', 'string', Rule::in($knownHrefs)],
        ]);

        $errors = [];
        $seenGroupIds = [];
        $seenItems = [];

        foreach ($validated['groups'] as $idx => $group) {
            $groupId = (string) $group['id'];
            if (isset($seenGroupIds[$groupId])) {
                $errors["groups.{$idx}.id"] = ['Duplicate section identifier.'];
            }
            $seenGroupIds[$groupId] = true;

            $cleanLabel = self::sanitizeLabel((string) $group['label']);
            if ($cleanLabel === '') {
                $errors["groups.{$idx}.label"] = ['Section heading must contain at least one visible character.'];
            }

            foreach ($group['items'] as $itemIdx => $href) {
                $hrefStr = (string) $href;
                if (isset($seenItems[$hrefStr])) {
                    $errors["groups.{$idx}.items.{$itemIdx}"] = ["Navigation item {$hrefStr} can only appear once."];
                }
                $seenItems[$hrefStr] = true;
            }
        }

        if ($errors !== []) {
            throw ValidationException::withMessages($errors);
        }

        $normalized = self::normalizeLayout([
            'show_headings' => (bool) $validated['show_headings'],
            'groups' => $validated['groups'],
            'hidden_items' => $validated['hidden_items'] ?? [],
        ]);

        $settings = self::decodeSettings($tenant->settings ?? null);
        $settings['sidebar_layout'] = $normalized;

        DB::table('tenants')->where('id', $tenantId)->update([
            'settings' => json_encode($settings),
            'updated_at' => now(),
        ]);

        $actorId = $request->user()?->id !== null ? (string) $request->user()->id : null;
        AuditLog::write(
            $tenantId,
            $actorId,
            'tenant.navigation_layout_updated',
            $tenantId,
            [
                'show_headings' => $normalized['show_headings'],
                'group_count' => count($normalized['groups']),
                'hidden_count' => count($normalized['hidden_items']),
            ],
        );

        return ApiResponse::ok($this->buildPayload($normalized, true));
    }

    /**
     * POST /api/v1/tenant/navigation-layout/reset
     */
    public function reset(Request $request): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === null) {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $tenant = DB::table('tenants')->where('id', $tenantId)->first();
        if ($tenant === null) {
            return ApiResponse::error('tenant.not_found', 'Active tenant was not found.', 404);
        }

        $settings = self::decodeSettings($tenant->settings ?? null);
        unset($settings['sidebar_layout']);

        DB::table('tenants')->where('id', $tenantId)->update([
            'settings' => json_encode($settings),
            'updated_at' => now(),
        ]);

        $actorId = $request->user()?->id !== null ? (string) $request->user()->id : null;
        AuditLog::write(
            $tenantId,
            $actorId,
            'tenant.navigation_layout_reset',
            $tenantId,
            ['reset_to_default' => true],
        );

        return ApiResponse::ok($this->buildPayload(self::defaultLayout(), false));
    }

    /**
     * @param  array{
     *     show_headings: bool,
     *     groups: list<array{id: string, label: string, items: list<string>}>,
     *     hidden_items: list<string>
     * }  $layout
     * @return array<string, mixed>
     */
    private function buildPayload(array $layout, bool $isCustomized): array
    {
        return [
            'show_headings' => $layout['show_headings'],
            'groups' => $layout['groups'],
            'hidden_items' => $layout['hidden_items'],
            'layout' => $layout,
            'is_customized' => $isCustomized,
            'default_layout' => self::defaultLayout(),
            'locked_items' => self::LOCKED_ITEMS,
        ];
    }

    private function resolveTenantId(Request $request): ?string
    {
        if ($request->hasSession()) {
            $fromSession = trim((string) $request->session()->get('tenant_id', ''));
            if ($fromSession !== '') {
                return $fromSession;
            }
        }

        $fromContext = app(TenantContext::class)->id();
        if (is_string($fromContext) && trim($fromContext) !== '') {
            return trim($fromContext);
        }

        return null;
    }

    private static function sanitizeLabel(string $label): string
    {
        $clean = strip_tags($label);
        $clean = str_replace('&', ' ', $clean);
        $clean = (string) preg_replace('/[\x00-\x1F\x7F]+/', ' ', $clean);
        $clean = trim((string) preg_replace('/\s+/', ' ', $clean));

        return mb_substr($clean, 0, self::MAX_LABEL_LENGTH);
    }

    /**
     * @return array<string, mixed>
     */
    private static function decodeSettings(mixed $raw): array
    {
        if (is_array($raw)) {
            return $raw;
        }
        if (! is_string($raw) || $raw === '') {
            return [];
        }
        $decoded = json_decode($raw, true);

        return is_array($decoded) ? $decoded : [];
    }
}
