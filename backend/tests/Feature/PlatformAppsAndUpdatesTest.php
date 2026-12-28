<?php

declare(strict_types=1);

namespace Tests\Feature;

use App\Modules\Identity\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Tests\TestCase;

class PlatformAppsAndUpdatesTest extends TestCase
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

    private function createSuperAdmin(string $email = 'apps-superadmin@selfx.test'): User
    {
        $adminRoleId = DB::table('platform_roles')->where('slug', 'platform-admin')->value('id');

        return User::query()->create([
            'id' => (string) Str::uuid7(),
            'kind' => 'platform',
            'name' => 'Apps Super Admin',
            'email' => $email,
            'password' => Hash::make('SecretPass123!'),
            'must_change_password' => false,
            'status' => 'active',
            'platform_role_id' => $adminRoleId,
        ]);
    }

    private function trackAssetUrlForCleanup(string $url): string
    {
        $prefix = '/api/v1/public/asset/storage/';
        $this->assertStringStartsWith($prefix, $url);
        $relativePath = substr($url, strlen($prefix));
        $this->createdPublicPaths[] = $relativePath;

        return $relativePath;
    }

    public function test_super_admin_can_list_restore_defaults_and_upload_live_downloadable_installers(): void
    {
        $admin = $this->createSuperAdmin();

        // 1. Listing auto-seeds default suite
        $listRes = $this->actingAs($admin)
            ->getJson('/api/v1/platform/apps')
            ->assertOk();

        $apps = $listRes->json('data.apps');
        $this->assertCount(8, $apps);
        $this->assertSame(8, $listRes->json('data.summary.total_apps'));
        $defaultKeys = collect($apps)->pluck('key')->all();
        $this->assertContains('selfx-customer', $defaultKeys);
        $this->assertContains('selfx-driver', $defaultKeys);
        $this->assertContains('selfx-print-agent', $defaultKeys);

        // 2. Creating a custom app with sha256 persists download_links cleanly
        $customSha = hash('sha256', 'custom-companion-binary');
        $createRes = $this->actingAs($admin)
            ->postJson('/api/v1/platform/apps', [
                'name' => 'SelfX Print Bridge',
                'key' => 'selfx-print-bridge',
                'platforms' => ['windows'],
                'download_links' => [
                    [
                        'platform' => 'windows',
                        'url' => '/storage/media/app-downloads/selfx-print-bridge/windows/bridge.exe',
                        'size' => '12.4 MB',
                        'filename' => 'bridge.exe',
                        'sha256' => $customSha,
                    ],
                ],
            ])
            ->assertCreated();
        $this->assertSame('selfx-print-bridge', $createRes->json('data.key'));

        $afterCreate = $this->actingAs($admin)->getJson('/api/v1/platform/apps')->assertOk();
        $customRow = collect($afterCreate->json('data.apps'))->firstWhere('key', 'selfx-print-bridge');
        $this->assertNotNull($customRow);
        $this->assertSame(
            '/api/v1/public/asset/storage/media/app-downloads/selfx-print-bridge/windows/bridge.exe',
            $customRow['download_links'][0]['url'] ?? null
        );
        $this->assertSame($customSha, $customRow['download_links'][0]['sha256'] ?? null);

        // 3. Restore defaults resets cleanly to the 8 verified default apps
        $this->actingAs($admin)
            ->postJson('/api/v1/platform/apps/restore-defaults')
            ->assertOk()
            ->assertJsonPath('data.restored', true);

        $restoredApps = $this->actingAs($admin)
            ->getJson('/api/v1/platform/apps')
            ->assertOk()
            ->json('data.apps');
        $this->assertCount(8, $restoredApps);

        $androidApp = collect($restoredApps)->firstWhere('key', 'selfx-android-pos');
        $desktopApp = collect($restoredApps)->firstWhere('key', 'selfx-desktop-pos');
        $this->assertNotNull($androidApp);
        $this->assertNotNull($desktopApp);

        // 4. Upload real fake .apk binary -> returns sha256 + live downloadable public asset URL
        $apkBytes = "PK\x03\x04SELFX-ANDROID-POS-APK-PAYLOAD-2.4.0-".str_repeat('A', 2048);
        $expectedApkSha = hash('sha256', $apkBytes);
        $apkFile = UploadedFile::fake()->createWithContent('selfx-android-pos-2.4.0.apk', $apkBytes);

        $apkUploadRes = $this->actingAs($admin)
            ->post("/api/v1/platform/apps/{$androidApp['id']}/upload", [
                'file' => $apkFile,
                'platform' => 'android',
            ], ['Accept' => 'application/json'])
            ->assertOk();

        $apkUrl = (string) $apkUploadRes->json('data.url');
        $apkRelPath = $this->trackAssetUrlForCleanup($apkUrl);

        $this->assertStringStartsWith(
            '/api/v1/public/asset/storage/media/app-downloads/selfx-android-pos/android/',
            $apkUrl
        );
        $this->assertSame($expectedApkSha, $apkUploadRes->json('data.sha256'));
        $this->assertSame('android', $apkUploadRes->json('data.platform'));
        $this->assertNotEmpty($apkUploadRes->json('data.size'));
        $this->assertStringEndsWith('.apk', (string) $apkUploadRes->json('data.filename'));
        $this->assertSame($apkUrl, $apkUploadRes->json('data.download_links.0.url'));
        $this->assertSame($expectedApkSha, $apkUploadRes->json('data.download_links.0.sha256'));
        $this->assertTrue(Storage::disk('public')->exists($apkRelPath));

        $apkDownloadRes = $this->get($apkUrl)->assertOk();
        $this->assertStringContainsString('attachment;', (string) $apkDownloadRes->headers->get('Content-Disposition'));
        $this->assertSame($apkBytes, file_get_contents($apkDownloadRes->baseResponse->getFile()->getPathname()));

        // 5. Upload real fake .exe binary -> returns sha256 + live downloadable public asset URL
        $exeBytes = "MZ\x90\x00SELFX-DESKTOP-POS-WINDOWS-SETUP-3.2.0-".str_repeat('B', 2048);
        $expectedExeSha = hash('sha256', $exeBytes);
        $exeFile = UploadedFile::fake()->createWithContent('SelfX-Desktop-POS-3.2.0.exe', $exeBytes);

        $exeUploadRes = $this->actingAs($admin)
            ->post("/api/v1/platform/apps/{$desktopApp['id']}/upload", [
                'file' => $exeFile,
                'platform' => 'windows',
            ], ['Accept' => 'application/json'])
            ->assertOk();

        $exeUrl = (string) $exeUploadRes->json('data.url');
        $exeRelPath = $this->trackAssetUrlForCleanup($exeUrl);

        $this->assertStringStartsWith(
            '/api/v1/public/asset/storage/media/app-downloads/selfx-desktop-pos/windows/',
            $exeUrl
        );
        $this->assertSame($expectedExeSha, $exeUploadRes->json('data.sha256'));
        $this->assertSame('windows', $exeUploadRes->json('data.platform'));
        $this->assertTrue(Storage::disk('public')->exists($exeRelPath));

        $exeDownloadRes = $this->get($exeUrl)->assertOk();
        $this->assertSame($exeBytes, file_get_contents($exeDownloadRes->baseResponse->getFile()->getPathname()));

        // 6. Reject disallowed file extensions (422) and overly long sha256 (422)
        $badFile = UploadedFile::fake()->createWithContent('evil.php', '<?php echo 1;');
        $this->actingAs($admin)
            ->post("/api/v1/platform/apps/{$desktopApp['id']}/upload", [
                'file' => $badFile,
                'platform' => 'windows',
            ], ['Accept' => 'application/json'])
            ->assertStatus(422);

        $this->actingAs($admin)
            ->putJson("/api/v1/platform/apps/{$desktopApp['id']}", [
                'download_links' => [
                    [
                        'platform' => 'windows',
                        'url' => $exeUrl,
                        'sha256' => str_repeat('a', 129),
                    ],
                ],
            ])
            ->assertStatus(422);

        // 7. Key-based lookup (non-UUID slug) works cleanly on both SQLite and PostgreSQL
        $this->actingAs($admin)
            ->postJson('/api/v1/platform/apps/selfx-desktop-pos/toggle')
            ->assertOk()
            ->assertJsonPath('data.is_active', false);

        $this->actingAs($admin)
            ->postJson('/api/v1/platform/apps/selfx-desktop-pos/toggle')
            ->assertOk()
            ->assertJsonPath('data.is_active', true);
    }

    public function test_public_check_update_compares_semver_and_exposes_sha256_and_working_download_url(): void
    {
        $admin = $this->createSuperAdmin('apps-semver@selfx.test');

        $apps = $this->actingAs($admin)
            ->getJson('/api/v1/platform/apps')
            ->assertOk()
            ->json('data.apps');

        $desktopApp = collect($apps)->firstWhere('key', 'selfx-desktop-pos');
        $androidApp = collect($apps)->firstWhere('key', 'selfx-android-pos');
        $kioskApp = collect($apps)->firstWhere('key', 'selfx-kiosk');

        // Upload real installers for desktop (windows) and android POS (android)
        $desktopBytes = "MZ\x90\x00DESKTOP-POS-WIN-INSTALLER-3.2.0";
        $desktopSha = hash('sha256', $desktopBytes);
        $desktopUpload = $this->actingAs($admin)
            ->post("/api/v1/platform/apps/{$desktopApp['id']}/upload", [
                'file' => UploadedFile::fake()->createWithContent('selfx-desktop-3.2.0.exe', $desktopBytes),
                'platform' => 'windows',
            ], ['Accept' => 'application/json'])
            ->assertOk();
        $desktopUrl = (string) $desktopUpload->json('data.url');
        $desktopAbsUrl = (string) $desktopUpload->json('data.download_url');
        $this->trackAssetUrlForCleanup($desktopUrl);

        $this->actingAs($admin)
            ->putJson("/api/v1/platform/apps/{$desktopApp['id']}", [
                'download_links' => [
                    [
                        'platform' => 'windows',
                        'url' => $desktopUrl,
                        'filename' => $desktopUpload->json('data.filename'),
                        'size' => $desktopUpload->json('data.size'),
                        'sha256' => $desktopSha,
                    ],
                ],
                'in_app_updates' => [
                    [
                        'platform' => 'windows',
                        'version' => '3.2.0',
                        'min_version' => '3.0.0',
                        'force' => false,
                        'notes' => 'Offline SQLite WAL concurrency fix.',
                    ],
                ],
            ])
            ->assertOk();

        $androidBytes = "PK\x03\x04ANDROID-POS-APK-2.5.0";
        $androidSha = hash('sha256', $androidBytes);
        $androidUpload = $this->actingAs($admin)
            ->post("/api/v1/platform/apps/{$androidApp['id']}/upload", [
                'file' => UploadedFile::fake()->createWithContent('selfx-android-2.5.0.apk', $androidBytes),
                'platform' => 'android',
            ], ['Accept' => 'application/json'])
            ->assertOk();
        $androidUrl = (string) $androidUpload->json('data.url');
        $androidAbsUrl = (string) $androidUpload->json('data.download_url');
        $this->trackAssetUrlForCleanup($androidUrl);

        $this->actingAs($admin)
            ->putJson("/api/v1/platform/apps/{$androidApp['id']}", [
                'download_links' => [
                    [
                        'platform' => 'android',
                        'url' => $androidUrl,
                        'filename' => $androidUpload->json('data.filename'),
                        'size' => $androidUpload->json('data.size'),
                        'sha256' => $androidSha,
                    ],
                ],
                'in_app_updates' => [
                    [
                        'platform' => 'android',
                        'version' => '2.5.0',
                        'min_version' => '2.2.0',
                        'force' => false,
                        'notes' => 'Thermal print speed upgrade.',
                    ],
                ],
            ])
            ->assertOk();

        // Seed selfx-kiosk with a legacy /storage/media/... URL on android AND a new URL on windows
        $kioskAndroidRel = 'media/app-downloads/selfx-kiosk/android/legacy-kiosk-4.1.0.apk';
        $kioskAndroidBytes = 'KIOSK-ANDROID-LEGACY-4.1.0';
        $kioskAndroidSha = hash('sha256', $kioskAndroidBytes);
        Storage::disk('public')->put($kioskAndroidRel, $kioskAndroidBytes);
        $this->createdPublicPaths[] = $kioskAndroidRel;

        $kioskWinRel = 'media/app-downloads/selfx-kiosk/windows/kiosk-4.1.0.exe';
        $kioskWinBytes = 'KIOSK-WINDOWS-4.1.0';
        $kioskWinSha = hash('sha256', $kioskWinBytes);
        Storage::disk('public')->put($kioskWinRel, $kioskWinBytes);
        $this->createdPublicPaths[] = $kioskWinRel;

        // Write legacy /storage/media/... directly to DB to verify checkUpdate normalizes pre-existing records
        DB::table('platform_apps')->where('id', $kioskApp['id'])->update([
            'download_links' => json_encode([
                [
                    'platform' => 'android',
                    'url' => '/storage/'.$kioskAndroidRel,
                    'sha256' => $kioskAndroidSha,
                ],
                [
                    'platform' => 'windows',
                    'url' => '/api/v1/public/asset/storage/'.$kioskWinRel,
                    'sha256' => $kioskWinSha,
                ],
            ]),
            'in_app_updates' => json_encode([
                [
                    'platform' => 'android',
                    'version' => '4.1.0',
                    'min_version' => '4.0.0',
                    'force' => false,
                    'notes' => 'Kiosk UPI QR v4.1',
                ],
                [
                    'platform' => 'windows',
                    'version' => '4.1.0',
                    'min_version' => '3.9.0',
                    'force' => true,
                    'notes' => 'Kiosk Windows touch lock fix',
                ],
            ]),
            'updated_at' => now(),
        ]);

        // --- selfx-desktop-pos (windows) ---
        // Optional update: 3.1.0 -> 3.2.0 (above min 3.0.0)
        $desktopOptional = $this->getJson('/api/v1/public/apps/check-update?app=selfx-desktop-pos&platform=windows&version=3.1.0')
            ->assertOk()
            ->assertJsonPath('data.update_available', true)
            ->assertJsonPath('data.force_update', false)
            ->assertJsonPath('data.latest_version', '3.2.0')
            ->assertJsonPath('data.min_version', '3.0.0')
            ->assertJsonPath('data.sha256', $desktopSha)
            ->assertJsonPath('data.download_url', $desktopAbsUrl);

        $this->get((string) $desktopOptional->json('data.download_url'))->assertOk();

        // Forced update: 2.9.9 < min_version 3.0.0
        $this->getJson('/api/v1/public/apps/check-update?app=selfx-desktop-pos&platform=windows&version=2.9.9')
            ->assertOk()
            ->assertJsonPath('data.update_available', true)
            ->assertJsonPath('data.force_update', true)
            ->assertJsonPath('data.sha256', $desktopSha);

        // Already on latest: 3.2.0
        $this->getJson('/api/v1/public/apps/check-update?app=selfx-desktop-pos&platform=windows&version=3.2.0')
            ->assertOk()
            ->assertJsonPath('data.update_available', false)
            ->assertJsonPath('data.force_update', false);

        // --- selfx-android-pos (android) ---
        $androidOptional = $this->getJson('/api/v1/public/apps/check-update?app=selfx-android-pos&platform=android&version=2.3.0')
            ->assertOk()
            ->assertJsonPath('data.update_available', true)
            ->assertJsonPath('data.force_update', false)
            ->assertJsonPath('data.latest_version', '2.5.0')
            ->assertJsonPath('data.sha256', $androidSha)
            ->assertJsonPath('data.download_url', $androidAbsUrl);

        $this->get((string) $androidOptional->json('data.download_url'))->assertOk();

        // Forced update: 2.1.5 < min_version 2.2.0
        $this->getJson('/api/v1/public/apps/check-update?app=selfx-android-pos&platform=android&version=2.1.5')
            ->assertOk()
            ->assertJsonPath('data.update_available', true)
            ->assertJsonPath('data.force_update', true);

        // Latest: 2.5.0
        $this->getJson('/api/v1/public/apps/check-update?app=selfx-android-pos&platform=android&version=2.5.0')
            ->assertOk()
            ->assertJsonPath('data.update_available', false)
            ->assertJsonPath('data.force_update', false);

        // --- selfx-kiosk (android — legacy /storage/media/... normalized to absolute URL) ---
        $kioskAndroidForced = $this->getJson('/api/v1/public/apps/check-update?app=selfx-kiosk&platform=android&version=3.8.0')
            ->assertOk()
            ->assertJsonPath('data.update_available', true)
            ->assertJsonPath('data.force_update', true)
            ->assertJsonPath('data.latest_version', '4.1.0')
            ->assertJsonPath('data.min_version', '4.0.0')
            ->assertJsonPath('data.sha256', $kioskAndroidSha);
        $this->assertStringEndsWith(
            '/api/v1/public/asset/storage/'.$kioskAndroidRel,
            (string) $kioskAndroidForced->json('data.download_url')
        );
        $this->assertMatchesRegularExpression('/^https?:\/\//', (string) $kioskAndroidForced->json('data.download_url'));

        $kioskDownloadRes = $this->get((string) $kioskAndroidForced->json('data.download_url'))->assertOk();
        $this->assertSame($kioskAndroidBytes, file_get_contents($kioskDownloadRes->baseResponse->getFile()->getPathname()));

        // Latest android kiosk: 4.1.0
        $this->getJson('/api/v1/public/apps/check-update?app=selfx-kiosk&platform=android&version=4.1.0')
            ->assertOk()
            ->assertJsonPath('data.update_available', false)
            ->assertJsonPath('data.force_update', false);

        // --- selfx-kiosk (windows — explicit force: true flag) ---
        $kioskWinForced = $this->getJson('/api/v1/public/apps/check-update?app=selfx-kiosk&platform=windows&version=4.0.0')
            ->assertOk()
            ->assertJsonPath('data.update_available', true)
            ->assertJsonPath('data.force_update', true)
            ->assertJsonPath('data.sha256', $kioskWinSha);
        $this->assertStringEndsWith(
            '/api/v1/public/asset/storage/'.$kioskWinRel,
            (string) $kioskWinForced->json('data.download_url')
        );
        $this->assertMatchesRegularExpression('/^https?:\/\//', (string) $kioskWinForced->json('data.download_url'));

        $this->get((string) $kioskWinForced->json('data.download_url'))->assertOk();

        // Already on latest windows kiosk (4.1.0) should NOT force update even though force=true on release
        $this->getJson('/api/v1/public/apps/check-update?app=selfx-kiosk&platform=windows&version=4.1.0')
            ->assertOk()
            ->assertJsonPath('data.update_available', false)
            ->assertJsonPath('data.force_update', false);
    }

    public function test_platform_apps_auth_guards_block_unauthenticated_and_non_platform_staff_while_public_routes_stay_open(): void
    {
        $admin = $this->createSuperAdmin('apps-rbac-admin@selfx.test');
        $apps = $this->actingAs($admin)
            ->getJson('/api/v1/platform/apps')
            ->assertOk()
            ->json('data.apps');
        $targetAppId = (string) $apps[0]['id'];

        $fakeApk = UploadedFile::fake()->createWithContent('unauthorized.apk', 'UNAUTHORIZED-PAYLOAD');

        // 1. Unauthenticated guest receives 401 on all platform/apps endpoints
        $this->app['auth']->forgetGuards();
        $this->getJson('/api/v1/platform/apps')->assertStatus(401);
        $this->postJson('/api/v1/platform/apps', ['name' => 'Guest App'])->assertStatus(401);
        $this->putJson("/api/v1/platform/apps/{$targetAppId}", ['name' => 'Hacked'])->assertStatus(401);
        $this->post("/api/v1/platform/apps/{$targetAppId}/upload", [
            'file' => $fakeApk,
            'platform' => 'android',
        ], ['Accept' => 'application/json'])->assertStatus(401);
        $this->postJson("/api/v1/platform/apps/{$targetAppId}/toggle")->assertStatus(401);
        $this->deleteJson("/api/v1/platform/apps/{$targetAppId}")->assertStatus(401);
        $this->postJson('/api/v1/platform/apps/restore-defaults')->assertStatus(401);

        // 2. Non-platform store staff user receives 403 on all platform/apps routes
        $staffUser = User::query()->create([
            'id' => (string) Str::uuid7(),
            'kind' => 'staff',
            'name' => 'Store Cashier',
            'email' => 'cashier-apps-test@selfx.test',
            'password' => Hash::make('CashierPass123!'),
            'must_change_password' => false,
            'status' => 'active',
        ]);

        $this->actingAs($staffUser)->getJson('/api/v1/platform/apps')->assertStatus(403);
        $this->actingAs($staffUser)->postJson('/api/v1/platform/apps', ['name' => 'Staff App'])->assertStatus(403);
        $this->actingAs($staffUser)->putJson("/api/v1/platform/apps/{$targetAppId}", ['name' => 'Staff Edit'])->assertStatus(403);
        $this->actingAs($staffUser)->post("/api/v1/platform/apps/{$targetAppId}/upload", [
            'file' => UploadedFile::fake()->createWithContent('staff.apk', 'STAFF-PAYLOAD'),
            'platform' => 'android',
        ], ['Accept' => 'application/json'])->assertStatus(403);
        $this->actingAs($staffUser)->postJson("/api/v1/platform/apps/{$targetAppId}/toggle")->assertStatus(403);
        $this->actingAs($staffUser)->deleteJson("/api/v1/platform/apps/{$targetAppId}")->assertStatus(403);
        $this->actingAs($staffUser)->postJson('/api/v1/platform/apps/restore-defaults')->assertStatus(403);

        // 3. Public endpoints stay accessible without authentication
        $this->app['auth']->forgetGuards();
        $this->getJson('/api/v1/public/apps')
            ->assertOk()
            ->assertJsonCount(8, 'data.apps');

        $this->getJson('/api/v1/public/apps/check-update?app=selfx-desktop-pos&platform=windows&version=1.0.0')
            ->assertOk()
            ->assertJsonPath('data.update_available', false);
    }

    public function test_sqlite_connection_uses_immediate_transaction_mode(): void
    {
        $this->assertSame('IMMEDIATE', config('database.connections.sqlite.transaction_mode'));
        $this->assertSame('WAL', config('database.connections.sqlite.journal_mode'));
        $this->assertGreaterThanOrEqual(15000, (int) config('database.connections.sqlite.busy_timeout'));
    }
}
