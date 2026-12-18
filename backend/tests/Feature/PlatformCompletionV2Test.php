<?php

namespace Tests\Feature;

use App\Modules\Identity\Actions\LoginUser;
use App\Modules\Identity\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Tests\TestCase;

class PlatformCompletionV2Test extends TestCase
{
    use RefreshDatabase;

    private function createSuperAdmin(): User
    {
        $roleId = (string) Str::uuid7();
        DB::table('platform_roles')->insert([
            'id' => $roleId,
            'name' => 'Platform Admin',
            'slug' => 'platform-admin-'.Str::lower(Str::random(4)),
            'permissions' => json_encode(['*']),
            'is_system' => true,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        return User::query()->create([
            'kind' => 'platform',
            'name' => 'Root Admin',
            'email' => 'root-'.Str::random(5).'@selfx.test',
            'password' => 'Password@123',
            'status' => 'active',
            'platform_role_id' => $roleId,
        ]);
    }

    public function test_a12_franchise_takers_are_strictly_portal_only(): void
    {
        $login = app(LoginUser::class);
        $policy = $login->resolveFranchiseAccessPolicy(null);

        $this->assertTrue($policy['portal_mandatory']);
        $this->assertFalse($policy['store_console_enabled']);
        $this->assertFalse($policy['pos_enabled']);
        $this->assertFalse($policy['online_store_enabled']);
    }

    public function test_a11_google_auth_settings_validation_persistence_and_public_config(): void
    {
        $admin = $this->createSuperAdmin();

        // Enabling without Web Client ID must fail with 422
        $this->actingAs($admin)
            ->putJson('/api/v1/platform/google-auth', [
                'web_client_id' => '',
                'enable_customers' => true,
                'enable_staff' => false,
            ])
            ->assertStatus(422);

        // Saving with valid Web Client ID succeeds and is exposed cleanly via public config
        $this->actingAs($admin)
            ->putJson('/api/v1/platform/google-auth', [
                'web_client_id' => '123456-test.apps.googleusercontent.com',
                'android_client_id' => '123456-android.apps.googleusercontent.com',
                'enable_customers' => true,
                'enable_staff' => true,
            ])
            ->assertOk()
            ->assertJsonPath('data.enable_customers', true)
            ->assertJsonPath('data.enable_staff', true);

        $this->getJson('/api/v1/public/auth/google-config')
            ->assertOk()
            ->assertJsonPath('data.enabled_for_customers', true)
            ->assertJsonPath('data.enabled_for_staff', true)
            ->assertJsonPath('data.web_client_id', '123456-test.apps.googleusercontent.com');

        $this->assertTrue(
            DB::table('audit_logs')->where('action', 'platform.google_auth.updated')->exists()
        );
    }
}
