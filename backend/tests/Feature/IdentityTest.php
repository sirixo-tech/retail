<?php

namespace Tests\Feature;

use App\Modules\Identity\Models\User;
use App\Modules\Identity\Support\Totp;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class IdentityTest extends TestCase
{
    use RefreshDatabase;

    public function test_platform_admin_can_sign_in(): void
    {
        $this->seed();

        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk()->assertJsonPath('data.kind', 'platform');

        $this->getJson('/api/v1/auth/platform/me')
            ->assertOk()
            ->assertJsonPath('data.email', 'admin@selfx.test');
    }

    public function test_wrong_password_does_not_sign_in(): void
    {
        $this->seed();

        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'nope',
        ])->assertUnauthorized()->assertJsonPath('error.code', 'auth.invalid_credentials');
    }

    public function test_wrong_totp_does_not_create_a_session(): void
    {
        $this->seed();
        $user = User::query()->where('email', 'admin@selfx.test')->firstOrFail();
        $user->update([
            'two_factor_secret' => 'JBSWY3DPEHPK3PXP',
            'two_factor_confirmed_at' => now(),
        ]);

        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk()->assertJsonPath('data.two_factor', true);

        $this->postJson('/api/v1/auth/platform/two-factor/challenge', ['code' => '000000'])
            ->assertUnauthorized();

        $this->getJson('/api/v1/auth/platform/me')->assertUnauthorized();
    }

    public function test_authenticator_setup_is_required_on_the_next_sign_in(): void
    {
        $this->seed();
        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk();

        $start = $this->postJson('/api/v1/auth/two-factor/begin')->assertOk();
        $secret = $start->json('data.secret');
        $this->assertNotEmpty($start->json('data.qr_svg'));

        $confirmed = $this->postJson('/api/v1/auth/two-factor/confirm', [
            'code' => Totp::current($secret),
        ])->assertOk();
        $this->assertCount(8, $confirmed->json('data.recovery_codes'));

        $this->postJson('/api/v1/auth/platform/logout')->assertOk();
        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk()->assertJsonPath('data.two_factor', true);

        $this->postJson('/api/v1/auth/platform/two-factor/challenge', [
            'code' => Totp::current($secret),
        ])->assertOk()->assertJsonPath('data.email', 'admin@selfx.test');
    }
}
