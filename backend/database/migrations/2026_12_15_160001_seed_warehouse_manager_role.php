<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;

return new class extends Migration
{
    public function up(): void
    {
        if (! Schema::hasTable('tenants') || ! Schema::hasTable('roles')) {
            return;
        }

        $tenantIds = DB::table('tenants')->pluck('id');
        $now = now();

        foreach ($tenantIds as $tenantId) {
            $exists = DB::table('roles')
                ->where('tenant_id', $tenantId)
                ->where('name', 'warehouse_manager')
                ->exists();

            if ($exists) {
                continue;
            }

            DB::table('roles')->insert([
                'id' => (string) Str::uuid7(),
                'tenant_id' => $tenantId,
                'name' => 'warehouse_manager',
                'guard_name' => 'web',
                'created_at' => $now,
                'updated_at' => $now,
            ]);
        }
    }

    public function down(): void
    {
        // Idempotent role seed: keep existing roles intact on rollback unless unassigned.
    }
};
