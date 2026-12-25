<?php

namespace Tests\Feature;

use App\Models\User;
use App\Modules\Ai\Services\AiConfigStore;
use App\Modules\Ai\Services\AiUsageMeter;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Tests\TestCase;

class Phase1AiPlatformHardeningTest extends TestCase
{
    use RefreshDatabase;

    private User $platformAdmin;

    private string $tenantId;

    private string $storeId;

    protected function setUp(): void
    {
        parent::setUp();

        $this->platformAdmin = User::factory()->create([
            'kind' => 'platform',
            'must_change_password' => false,
        ]);

        $this->tenantId = (string) Str::uuid();
        DB::table('tenants')->insert([
            'id' => $this->tenantId,
            'name' => 'Alpha Retail',
            'slug' => 'alpha-retail',
            'email' => 'owner@alpha.test',
            'kind' => 'retailer',
            'status' => 'active',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $this->storeId = (string) Str::uuid();
        DB::table('stores')->insert([
            'id' => $this->storeId,
            'tenant_id' => $this->tenantId,
            'name' => 'Alpha Flagship',
            'code' => 'ALP1',
            'public_slug' => 'alpha-flagship',
            'is_default' => true,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
    }

    public function test_ai_settings_encrypt_keys_in_db_survive_cache_flush_and_mask_output(): void
    {
        $rawKey = 'AIzaSyTestSecretKey9876543210';

        $res = $this->actingAs($this->platformAdmin)
            ->putJson('/api/v1/platform/ai/settings', [
                'ai_enabled' => true,
                'active_provider' => 'groq',
                'gemini_api_key' => $rawKey,
                'groq_api_key' => 'gsk_live_test_1234567890',
                'credits_per_store' => 350,
            ])
            ->assertOk();

        // Response must mask the raw key
        $this->assertStringContainsString('••••', (string) $res->json('data.gemini_api_key'));
        $this->assertStringNotContainsString($rawKey, (string) $res->getContent());

        // DB row must NOT contain the plaintext key
        $dbValue = (string) DB::table('platform_config_store')
            ->where('key', 'platform_ai_config_v2')
            ->value('value');
        $this->assertNotEmpty($dbValue);
        $this->assertStringNotContainsString($rawKey, $dbValue);
        $this->assertStringContainsString('enc:', $dbValue);

        // Survives full cache flush
        Cache::flush();
        $cfg = AiConfigStore::get();
        $this->assertSame($rawKey, $cfg['gemini_api_key']);
        $this->assertSame(350, (int) $cfg['credits_per_store']);

        // Image provider fallback: active_provider=groq should automatically resolve gemini
        $imgProvider = AiConfigStore::resolveImageProvider();
        $this->assertNotNull($imgProvider);
        $this->assertSame('gemini', $imgProvider['provider']);

        // Secret scrubbing removes raw key from error strings
        $scrubbed = AiConfigStore::scrubSecrets("HTTP failed for {$rawKey}?key=othersecret");
        $this->assertStringNotContainsString($rawKey, $scrubbed);
        $this->assertStringNotContainsString('othersecret', $scrubbed);
    }

    public function test_storefront_chat_returns_404_on_unknown_slug_and_support_ai_blocks_phone_enumeration(): void
    {
        AiConfigStore::update([
            'ai_enabled' => true,
            'guest_chat_enabled' => true,
            'storefront_ai_enabled' => true,
            'support_ai_enabled' => true,
            'active_provider' => 'local_rag',
        ]);

        // 1. Unknown slug must return 404 (no cross-tenant default store fallback!)
        $this->postJson('/api/v1/public/stores/nonexistent-store-slug/ai', [
            'message' => 'What products do you have?',
        ])->assertNotFound();

        // 2. Seed an order for alpha-flagship
        DB::table('orders')->insert([
            'id' => (string) Str::uuid(),
            'tenant_id' => $this->tenantId,
            'store_id' => $this->storeId,
            'number' => 'ORD-2026-9991',
            'channel' => 'online',
            'fulfillment' => 'delivery',
            'status' => 'packing',
            'payment_method' => 'upi',
            'payment_status' => 'paid',
            'delivery_status' => 'assigned',
            'subtotal_paise' => 145000,
            'total_paise' => 145000,
            'customer_name' => 'Priya Sharma',
            'customer_phone' => '9876543210',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // 2a. Phone-only enumeration attempt MUST NOT return order details
        $phoneOnly = $this->postJson('/api/v1/public/stores/alpha-flagship/support/ai', [
            'message' => 'Where is my order?',
            'phone' => '543210',
        ])->assertOk();
        $this->assertNull($phoneOnly->json('data.order'));

        // 2b. Order number with wrong phone MUST NOT return order details
        $wrongPhone = $this->postJson('/api/v1/public/stores/alpha-flagship/support/ai', [
            'message' => 'Where is my order?',
            'order_number' => 'ORD-2026-9991',
            'phone' => '9999990000',
        ])->assertOk();
        $this->assertNull($wrongPhone->json('data.order'));

        // 2c. Order number + last-4 phone digits alone MUST be rejected (CRIT-06 / B-CRIT-08)
        $last4Only = $this->postJson('/api/v1/public/stores/alpha-flagship/support/ai', [
            'message' => 'Where is my order?',
            'order_number' => 'ORD-2026-9991',
            'phone' => '3210',
        ])->assertOk();
        $this->assertNull($last4Only->json('data.order'));

        // 2d. Order number + matching full 10-digit phone MUST succeed & omit customer_phone/email
        $verified = $this->postJson('/api/v1/public/stores/alpha-flagship/support/ai', [
            'message' => 'Where is my order?',
            'order_number' => 'ORD-2026-9991',
            'phone' => '9876543210',
        ])->assertOk();
        $verified->assertJsonPath('data.order.number', 'ORD-2026-9991');
        $verified->assertJsonPath('data.order.status', 'packing');
        $this->assertArrayNotHasKey('customer_phone', $verified->json('data.order'));
        $this->assertArrayNotHasKey('customer_email', $verified->json('data.order'));
    }

    public function test_ai_usage_meter_tracks_real_credits_and_platform_usage_endpoint(): void
    {
        AiConfigStore::update([
            'ai_enabled' => true,
            'credits_per_store' => 100,
        ]);

        $this->assertSame(100, AiUsageMeter::creditsRemaining($this->tenantId));

        AiUsageMeter::record([
            'tenant_id' => $this->tenantId,
            'feature' => 'tenant_chat',
            'provider' => 'gemini',
            'model' => 'gemini-2.0-flash',
            'input_tokens' => 400,
            'output_tokens' => 200,
            'credits_charged' => 15,
            'latency_ms' => 320,
            'status' => 'ok',
        ]);

        $this->assertSame(85, AiUsageMeter::creditsRemaining($this->tenantId));
        $this->assertSame(600, AiUsageMeter::tokensUsedThisMonth($this->tenantId));

        $usage = $this->actingAs($this->platformAdmin)
            ->getJson('/api/v1/platform/ai/usage?days=30')
            ->assertOk();

        $usage->assertJsonPath('data.total_requests', 1);
        $usage->assertJsonPath('data.total_tokens', 600);
        $usage->assertJsonPath('data.total_credits', 15);
    }
}
