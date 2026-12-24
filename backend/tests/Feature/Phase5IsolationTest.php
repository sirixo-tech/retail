<?php

namespace Tests\Feature;

use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

class Phase5IsolationTest extends TestCase
{
    use RefreshDatabase;

    public function test_rls_helper_forces_order_lines_and_sqlite_backup_names_its_engine(): void
    {
        $source = (string) file_get_contents(app_path('Support/Tenancy/RlsHelper.php'));
        $this->assertStringContainsString('FORCE ROW LEVEL SECURITY', $source);
        $this->assertStringContainsString("'order_lines'", $source);
        $this->assertStringNotContainsString("'order_items'", $source);

        $this->seed();
        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk();

        $this->postJson('/api/v1/platform/backups')
            ->assertCreated()
            ->assertJsonPath('data.engine', DB::getDriverName());
    }
}
