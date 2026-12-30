<?php

declare(strict_types=1);

namespace Tests\Feature;

use App\Modules\Identity\Models\User;
use App\Modules\Identity\Support\Totp;
use App\Modules\Tenancy\Models\Store;
use App\Support\PlatformConfig;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Tests\TestCase;

class RememberMeSessionAndAppDownloadsTest extends TestCase
{
    use RefreshDatabase;

    /** @var list<string> */
    private array $createdPublicPaths = [];

    protected function tearDown(): void
    {
        foreach ($this->createdPublicPaths as $relativePath) {
            if (Storage::disk('public')->exists($relativePath)) {
                Storage::disk('public')->delete($relativePath);
            }
        }
        $this->createdPublicPaths = [];

        parent::tearDown();
    }

    /**
     * @return array{admin: User, owner: User, tenantId: string, storeId: string}
     */
    private function seedTenantAndUsers(): array
    {
        $this->seed();

        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk();

        $tenantRes = $this->postJson('/api/v1/platform/tenants', [
            'owner_name' => 'Remember Owner',
            'email' => 'owner@remembermart.store',
            'password' => 'OwnerPass123!',
            'business_name' => 'Remember Mart',
            'slug' => 'remembermart',
            'kind' => 'single_store',
            'plan_code' => 'enterprise',
        ])->assertCreated();

        $tenantId = (string) $tenantRes->json('data.id');
        $store = Store::query()->where('tenant_id', $tenantId)->firstOrFail();

        $owner = User::query()->where('email', 'owner@remembermart.store')->firstOrFail();
        $owner->update(['must_change_password' => false]);
        $admin = User::query()->where('email', 'admin@selfx.test')->firstOrFail();

        $this->postJson('/api/v1/auth/platform/logout')->assertOk();

        return [
            'admin' => $admin,
            'owner' => $owner,
            'tenantId' => $tenantId,
            'storeId' => (string) $store->id,
        ];
    }

    public function test_remember_me_false_expires_at_session_timeout_while_remember_me_true_persists_and_revokes_on_logout(): void
    {
        $ctx = $this->seedTenantAndUsers();

        // Enforce a 30-minute platform session timeout
        $cfg = PlatformConfig::all();
        $cfg['security']['session_timeout_minutes'] = 30;
        PlatformConfig::put($cfg);

        // 1. Standard sign-in WITHOUT remember_me -> expires after 30 minutes
        $standardLogin = $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'owner@remembermart.store',
            'password' => 'OwnerPass123!',
            'slug' => 'remembermart',
            'remember_me' => false,
        ])->assertOk();

        $this->assertFalse((bool) $standardLogin->json('data.remembered'));
        $this->assertNull($ctx['owner']->fresh()->remember_token);
        $recallerName = Auth::guard('web')->getRecallerName();
        $this->assertNull($standardLogin->getCookie($recallerName));

        $this->travel(45)->minutes();
        $this->getJson('/api/v1/auth/staff/me')
            ->assertStatus(401)
            ->assertJsonPath('error.code', 'auth.expired');
        $this->travelBack();

        // 2. Persistent sign-in WITH remember_me: true -> sets remember_token + remember_web_* cookie & survives past timeout
        $rememberLogin = $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'owner@remembermart.store',
            'password' => 'OwnerPass123!',
            'slug' => 'remembermart',
            'remember_me' => true,
        ])->assertOk();

        $this->assertTrue((bool) $rememberLogin->json('data.remembered'));
        $rememberToken = $ctx['owner']->fresh()->remember_token;
        $this->assertNotEmpty($rememberToken);

        $recallerCookie = $rememberLogin->getCookie($recallerName, false);
        $this->assertNotNull($recallerCookie);
        $encryptedRecallerValue = (string) $recallerCookie->getValue();
        $this->assertNotSame('', $encryptedRecallerValue);

        // Advance well past 30-minute timeout (12 hours later) -> STILL authenticated!
        $this->travel(12)->hours();
        $meAfterTimeout = $this->getJson('/api/v1/auth/staff/me')->assertOk();
        $this->assertTrue((bool) $meAfterTimeout->json('data.remembered'));
        $this->assertSame($ctx['storeId'], (string) $meAfterTimeout->json('data.active_store_id'));
        $this->travelBack();

        // 3. Simulate browser restart after laravel-session expired: drop session & guard cache, send ONLY exact wire remember_web_* cookie
        $this->flushSession();
        Auth::forgetGuards();

        $restoredMe = $this->withCredentials()
            ->withUnencryptedCookie($recallerName, $encryptedRecallerValue)
            ->getJson('/api/v1/auth/staff/me')
            ->assertOk();

        $this->assertTrue((bool) $restoredMe->json('data.remembered'));
        $this->assertSame($ctx['tenantId'], (string) $restoredMe->json('data.store_id'));
        $this->assertSame($ctx['storeId'], (string) $restoredMe->json('data.active_store_id'));

        // Subsequent protected store-scoped API call works seamlessly with hydrated tenant & store context
        $this->getJson("/api/v1/stores/{$ctx['storeId']}/items")->assertOk();

        // 4. Explicit Sign Out clears remember_token and blocks replaying old remember_web_* cookie
        $this->postJson('/api/v1/auth/staff/logout')->assertOk();
        $this->assertNull($ctx['owner']->fresh()->remember_token);

        $this->flushSession();
        Auth::forgetGuards();

        $this->withCredentials()
            ->withUnencryptedCookie($recallerName, $encryptedRecallerValue)
            ->getJson('/api/v1/auth/staff/me')
            ->assertStatus(401);
    }

    public function test_remember_me_persists_across_two_factor_challenge_and_platform_admin_login_and_blocks_disabled_users(): void
    {
        $ctx = $this->seedTenantAndUsers();

        $cfg = PlatformConfig::all();
        $cfg['security']['session_timeout_minutes'] = 15;
        PlatformConfig::put($cfg);

        // 1. Platform Super Admin with remember_me: true survives past timeout
        $platformLogin = $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
            'remember_me' => true,
        ])->assertOk();

        $this->assertTrue((bool) $platformLogin->json('data.remembered'));
        $this->assertNotEmpty($ctx['admin']->fresh()->remember_token);

        $this->travel(4)->hours();
        $this->getJson('/api/v1/auth/platform/me')
            ->assertOk()
            ->assertJsonPath('data.remembered', true);
        $this->travelBack();

        $this->postJson('/api/v1/auth/platform/logout')->assertOk();
        $this->assertNull($ctx['admin']->fresh()->remember_token);

        // 2. Staff user with 2FA enabled + remember_me: true -> preserved across 2FA challenge
        $secret = Totp::generateSecret();
        $ctx['owner']->update([
            'two_factor_secret' => Crypt::encryptString($secret),
            'two_factor_confirmed_at' => now(),
        ]);

        $step1 = $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'owner@remembermart.store',
            'password' => 'OwnerPass123!',
            'slug' => 'remembermart',
            'remember_me' => true,
        ])->assertOk();
        $this->assertTrue((bool) $step1->json('data.two_factor'));

        $totpCode = Totp::current($secret);
        $step2 = $this->postJson('/api/v1/auth/staff/two-factor/challenge', [
            'code' => $totpCode,
        ])->assertOk();

        $this->assertTrue((bool) $step2->json('data.remembered'));
        $this->assertNotEmpty($ctx['owner']->fresh()->remember_token);

        // 3. Suspending a remembered user immediately invalidates their session & clears remember_token on next HTTP request
        $ctx['owner']->update(['status' => 'suspended']);
        Auth::forgetGuards();
        $this->getJson('/api/v1/auth/staff/me')
            ->assertStatus(401)
            ->assertJsonPath('error.code', 'auth.disabled');
        $this->assertNull($ctx['owner']->fresh()->remember_token);
    }

    public function test_public_apps_exposes_all_enabled_apps_with_no_stale_cache_and_upload_enables_platform(): void
    {
        $ctx = $this->seedTenantAndUsers();

        // Seed defaults through admin listing
        $list = $this->actingAs($ctx['admin'])
            ->getJson('/api/v1/platform/apps')
            ->assertOk();

        $apps = $list->json('data.apps');
        $this->assertCount(8, $apps);

        $desktopApp = collect($apps)->firstWhere('key', 'selfx-desktop-pos');
        $androidApp = collect($apps)->firstWhere('key', 'selfx-android-pos');
        $this->assertNotNull($desktopApp);
        $this->assertNotNull($androidApp);

        // Public apps endpoint must return ALL 8 active apps immediately with must-revalidate (no 2-minute stale cache)
        $pub1 = $this->getJson('/api/v1/public/apps')->assertOk();
        $cacheControl = strtolower((string) $pub1->headers->get('Cache-Control'));
        $this->assertStringContainsString('no-cache', $cacheControl);
        $this->assertStringContainsString('must-revalidate', $cacheControl);
        $this->assertStringNotContainsString('max-age=120', $cacheControl);
        $this->assertCount(8, $pub1->json('data.apps'));

        $etag1 = (string) $pub1->headers->get('ETag');
        $this->assertNotSame('', $etag1);
        $this->withHeaders(['If-None-Match' => $etag1])
            ->getJson('/api/v1/public/apps')
            ->assertStatus(304);

        // Upload an Android APK onto SelfX Desktop POS Terminal (which originally only had windows & macos)
        // AND pre-seed a disabled android download_link to confirm upload re-enables it cleanly
        $this->actingAs($ctx['admin'])
            ->putJson("/api/v1/platform/apps/{$desktopApp['id']}", [
                'platforms' => ['windows', 'macos'],
                'download_links' => [
                    [
                        'platform' => 'android',
                        'url' => '/api/v1/public/asset/storage/app-downloads/selfx-desktop-pos/android/old.apk',
                        'enabled' => false,
                    ],
                ],
            ])
            ->assertOk();

        $apkBytes = "PK\x03\x04SELFX-POS-TEST-".str_repeat('X', 1024);
        $init = $this->actingAs($ctx['admin'])
            ->postJson("/api/v1/platform/apps/{$desktopApp['id']}/upload/init", [
                'platform' => 'android',
                'filename' => 'SelfX-POS-v4.0.0.apk',
                'total_size' => strlen($apkBytes),
                'total_chunks' => 1,
            ])
            ->assertCreated();
        $uploadId = (string) $init->json('data.upload_id');

        $this->actingAs($ctx['admin'])
            ->post("/api/v1/platform/apps/{$desktopApp['id']}/upload/chunk", [
                'upload_id' => $uploadId,
                'chunk_index' => 0,
                'chunk' => UploadedFile::fake()->createWithContent('chunk0.bin', $apkBytes),
            ], ['Accept' => 'application/json'])
            ->assertOk();

        $complete = $this->actingAs($ctx['admin'])
            ->postJson("/api/v1/platform/apps/{$desktopApp['id']}/upload/complete", [
                'upload_id' => $uploadId,
                'version' => '4.0.0',
            ])
            ->assertOk();

        $uploadedUrl = (string) $complete->json('data.url');
        $prefix = '/api/v1/public/asset/storage/';
        if (str_starts_with($uploadedUrl, $prefix)) {
            $this->createdPublicPaths[] = substr($uploadedUrl, strlen($prefix));
        }

        // Public API immediately exposes android in platforms & enabled download_links with fresh ETag
        $pub2 = $this->getJson('/api/v1/public/apps')->assertOk();
        $this->assertNotSame($etag1, (string) $pub2->headers->get('ETag'));
        $updatedDesktop = collect($pub2->json('data.apps'))->firstWhere('key', 'selfx-desktop-pos');
        $this->assertNotNull($updatedDesktop);
        $this->assertContains('android', $updatedDesktop['platforms']);
        $androidLink = collect($updatedDesktop['download_links'])->firstWhere('platform', 'android');
        $this->assertNotNull($androidLink);
        $this->assertTrue((bool) ($androidLink['enabled'] ?? false));
        $this->assertSame($uploadedUrl, $androidLink['url']);

        // Additive backfill migration test: remove the 3 newer defaults (simulating a legacy live DB) and run migration up()
        DB::table('platform_apps')->whereIn('key', ['selfx-customer', 'selfx-driver', 'selfx-print-agent'])->delete();
        $this->assertSame(5, DB::table('platform_apps')->count());

        $migration = require database_path('migrations/2026_12_30_000001_seed_missing_default_platform_apps.php');
        $migration->up();

        $this->assertSame(8, DB::table('platform_apps')->count());
        $keysAfter = DB::table('platform_apps')->pluck('key')->all();
        $this->assertContains('selfx-customer', $keysAfter);
        $this->assertContains('selfx-driver', $keysAfter);
        $this->assertContains('selfx-print-agent', $keysAfter);
    }
}
