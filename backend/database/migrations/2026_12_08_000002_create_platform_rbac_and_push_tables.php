<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;

return new class extends Migration
{
    public function up(): void
    {
        if (! Schema::hasTable('platform_roles')) {
            Schema::create('platform_roles', function (Blueprint $table) {
                $table->uuid('id')->primary();
                $table->string('name', 120);
                $table->string('slug', 120)->unique();
                $table->string('description', 500)->nullable();
                $table->boolean('is_system')->default(false);
                $table->json('permissions');
                $table->timestamps();
            });
        }

        Schema::table('users', function (Blueprint $table) {
            if (! Schema::hasColumn('users', 'platform_role_id')) {
                $table->uuid('platform_role_id')->nullable()->index();
            }
            if (! Schema::hasColumn('users', 'last_login_at')) {
                $table->timestamp('last_login_at')->nullable();
            }
        });

        if (! Schema::hasTable('push_device_tokens')) {
            Schema::create('push_device_tokens', function (Blueprint $table) {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id')->nullable()->index();
                $table->uuid('user_id')->nullable()->index();
                $table->uuid('customer_id')->nullable()->index();
                $table->string('platform', 24)->default('web'); // android | ios | web
                $table->string('token', 512)->unique();
                $table->json('topics')->nullable();
                $table->boolean('is_active')->default(true);
                $table->timestamp('last_seen_at')->nullable();
                $table->timestamps();
            });
        }

        if (! Schema::hasTable('push_campaigns')) {
            Schema::create('push_campaigns', function (Blueprint $table) {
                $table->uuid('id')->primary();
                $table->string('title', 180);
                $table->text('body');
                $table->string('target_topic', 120)->nullable();
                $table->string('target_platform', 24)->nullable();
                $table->string('status', 32)->default('sent');
                $table->unsignedInteger('sent_count')->default(0);
                $table->unsignedInteger('failed_count')->default(0);
                $table->uuid('created_by')->nullable();
                $table->timestamp('sent_at')->nullable();
                $table->timestamps();
            });
        }

        // Seed built-in platform roles
        $adminRoleId = DB::table('platform_roles')->where('slug', 'platform-admin')->value('id');
        if (! $adminRoleId) {
            $adminRoleId = (string) Str::uuid7();
            DB::table('platform_roles')->insert([
                'id' => $adminRoleId,
                'name' => 'Platform Admin',
                'slug' => 'platform-admin',
                'description' => 'Full control-plane access across all tenants, billing, staff, roles, and system settings.',
                'is_system' => true,
                'permissions' => json_encode(['*']),
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }

        foreach ([
            [
                'name' => 'Support',
                'slug' => 'support',
                'description' => 'View tenants and organizations, manage support tickets, and impersonate accounts for troubleshooting.',
                'permissions' => ['tenants.view', 'tenants.impersonate', 'organizations.view', 'support.view', 'support.manage', 'logs.view'],
            ],
            [
                'name' => 'Billing',
                'slug' => 'billing',
                'description' => 'Manage subscription plans, invoices, payments, gateways, and view tenant accounts.',
                'permissions' => ['tenants.view', 'organizations.view', 'plans.view', 'plans.manage', 'billing.view', 'billing.manage', 'gateways.manage'],
            ],
            [
                'name' => 'View Only',
                'slug' => 'view-only',
                'description' => 'Read-only visibility across platform dashboards, tenants, plans, and health without write access.',
                'permissions' => ['tenants.view', 'organizations.view', 'plans.view', 'billing.view', 'staff.view', 'roles.view', 'settings.view', 'apps.view', 'support.view', 'logs.view'],
            ],
        ] as $preset) {
            if (! DB::table('platform_roles')->where('slug', $preset['slug'])->exists()) {
                DB::table('platform_roles')->insert([
                    'id' => (string) Str::uuid7(),
                    'name' => $preset['name'],
                    'slug' => $preset['slug'],
                    'description' => $preset['description'],
                    'is_system' => true,
                    'permissions' => json_encode($preset['permissions']),
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);
            }
        }

        // Backfill existing platform admins to Platform Admin role
        DB::table('users')
            ->where('kind', 'platform')
            ->whereNull('platform_role_id')
            ->update(['platform_role_id' => $adminRoleId]);
    }

    public function down(): void
    {
        Schema::table('users', function (Blueprint $table) {
            if (Schema::hasColumn('users', 'platform_role_id')) {
                $table->dropColumn('platform_role_id');
            }
            if (Schema::hasColumn('users', 'last_login_at')) {
                $table->dropColumn('last_login_at');
            }
        });
        Schema::dropIfExists('push_campaigns');
        Schema::dropIfExists('push_device_tokens');
        Schema::dropIfExists('platform_roles');
    }
};
