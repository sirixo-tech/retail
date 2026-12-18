<?php

namespace Tests\Feature;

use App\Modules\Identity\Models\User;
use App\Modules\Inventory\Actions\PostStock;
use App\Modules\Inventory\Models\StoreItem;
use App\Modules\Pos\Actions\CompleteCashSale;
use App\Modules\Tenancy\Actions\CreateTenant;
use App\Modules\Tenancy\Models\Store;
use Database\Seeders\DatabaseSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Str;
use RuntimeException;
use Tests\TestCase;

class Phase1SecurityBaselineTest extends TestCase
{
    use RefreshDatabase;

    private function createProvisionedTenant(string $slug = 'sec-mart'): array
    {
        $this->seed(DatabaseSeeder::class);
        $tenant = app(CreateTenant::class)->handle([
            'kind' => 'single_store',
            'business_name' => 'Sec Mart',
            'owner_name' => 'Sec Owner',
            'slug' => $slug,
            'email' => "owner@{$slug}.test",
            'password' => 'SecretPass123!',
            'plan_code' => 'starter',
        ], null);
        $store = Store::withoutTenancy()->where('tenant_id', $tenant->id)->firstOrFail();
        $owner = User::query()->where('email', "owner@{$slug}.test")->firstOrFail();

        return [$tenant, $store, $owner];
    }

    public function test_driver_availability_blocks_unauthenticated_idor(): void
    {
        $res = $this->postJson('/api/v1/public/driver-app/availability', [
            'is_online' => false,
            'driver_user_id' => (string) Str::uuid7(),
        ]);

        $res->assertStatus(401);
    }

    public function test_security_headers_and_sanitized_health_endpoint(): void
    {
        $res = $this->getJson('/api/v1/health');
        $res->assertStatus(200);
        $res->assertHeader('X-Content-Type-Options', 'nosniff');
        $res->assertHeader('X-Frame-Options', 'SAMEORIGIN');
        $res->assertHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
        $this->assertNotEmpty($res->headers->get('Content-Security-Policy'));

        // Public health must not leak raw driver names or disk GB details
        $json = $res->json();
        $this->assertArrayNotHasKey('message', $json['checks']['database'] ?? []);
        $this->assertArrayNotHasKey('message', $json['checks']['storage'] ?? []);
    }

    public function test_negative_stock_guard_enforced_when_reserved_is_zero(): void
    {
        [$tenant, $store] = $this->createProvisionedTenant('stock-guard');

        $itemId = (string) Str::uuid7();
        DB::table('store_items')->insert([
            'id' => $itemId,
            'tenant_id' => $tenant->id,
            'store_id' => $store->id,
            'sku' => 'SKU-NEG-1',
            'name_override' => 'Test Biscuit',
            'track_stock' => true,
            'status' => 'active',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        DB::table('stock_balances')->insert([
            'id' => (string) Str::uuid7(),
            'store_item_id' => $itemId,
            'store_id' => $store->id,
            'on_hand' => 2,
            'reserved' => 0,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $item = StoreItem::withoutTenancy()->findOrFail($itemId);

        $this->expectException(RuntimeException::class);
        $this->expectExceptionMessage('conflict.insufficient_stock');

        app(PostStock::class)->post($item, -5.0, 'sale', null, false);
    }

    public function test_bill_discount_reduces_gst_taxable_value(): void
    {
        [$tenant, $store, $owner] = $this->createProvisionedTenant('gst-disc');

        // Ensure open shift
        $counter = DB::table('counters')->where('store_id', $store->id)->first();
        DB::table('shifts')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenant->id,
            'store_id' => $store->id,
            'counter_id' => $counter->id,
            'user_id' => $owner->id,
            'status' => 'open',
            'opening_cash_paise' => 0,
            'opened_at' => now(),
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $itemId = (string) Str::uuid7();
        DB::table('store_items')->insert([
            'id' => $itemId,
            'tenant_id' => $tenant->id,
            'store_id' => $store->id,
            'sku' => 'SKU-GST-1',
            'name_override' => 'GST Item',
            'track_stock' => false,
            'gst_bps' => 1800,
            'status' => 'active',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        $priceListId = DB::table('price_lists')->where('tenant_id', $tenant->id)->value('id');
        if (! $priceListId) {
            $priceListId = (string) Str::uuid7();
            DB::table('price_lists')->insert([
                'id' => $priceListId,
                'tenant_id' => $tenant->id,
                'name' => 'Default',
                'is_default' => true,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }
        DB::table('store_item_prices')->insert([
            'id' => (string) Str::uuid7(),
            'price_list_id' => $priceListId,
            'store_item_id' => $itemId,
            'selling_price_paise' => 11800,
            'mrp_paise' => 11800,
            'starts_at' => now()->subDay(),
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // 100% discount must yield zero GST and zero total
        $sale = app(CompleteCashSale::class)->handle(
            store: $store,
            userId: (string) $owner->id,
            clientUuid: (string) Str::uuid7(),
            lines: [['store_item_id' => $itemId, 'qty' => 1]],
            cashTenderPaise: 0,
            discountPaise: 11800,
        );

        $this->assertSame(0, (int) $sale['total_paise']);
        $this->assertSame(0, (int) $sale['cgst_paise']);
        $this->assertSame(0, (int) $sale['sgst_paise']);
        $dbSale = DB::table('sales')->where('id', $sale['id'])->first();
        $this->assertSame(0, (int) $dbSale->igst_paise);
        $this->assertSame(0, (int) $dbSale->subtotal_paise);
    }

    public function test_webhooks_reject_unsigned_requests(): void
    {
        $tenantId = (string) Str::uuid7();

        $this->postJson("/api/v1/public/integrations/whatsapp/{$tenantId}/webhook", ['entry' => []])
            ->assertStatus(401);

        $this->postJson("/api/v1/public/integrations/email/{$tenantId}/bounce", ['email' => 'victim@example.com'])
            ->assertStatus(401);
    }

    public function test_svg_logo_upload_is_rejected(): void
    {
        [$tenant, $store, $owner] = $this->createProvisionedTenant('svg-block');

        $svg = UploadedFile::fake()->createWithContent('evil.svg', '<svg><script>alert(1)</script></svg>');

        $res = $this->actingAs($owner)
            ->withSession(['tenant_id' => $tenant->id, 'active_store_id' => $store->id])
            ->post('/api/v1/auth/logo', ['logo' => $svg]);

        $res->assertStatus(422);
    }

    public function test_push_service_account_json_is_encrypted_and_masked(): void
    {
        $admin = User::query()->create([
            'id' => (string) Str::uuid7(),
            'kind' => 'platform',
            'name' => 'Root Admin',
            'email' => 'root-push@selfx.test',
            'password' => Hash::make('SecretPass123!'),
            'status' => 'active',
        ]);

        $saJson = json_encode([
            'project_id' => 'demo-proj',
            'private_key' => '-----BEGIN PRIVATE KEY-----\nTEST\n-----END PRIVATE KEY-----',
            'client_email' => 'fcm@demo-proj.iam.gserviceaccount.com',
        ]);

        $res = $this->actingAs($admin)->putJson('/api/v1/platform/push-notifications', [
            'project_id' => 'demo-proj',
            'service_account_json' => $saJson,
        ]);

        $res->assertStatus(200);
        $this->assertSame('********', $res->json('data.service_account_json'));
        $this->assertTrue((bool) $res->json('data.has_service_account'));

        $stored = DB::table('platform_push_settings')->value('service_account_json');
        $this->assertStringStartsWith('enc:', (string) $stored);
        $this->assertStringNotContainsString('BEGIN PRIVATE KEY', (string) $stored);
    }

    public function test_forgot_and_reset_password_flow(): void
    {
        [$tenant, $store, $owner] = $this->createProvisionedTenant('pw-reset');

        // Unknown email still returns 200 (no enumeration)
        $this->postJson('/api/v1/auth/forgot-password', ['email' => 'nobody@example.com'])
            ->assertStatus(200)
            ->assertJsonPath('data.sent', true);

        // Known email creates hashed token
        $this->postJson('/api/v1/auth/forgot-password', ['email' => $owner->email])
            ->assertStatus(200);

        $plainToken = Str::random(64);
        DB::table('password_reset_tokens')->where('email', $owner->email)->update([
            'token' => hash('sha256', $plainToken),
        ]);

        $this->postJson('/api/v1/auth/reset-password', [
            'email' => $owner->email,
            'token' => $plainToken,
            'password' => 'NewSecurePass99!',
            'password_confirmation' => 'NewSecurePass99!',
        ])->assertStatus(200)->assertJsonPath('data.reset', true);

        $this->assertTrue(Hash::check('NewSecurePass99!', (string) $owner->fresh()->password));
    }
}
