<?php

declare(strict_types=1);

namespace Tests\Feature;

use App\Modules\Identity\Models\StaffProfile;
use App\Modules\Identity\Models\User;
use App\Modules\Tenancy\Actions\CreateTenant;
use App\Modules\Tenancy\Http\Controllers\TenantNavigationController;
use App\Modules\Tenancy\Models\Store;
use App\Modules\Tenancy\Models\Tenant;
use App\Support\Tenancy\TenantScope;
use Database\Seeders\DatabaseSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Str;
use Tests\TestCase;

class V17TenantNavigationLayoutTest extends TestCase
{
    use RefreshDatabase;

    /**
     * @return array{tenant: Tenant, store: Store, owner: User}
     */
    private function createWorkspace(string $slug): array
    {
        $this->seed(DatabaseSeeder::class);

        $email = "owner+{$slug}@selfx.test";
        $tenant = app(CreateTenant::class)->handle([
            'business_name' => Str::title(str_replace('-', ' ', $slug)),
            'legal_name' => Str::title(str_replace('-', ' ', $slug)),
            'slug' => $slug,
            'owner_name' => 'Owner '.$slug,
            'email' => $email,
            'password' => 'SecretPass@123',
            'plan_code' => 'business',
            'kind' => 'single_store',
        ], null);

        $tenant = $tenant->fresh();
        $owner = User::query()->where('email', $email)->firstOrFail();
        $owner->update(['must_change_password' => false]);

        $store = Store::withoutGlobalScope(TenantScope::class)
            ->where('tenant_id', $tenant->id)
            ->firstOrFail();

        return [
            'tenant' => $tenant,
            'store' => $store,
            'owner' => $owner,
        ];
    }

    /**
     * @param  array{tenant: Tenant, store: Store, owner: User}  $ws
     */
    private function actAsOwner(array $ws): self
    {
        return $this->actingAs($ws['owner'])->withSession([
            'tenant_id' => (string) $ws['tenant']->id,
            'store_id' => (string) $ws['store']->id,
        ]);
    }

    public function test_normalize_layout_returns_canonical_six_group_default_when_null_or_empty(): void
    {
        $fromNull = TenantNavigationController::normalizeLayout(null);
        $fromEmpty = TenantNavigationController::normalizeLayout([]);

        $this->assertSame(TenantNavigationController::defaultLayout(), $fromNull);
        $this->assertSame(TenantNavigationController::defaultLayout(), $fromEmpty);
        $this->assertTrue($fromNull['show_headings']);
        $this->assertCount(6, $fromNull['groups']);
        $this->assertSame(['main', 'sales', 'catalog', 'growth', 'team', 'system'], array_column($fromNull['groups'], 'id'));
        $this->assertSame([], $fromNull['hidden_items']);
        $this->assertCount(19, TenantNavigationController::knownItemHrefs());
    }

    public function test_normalize_layout_strips_locked_items_deduplicates_cleans_labels_and_appends_missing_items(): void
    {
        $tooManyGroups = [];
        for ($i = 1; $i <= 15; $i++) {
            $tooManyGroups[] = [
                'id' => "custom-{$i}",
                'label' => $i === 1 ? 'Sales & Daily Ops' : "Group {$i}",
                'items' => $i === 1 ? ['/', '/orders', '/orders', '/unknown-route'] : [],
            ];
        }

        $normalized = TenantNavigationController::normalizeLayout([
            'show_headings' => false,
            'groups' => $tooManyGroups,
            'hidden_items' => ['/', '/settings', '/marketing', '/marketing', '/not-real'],
        ]);

        $this->assertFalse($normalized['show_headings']);
        $this->assertCount(TenantNavigationController::MAX_GROUPS, $normalized['groups']);
        $this->assertSame('Sales Daily Ops', $normalized['groups'][0]['label']);
        $this->assertSame(['/', '/orders'], $normalized['groups'][0]['items']);

        // Core locked items ('/' and '/settings') and unknown items are stripped from hidden_items.
        $this->assertSame(['/marketing'], $normalized['hidden_items']);

        // Forward-compatibility: every known canonical item appears exactly once across all groups.
        $allPlaced = [];
        foreach ($normalized['groups'] as $group) {
            foreach ($group['items'] as $href) {
                $allPlaced[] = $href;
            }
        }
        $this->assertCount(count(TenantNavigationController::knownItemHrefs()), $allPlaced);
        $this->assertCount(count(array_unique($allPlaced)), $allPlaced);
        $this->assertContains('/settings', $allPlaced);
        $this->assertContains('/fleet', $allPlaced);
        $this->assertContains('/support', $allPlaced);
    }

    public function test_http_show_returns_default_layout_and_locked_items(): void
    {
        $ws = $this->createWorkspace('nav-show-default');

        $response = $this->actAsOwner($ws)->getJson('/api/v1/tenant/navigation-layout');

        $response->assertOk()
            ->assertJsonPath('data.show_headings', true)
            ->assertJsonPath('data.is_customized', false)
            ->assertJsonPath('data.locked_items', ['/', '/settings'])
            ->assertJsonPath('data.hidden_items', [])
            ->assertJsonCount(6, 'data.groups')
            ->assertJsonCount(6, 'data.default_layout.groups');
    }

    public function test_http_update_persists_layout_strips_locked_hidden_items_preserves_other_settings_and_writes_audit_log(): void
    {
        $ws = $this->createWorkspace('nav-update-persist');
        $tenantId = (string) $ws['tenant']->id;

        // Seed existing sibling keys in tenants.settings to ensure update does not clobber them.
        $existingSettings = json_decode((string) DB::table('tenants')->where('id', $tenantId)->value('settings'), true) ?: [];
        $existingSettings['profile'] = array_merge(
            is_array($existingSettings['profile'] ?? null) ? $existingSettings['profile'] : [],
            ['pick_rule' => 'FEFO', 'return_window' => '7 days'],
        );
        $existingSettings['custom_marker'] = ['keep' => 'intact-v17'];
        DB::table('tenants')->where('id', $tenantId)->update([
            'settings' => json_encode($existingSettings),
        ]);

        $payload = [
            'show_headings' => false,
            'groups' => [
                ['id' => 'daily-ops', 'label' => 'Daily Ops', 'items' => ['/', '/orders', '/pos-terminals', '/online-store', '/fleet']],
                ['id' => 'stock-catalog', 'label' => 'Stock & Catalog', 'items' => ['/products', '/inventory']],
                ['id' => 'back-office', 'label' => 'Back Office', 'items' => ['/customers', '/loyalty', '/marketing', '/franchises', '/branches', '/hrm/company', '/attendance', '/printers', '/reports', '/activity', '/settings', '/support']],
            ],
            'hidden_items' => ['/', '/settings', '/marketing', '/franchises'],
        ];

        $response = $this->actAsOwner($ws)->putJson('/api/v1/tenant/navigation-layout', $payload);

        $response->assertOk()
            ->assertJsonPath('data.show_headings', false)
            ->assertJsonPath('data.is_customized', true)
            ->assertJsonPath('data.groups.0.id', 'daily-ops')
            ->assertJsonPath('data.groups.0.label', 'Daily Ops')
            ->assertJsonPath('data.groups.1.label', 'Stock Catalog')
            ->assertJsonPath('data.hidden_items', ['/marketing', '/franchises'])
            ->assertJsonPath('data.locked_items', ['/', '/settings']);

        // Reload raw tenants.settings and verify both sidebar_layout and untouched sibling keys.
        $storedSettings = json_decode((string) DB::table('tenants')->where('id', $tenantId)->value('settings'), true);
        $this->assertIsArray($storedSettings);
        $this->assertSame('intact-v17', $storedSettings['custom_marker']['keep'] ?? null);
        $this->assertSame('FEFO', $storedSettings['profile']['pick_rule'] ?? null);
        $this->assertSame('7 days', $storedSettings['profile']['return_window'] ?? null);
        $this->assertFalse($storedSettings['sidebar_layout']['show_headings']);
        $this->assertSame(['/marketing', '/franchises'], $storedSettings['sidebar_layout']['hidden_items']);

        // Verify AuditLog entry written.
        $auditRow = DB::table('audit_logs')
            ->where('tenant_id', $tenantId)
            ->where('action', 'tenant.navigation_layout_updated')
            ->first();
        $this->assertNotNull($auditRow);

        // Verify auth/staff/me hydrates sidebar_layout and business_features cleanly.
        $meRes = $this->actAsOwner($ws)->getJson('/api/v1/auth/staff/me');
        $meRes->assertOk()
            ->assertJsonPath('data.sidebar_layout.show_headings', false)
            ->assertJsonPath('data.sidebar_layout.groups.0.id', 'daily-ops')
            ->assertJsonPath('data.sidebar_layout.hidden_items', ['/marketing', '/franchises']);
        $this->assertIsArray($meRes->json('data.business_features'));
    }

    public function test_http_reset_removes_custom_layout_preserves_other_settings_and_writes_audit_log(): void
    {
        $ws = $this->createWorkspace('nav-reset-flow');
        $tenantId = (string) $ws['tenant']->id;

        $existingSettings = json_decode((string) DB::table('tenants')->where('id', $tenantId)->value('settings'), true) ?: [];
        $existingSettings['keep_me'] = 'preserved-after-reset';
        $existingSettings['sidebar_layout'] = [
            'show_headings' => false,
            'groups' => [
                ['id' => 'custom-one', 'label' => 'Only Group', 'items' => TenantNavigationController::knownItemHrefs()],
            ],
            'hidden_items' => ['/support'],
        ];
        DB::table('tenants')->where('id', $tenantId)->update([
            'settings' => json_encode($existingSettings),
        ]);

        $resetRes = $this->actAsOwner($ws)->postJson('/api/v1/tenant/navigation-layout/reset');

        $resetRes->assertOk()
            ->assertJsonPath('data.show_headings', true)
            ->assertJsonPath('data.is_customized', false)
            ->assertJsonPath('data.hidden_items', [])
            ->assertJsonCount(6, 'data.groups');

        $storedSettings = json_decode((string) DB::table('tenants')->where('id', $tenantId)->value('settings'), true);
        $this->assertIsArray($storedSettings);
        $this->assertArrayNotHasKey('sidebar_layout', $storedSettings);
        $this->assertSame('preserved-after-reset', $storedSettings['keep_me'] ?? null);

        $auditRow = DB::table('audit_logs')
            ->where('tenant_id', $tenantId)
            ->where('action', 'tenant.navigation_layout_reset')
            ->first();
        $this->assertNotNull($auditRow);
    }

    public function test_http_update_validates_groups_labels_unknown_hrefs_and_duplicate_items(): void
    {
        $ws = $this->createWorkspace('nav-validation-rules');

        // 1. Empty groups array
        $this->actAsOwner($ws)
            ->putJson('/api/v1/tenant/navigation-layout', [
                'show_headings' => true,
                'groups' => [],
                'hidden_items' => [],
            ])
            ->assertStatus(422);

        // 2. Unknown navigation href
        $this->actAsOwner($ws)
            ->putJson('/api/v1/tenant/navigation-layout', [
                'show_headings' => true,
                'groups' => [
                    ['id' => 'main', 'label' => 'Main', 'items' => ['/', '/non-existent-page']],
                ],
                'hidden_items' => [],
            ])
            ->assertStatus(422);

        // 3. Duplicate navigation item across groups
        $this->actAsOwner($ws)
            ->putJson('/api/v1/tenant/navigation-layout', [
                'show_headings' => true,
                'groups' => [
                    ['id' => 'first', 'label' => 'First', 'items' => ['/', '/orders']],
                    ['id' => 'second', 'label' => 'Second', 'items' => ['/orders', '/settings']],
                ],
                'hidden_items' => [],
            ])
            ->assertStatus(422);

        // 4. Label becomes empty after cleaning '&' and whitespace
        $this->actAsOwner($ws)
            ->putJson('/api/v1/tenant/navigation-layout', [
                'show_headings' => true,
                'groups' => [
                    ['id' => 'bad-label', 'label' => ' & ', 'items' => ['/']],
                ],
                'hidden_items' => [],
            ])
            ->assertStatus(422);
    }

    public function test_http_rbac_allows_staff_to_read_but_blocks_updating_or_resetting_without_settings_manage(): void
    {
        $ws = $this->createWorkspace('nav-rbac-guard');
        $tenantId = (string) $ws['tenant']->id;
        $storeId = (string) $ws['store']->id;

        $cashier = User::create([
            'id' => (string) Str::uuid7(),
            'kind' => 'staff',
            'name' => 'Counter Cashier',
            'email' => 'cashier-nav@selfx.test',
            'password' => Hash::make('SecretPass@123'),
            'status' => 'active',
            'must_change_password' => false,
        ]);

        StaffProfile::create([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenantId,
            'user_id' => $cashier->id,
            'display_name' => $cashier->name,
            'status' => 'active',
        ]);

        $cashierRole = DB::table('roles')
            ->where('tenant_id', $tenantId)
            ->where('name', 'cashier')
            ->first();
        $this->assertNotNull($cashierRole);

        DB::table('model_has_roles')->insert([
            'id' => (string) Str::uuid7(),
            'role_id' => $cashierRole->id,
            'model_type' => User::class,
            'model_id' => $cashier->id,
            'tenant_id' => $tenantId,
            'store_id' => $storeId,
        ]);

        $asCashier = $this->actingAs($cashier)->withSession([
            'tenant_id' => $tenantId,
            'store_id' => $storeId,
        ]);

        // Authenticated staff can read their workspace navigation layout
        $asCashier->getJson('/api/v1/tenant/navigation-layout')->assertOk();

        // Updating and resetting require perm:settings.manage
        $asCashier->putJson('/api/v1/tenant/navigation-layout', TenantNavigationController::defaultLayout())
            ->assertStatus(403);

        $asCashier->postJson('/api/v1/tenant/navigation-layout/reset')
            ->assertStatus(403);
    }
}
