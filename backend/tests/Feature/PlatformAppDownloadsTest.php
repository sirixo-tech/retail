<?php

declare(strict_types=1);

namespace Tests\Feature;

use App\Modules\Identity\Models\User;
use App\Modules\Pos\Http\Controllers\KioskAppController;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Exceptions\PostTooLargeException;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Route;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Tests\TestCase;

class PlatformAppDownloadsTest extends TestCase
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

    private function createSuperAdmin(string $email = 'downloads-admin@selfx.test'): User
    {
        $adminRoleId = DB::table('platform_roles')->where('slug', 'platform-admin')->value('id');

        return User::query()->create([
            'id' => (string) Str::uuid7(),
            'kind' => 'platform',
            'name' => 'Downloads Super Admin',
            'email' => $email,
            'password' => Hash::make('SecretPass123!'),
            'must_change_password' => false,
            'status' => 'active',
            'platform_role_id' => $adminRoleId,
        ]);
    }

    private function trackAssetUrl(string $url): string
    {
        $prefix = '/api/v1/public/asset/storage/';
        $this->assertStringStartsWith($prefix, $url);
        $rel = substr($url, strlen($prefix));
        $this->createdPublicPaths[] = $rel;

        return $rel;
    }

    public function test_chunked_resumable_upload_streams_sha256_serves_apk_mime_and_cleans_orphans(): void
    {
        config(['app.url' => 'https://retail.sirixo.com']);
        $admin = $this->createSuperAdmin();

        $apps = $this->actingAs($admin)
            ->getJson('/api/v1/platform/apps')
            ->assertOk()
            ->json('data.apps');

        $androidApp = collect($apps)->firstWhere('key', 'selfx-android-pos');
        $this->assertNotNull($androidApp);

        // Preserve an existing store_url and rollout_pct across installer upload
        $this->actingAs($admin)
            ->putJson("/api/v1/platform/apps/{$androidApp['id']}", [
                'download_links' => [
                    [
                        'platform' => 'android',
                        'store_url' => 'https://play.google.com/store/apps/details?id=com.selfx.pos',
                    ],
                ],
                'in_app_updates' => [
                    [
                        'platform' => 'android',
                        'version' => '2.0.0',
                        'min_version' => '1.8.0',
                        'rollout_pct' => 50,
                        'force_update' => true,
                        'notes' => 'Old notes',
                    ],
                ],
            ])
            ->assertOk();

        // Build a valid APK payload split across 3 chunks
        $chunk0 = "PK\x03\x04".str_repeat('A', 4096);
        $chunk1 = str_repeat('B', 4096);
        $chunk2 = str_repeat('C', 2048);
        $fullPayload = $chunk0.$chunk1.$chunk2;
        $expectedSha = hash('sha256', $fullPayload);

        // 1. Init chunked upload
        $initRes = $this->actingAs($admin)
            ->postJson("/api/v1/platform/apps/{$androidApp['id']}/upload/init", [
                'platform' => 'android',
                'filename' => 'SelfX-POS-v3.1.0.apk',
                'total_size' => strlen($fullPayload),
                'total_chunks' => 3,
                'mime_type' => 'application/vnd.android.package-archive',
            ])
            ->assertCreated();

        $uploadId = (string) $initRes->json('data.upload_id');
        $this->assertTrue(Str::isUuid($uploadId));
        $this->assertSame(1572864, $initRes->json('data.chunk_size'));
        $this->assertSame(3, $initRes->json('data.total_chunks'));
        $this->assertSame(3600, $initRes->json('data.expires_in_seconds'));

        // 2. Upload all 3 chunks (out of order to verify resumable indexing)
        foreach ([2 => $chunk2, 0 => $chunk0, 1 => $chunk1] as $idx => $bytes) {
            $this->actingAs($admin)
                ->post("/api/v1/platform/apps/{$androidApp['id']}/upload/chunk", [
                    'upload_id' => $uploadId,
                    'chunk_index' => $idx,
                    'chunk' => UploadedFile::fake()->createWithContent("part_{$idx}.bin", $bytes),
                ], ['Accept' => 'application/json'])
                ->assertOk()
                ->assertJsonPath('data.upload_id', $uploadId)
                ->assertJsonPath('data.chunk_index', $idx)
                ->assertJsonPath('data.received_bytes', strlen($bytes));
        }

        // 3. Complete chunked upload
        $completeRes = $this->actingAs($admin)
            ->postJson("/api/v1/platform/apps/{$androidApp['id']}/upload/complete", [
                'upload_id' => $uploadId,
                'version' => '3.1.0',
                'release_notes' => 'Chunked release with faster barcode sync.',
            ])
            ->assertOk();

        $firstUrl = (string) $completeRes->json('data.url');
        $firstRelPath = $this->trackAssetUrl($firstUrl);

        $this->assertStringStartsWith('/api/v1/public/asset/storage/app-downloads/selfx-android-pos/android/', $firstUrl);
        $this->assertSame('https://retail.sirixo.com'.$firstUrl, $completeRes->json('data.download_url'));
        $this->assertSame(strlen($fullPayload), $completeRes->json('data.file_size_bytes'));
        $this->assertSame($expectedSha, $completeRes->json('data.sha256'));
        $this->assertSame('android', $completeRes->json('data.platform'));
        $this->assertStringEndsWith('.apk', (string) $completeRes->json('data.file_name'));
        $this->assertSame('selfx-android-pos', $completeRes->json('data.app.key'));

        // Temp session dir must be cleaned up automatically
        $this->assertDirectoryDoesNotExist(storage_path("app/tmp/app-uploads/{$uploadId}"));
        $this->assertTrue(Storage::disk('public')->exists($firstRelPath));

        // Existing store_url, min_version, rollout_pct, force_update must be preserved
        $this->assertSame(
            'https://play.google.com/store/apps/details?id=com.selfx.pos',
            $completeRes->json('data.app.download_links.0.store_url')
        );
        $this->assertSame('3.1.0', $completeRes->json('data.app.in_app_updates.0.version'));
        $this->assertSame('1.8.0', $completeRes->json('data.app.in_app_updates.0.min_version'));
        $this->assertSame(50, $completeRes->json('data.app.in_app_updates.0.rollout_pct'));
        $this->assertTrue((bool) $completeRes->json('data.app.in_app_updates.0.force_update'));
        $this->assertSame('Chunked release with faster barcode sync.', $completeRes->json('data.app.in_app_updates.0.notes'));

        // 4. Download via publicAsset: verify exact APK MIME, Content-Disposition attachment, sandbox CSP, and zero api_request_logs bloat
        $logsBefore = DB::table('api_request_logs')->count();
        $dlRes = $this->get($firstUrl)->assertOk();
        $this->assertSame('application/vnd.android.package-archive', $dlRes->headers->get('Content-Type'));
        $this->assertStringContainsString('attachment; filename="', (string) $dlRes->headers->get('Content-Disposition'));
        $this->assertSame("default-src 'none'; sandbox", $dlRes->headers->get('Content-Security-Policy'));
        $this->assertSame($fullPayload, file_get_contents($dlRes->baseResponse->getFile()->getPathname()));
        $this->assertSame($logsBefore, DB::table('api_request_logs')->count());

        // 5. Upload a replacement binary -> old file MUST be deleted as orphan cleanup
        $payloadV2 = "PK\x03\x04".str_repeat('Z', 3000);
        $initV2 = $this->actingAs($admin)
            ->postJson("/api/v1/platform/apps/{$androidApp['id']}/upload/init", [
                'platform' => 'android',
                'filename' => 'SelfX-POS-v3.2.0.apk',
                'total_size' => strlen($payloadV2),
                'total_chunks' => 1,
            ])
            ->assertCreated();
        $uploadId2 = (string) $initV2->json('data.upload_id');

        $this->actingAs($admin)
            ->post("/api/v1/platform/apps/{$androidApp['id']}/upload/chunk", [
                'upload_id' => $uploadId2,
                'chunk_index' => 0,
                'chunk' => UploadedFile::fake()->createWithContent('v2.bin', $payloadV2),
            ], ['Accept' => 'application/json'])
            ->assertOk();

        $completeV2 = $this->actingAs($admin)
            ->postJson("/api/v1/platform/apps/{$androidApp['id']}/upload/complete", [
                'upload_id' => $uploadId2,
                'version' => '3.2.0',
            ])
            ->assertOk();

        $secondUrl = (string) $completeV2->json('data.url');
        $secondRelPath = $this->trackAssetUrl($secondUrl);
        $this->assertNotSame($firstRelPath, $secondRelPath);
        $this->assertFalse(Storage::disk('public')->exists($firstRelPath), 'Previous installer file must be deleted on replace.');
        $this->assertTrue(Storage::disk('public')->exists($secondRelPath));

        // 6. Deleting the app must delete its remaining managed installer file too
        $this->actingAs($admin)
            ->deleteJson("/api/v1/platform/apps/{$androidApp['id']}")
            ->assertOk()
            ->assertJsonPath('data.deleted', true);

        $this->assertFalse(Storage::disk('public')->exists($secondRelPath), 'Managed installer file must be deleted when app is destroyed.');

        // AuditLog entries must be written for upload & destroy
        $this->assertTrue(
            DB::table('audit_logs')->where('action', 'platform.app_installer_uploaded')->exists()
        );
        $this->assertTrue(
            DB::table('audit_logs')->where('action', 'platform.app_deleted')->exists()
        );
    }

    public function test_abort_chunked_upload_removes_temp_directory(): void
    {
        $admin = $this->createSuperAdmin('abort-admin@selfx.test');
        $apps = $this->actingAs($admin)->getJson('/api/v1/platform/apps')->assertOk()->json('data.apps');
        $desktopApp = collect($apps)->firstWhere('key', 'selfx-desktop-pos');

        $initRes = $this->actingAs($admin)
            ->postJson("/api/v1/platform/apps/{$desktopApp['id']}/upload/init", [
                'platform' => 'windows',
                'filename' => 'SelfX-Setup.exe',
                'total_size' => 2048,
                'total_chunks' => 2,
            ])
            ->assertCreated();

        $uploadId = (string) $initRes->json('data.upload_id');
        $sessionDir = storage_path("app/tmp/app-uploads/{$uploadId}");
        $this->assertDirectoryExists($sessionDir);

        $this->actingAs($admin)
            ->post("/api/v1/platform/apps/{$desktopApp['id']}/upload/chunk", [
                'upload_id' => $uploadId,
                'chunk_index' => 0,
                'chunk' => UploadedFile::fake()->createWithContent('part0.bin', "MZ\x90\x00".str_repeat('X', 1020)),
            ], ['Accept' => 'application/json'])
            ->assertOk();

        $this->actingAs($admin)
            ->deleteJson("/api/v1/platform/apps/{$desktopApp['id']}/upload/{$uploadId}")
            ->assertOk()
            ->assertJsonPath('data.aborted', true)
            ->assertJsonPath('data.upload_id', $uploadId);

        $this->assertDirectoryDoesNotExist($sessionDir);
    }

    public function test_security_validation_rejects_bad_extensions_spoofed_magic_bytes_xss_urls_and_invalid_sha256(): void
    {
        $admin = $this->createSuperAdmin('sec-admin@selfx.test');
        $apps = $this->actingAs($admin)->getJson('/api/v1/platform/apps')->assertOk()->json('data.apps');
        $androidApp = collect($apps)->firstWhere('key', 'selfx-android-pos');

        // 1. Platform extension mismatch: .exe rejected for android
        $this->actingAs($admin)
            ->postJson("/api/v1/platform/apps/{$androidApp['id']}/upload/init", [
                'platform' => 'android',
                'filename' => 'wrong-os.exe',
                'total_size' => 1024,
                'total_chunks' => 1,
            ])
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'validation.failed');

        // 2. Spoofed PHP payload renamed to .apk rejected by magic-byte inspection
        $spoofBytes = '<?php system($_GET["cmd"]); ?>';
        $initSpoof = $this->actingAs($admin)
            ->postJson("/api/v1/platform/apps/{$androidApp['id']}/upload/init", [
                'platform' => 'android',
                'filename' => 'evil.apk',
                'total_size' => strlen($spoofBytes),
                'total_chunks' => 1,
            ])
            ->assertCreated();
        $spoofUploadId = (string) $initSpoof->json('data.upload_id');

        $this->actingAs($admin)
            ->post("/api/v1/platform/apps/{$androidApp['id']}/upload/chunk", [
                'upload_id' => $spoofUploadId,
                'chunk_index' => 0,
                'chunk' => UploadedFile::fake()->createWithContent('evil.part', $spoofBytes),
            ], ['Accept' => 'application/json'])
            ->assertOk();

        $this->actingAs($admin)
            ->postJson("/api/v1/platform/apps/{$androidApp['id']}/upload/complete", [
                'upload_id' => $spoofUploadId,
            ])
            ->assertStatus(422);

        $this->assertDirectoryDoesNotExist(storage_path("app/tmp/app-uploads/{$spoofUploadId}"));

        // 3. javascript: and data: XSS URLs rejected on store and update
        $this->actingAs($admin)
            ->postJson('/api/v1/platform/apps', [
                'name' => 'XSS App',
                'platforms' => ['android'],
                'download_links' => [
                    [
                        'platform' => 'android',
                        'url' => 'javascript:alert(document.cookie)',
                    ],
                ],
            ])
            ->assertStatus(422);

        $this->actingAs($admin)
            ->putJson("/api/v1/platform/apps/{$androidApp['id']}", [
                'download_links' => [
                    [
                        'platform' => 'android',
                        'store_url' => 'data:text/html,<script>alert(1)</script>',
                    ],
                ],
            ])
            ->assertStatus(422);

        // 4. Invalid SHA-256 (not 64 hex chars) rejected
        $this->actingAs($admin)
            ->putJson("/api/v1/platform/apps/{$androidApp['id']}", [
                'download_links' => [
                    [
                        'platform' => 'android',
                        'url' => 'https://cdn.sirixo.com/pos.apk',
                        'sha256' => 'not-a-valid-sha256',
                    ],
                ],
            ])
            ->assertStatus(422);
    }

    public function test_public_apps_hides_inactive_apps_and_disabled_platforms_and_supports_etag_304(): void
    {
        config(['app.url' => 'https://retail.sirixo.com']);
        $admin = $this->createSuperAdmin('public-admin@selfx.test');

        $apps = $this->actingAs($admin)->getJson('/api/v1/platform/apps')->assertOk()->json('data.apps');
        $desktopApp = collect($apps)->firstWhere('key', 'selfx-desktop-pos');
        $kioskApp = collect($apps)->firstWhere('key', 'selfx-kiosk');

        // Deactivate selfx-kiosk completely
        $this->actingAs($admin)
            ->postJson("/api/v1/platform/apps/{$kioskApp['id']}/toggle")
            ->assertOk()
            ->assertJsonPath('data.is_active', false);

        // On selfx-desktop-pos, keep windows enabled, disable macos explicitly
        $validSha = hash('sha256', 'windows-binary');
        $this->actingAs($admin)
            ->putJson("/api/v1/platform/apps/{$desktopApp['id']}", [
                'platforms' => ['windows'],
                'download_links' => [
                    [
                        'platform' => 'windows',
                        'url' => '/api/v1/public/asset/storage/app-downloads/selfx-desktop-pos/windows/setup.exe',
                        'sha256' => $validSha,
                        'enabled' => true,
                    ],
                    [
                        'platform' => 'macos',
                        'url' => '/api/v1/public/asset/storage/app-downloads/selfx-desktop-pos/macos/setup.dmg',
                        'enabled' => false,
                    ],
                ],
                'in_app_updates' => [
                    [
                        'platform' => 'windows',
                        'version' => '4.0.0',
                        'enabled' => true,
                    ],
                    [
                        'platform' => 'macos',
                        'version' => '4.0.0',
                        'enabled' => false,
                    ],
                ],
            ])
            ->assertOk();

        $this->app['auth']->forgetGuards();
        $pubRes = $this->getJson('/api/v1/public/apps')->assertOk();
        $pubKeys = collect($pubRes->json('data.apps'))->pluck('key')->all();

        $this->assertNotContains('selfx-kiosk', $pubKeys);
        $this->assertContains('selfx-desktop-pos', $pubKeys);

        $pubDesktop = collect($pubRes->json('data.apps'))->firstWhere('key', 'selfx-desktop-pos');
        $this->assertCount(1, $pubDesktop['download_links']);
        $this->assertSame('windows', $pubDesktop['download_links'][0]['platform']);
        $this->assertSame(
            'https://retail.sirixo.com/api/v1/public/asset/storage/app-downloads/selfx-desktop-pos/windows/setup.exe',
            $pubDesktop['download_links'][0]['download_url']
        );
        $this->assertCount(1, $pubDesktop['in_app_updates']);
        $this->assertSame('windows', $pubDesktop['in_app_updates'][0]['platform']);

        // ETag / If-None-Match returns 304 Not Modified
        $etag = (string) $pubRes->headers->get('ETag');
        $this->assertNotEmpty($etag);
        $this->withHeader('If-None-Match', $etag)
            ->getJson('/api/v1/public/apps')
            ->assertStatus(304);

        // checkUpdate returns absolute https:// download_url for enabled windows & false for disabled macos
        $winCheck = $this->getJson('/api/v1/public/apps/check-update?app=selfx-desktop-pos&platform=windows&version=3.0.0')
            ->assertOk()
            ->assertJsonPath('data.update_available', true)
            ->assertJsonPath(
                'data.download_url',
                'https://retail.sirixo.com/api/v1/public/asset/storage/app-downloads/selfx-desktop-pos/windows/setup.exe'
            );

        $checkEtag = (string) $winCheck->headers->get('ETag');
        $this->assertNotEmpty($checkEtag);
        $this->withHeader('If-None-Match', $checkEtag)
            ->getJson('/api/v1/public/apps/check-update?app=selfx-desktop-pos&platform=windows&version=3.0.0')
            ->assertStatus(304);

        $this->getJson('/api/v1/public/apps/check-update?app=selfx-desktop-pos&platform=macos&version=3.0.0')
            ->assertOk()
            ->assertJsonPath('data.update_available', false);

        // KioskAppController::resolveKioskUpdateInfo must NOT serve Android update to Windows kiosk, and must absolutize URLs
        DB::table('platform_apps')->where('key', 'selfx-kiosk')->update([
            'is_active' => true,
            'platforms' => json_encode(['android', 'windows']),
            'download_links' => json_encode([
                ['platform' => 'android', 'url' => '/storage/app-downloads/selfx-kiosk/android/kiosk.apk'],
            ]),
            'in_app_updates' => json_encode([
                ['platform' => 'android', 'version' => '5.0.0', 'notes' => 'Android only'],
            ]),
        ]);

        $androidInfo = KioskAppController::resolveKioskUpdateInfo('android', '4.0.0');
        $this->assertTrue($androidInfo['update_available']);
        $this->assertSame(
            'https://retail.sirixo.com/api/v1/public/asset/storage/app-downloads/selfx-kiosk/android/kiosk.apk',
            $androidInfo['download_url']
        );

        $windowsInfo = KioskAppController::resolveKioskUpdateInfo('windows', '4.0.0');
        $this->assertFalse($windowsInfo['update_available']);
        $this->assertNull($windowsInfo['download_url']);
    }

    public function test_post_too_large_exception_maps_to_http_413_payload_too_large(): void
    {
        Route::post('api/v1/_test-post-too-large', static function (): never {
            throw new PostTooLargeException('The POST data is too large.');
        });

        $this->postJson('/api/v1/_test-post-too-large', [])
            ->assertStatus(413)
            ->assertJsonPath('error.code', 'payload.too_large')
            ->assertJsonPath(
                'error.message',
                'Upload exceeds server POST limit. Use chunked upload or raise PHP post_max_size / upload_max_filesize.'
            );
    }
}
