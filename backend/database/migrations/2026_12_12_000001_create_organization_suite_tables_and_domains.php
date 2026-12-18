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
        Schema::table('tenants', function (Blueprint $table): void {
            if (! Schema::hasColumn('tenants', 'access_method')) {
                $table->string('access_method', 24)->default('subfolder');
            }
            if (! Schema::hasColumn('tenants', 'subdomain')) {
                $table->string('subdomain', 63)->nullable()->unique();
            }
        });

        if (! Schema::hasTable('organization_locations')) {
            Schema::create('organization_locations', function (Blueprint $table): void {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id');
                $table->uuid('parent_id')->nullable();
                $table->string('name', 255);
                $table->string('slug', 160);
                $table->string('type', 32)->default('building');
                $table->integer('sort_order')->default(0);
                $table->string('address_line', 255)->nullable();
                $table->decimal('lat', 10, 7)->nullable();
                $table->decimal('lng', 10, 7)->nullable();
                $table->boolean('is_active')->default(true);
                $table->timestamps();

                $table->foreign('tenant_id')->references('id')->on('tenants')->cascadeOnDelete();
                $table->index(['tenant_id', 'parent_id', 'sort_order'], 'org_loc_tenant_parent_sort_idx');
                $table->index(['tenant_id', 'slug'], 'org_loc_tenant_slug_idx');
            });

            Schema::table('organization_locations', function (Blueprint $table): void {
                $table->foreign('parent_id')->references('id')->on('organization_locations')->nullOnDelete();
            });
        }

        if (! Schema::hasTable('organization_banners')) {
            Schema::create('organization_banners', function (Blueprint $table): void {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id');
                $table->string('title', 160);
                $table->string('subtitle', 280)->nullable();
                $table->string('image_url', 500);
                $table->string('cta_label', 60)->nullable();
                $table->string('cta_url', 500)->nullable();
                $table->uuid('target_tenant_id')->nullable();
                $table->integer('sort_order')->default(0);
                $table->timestamp('starts_at')->nullable();
                $table->timestamp('ends_at')->nullable();
                $table->boolean('is_active')->default(true);
                $table->timestamps();

                $table->foreign('tenant_id')->references('id')->on('tenants')->cascadeOnDelete();
                $table->index(['tenant_id', 'is_active', 'sort_order'], 'org_ban_tenant_active_sort_idx');
            });
        }

        if (! Schema::hasTable('organization_kiosks')) {
            Schema::create('organization_kiosks', function (Blueprint $table): void {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id');
                $table->uuid('location_id')->nullable();
                $table->string('name', 120);
                $table->string('code', 32);
                $table->string('status', 24)->default('unpaired');
                $table->string('pairing_code', 12)->nullable();
                $table->timestamp('pairing_expires_at')->nullable();
                $table->string('pin_hash', 255)->nullable();
                $table->boolean('has_pin')->default(false);
                $table->string('device_name', 120)->nullable();
                $table->string('device_fingerprint', 120)->nullable();
                $table->string('device_token_hash', 128)->nullable();
                $table->timestamp('paired_at')->nullable();
                $table->timestamp('last_seen_at')->nullable();
                $table->json('settings')->nullable();
                $table->timestamps();

                $table->foreign('tenant_id')->references('id')->on('tenants')->cascadeOnDelete();
                $table->foreign('location_id')->references('id')->on('organization_locations')->nullOnDelete();
                $table->index(['tenant_id', 'status'], 'org_kiosk_tenant_status_idx');
                $table->index('pairing_code', 'org_kiosk_pairing_code_idx');
            });
        }

        if (! Schema::hasTable('organization_kiosk_slides')) {
            Schema::create('organization_kiosk_slides', function (Blueprint $table): void {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id');
                $table->string('media_url', 500);
                $table->string('media_type', 16)->default('image');
                $table->string('title', 160)->nullable();
                $table->integer('duration_seconds')->default(8);
                $table->integer('sort_order')->default(0);
                $table->boolean('is_active')->default(true);
                $table->timestamps();

                $table->foreign('tenant_id')->references('id')->on('tenants')->cascadeOnDelete();
                $table->index(['tenant_id', 'sort_order'], 'org_kslide_tenant_sort_idx');
            });
        }

        // Backfill existing tenants.settings['areas'] JSON into organization_locations without losing data
        if (Schema::hasTable('tenants') && Schema::hasTable('organization_locations')) {
            $orgs = DB::table('tenants')->where('kind', 'organization')->whereNull('deleted_at')->get(['id', 'settings']);
            foreach ($orgs as $org) {
                $settings = is_string($org->settings) ? json_decode($org->settings, true) : (is_array($org->settings) ? $org->settings : []);
                $areas = is_array($settings['areas'] ?? null) ? $settings['areas'] : [];
                $order = 0;
                foreach ($areas as $area) {
                    if (! is_array($area)) {
                        continue;
                    }
                    $name = trim((string) ($area['name'] ?? ''));
                    if ($name === '') {
                        continue;
                    }
                    $rawId = (string) ($area['id'] ?? '');
                    $id = Str::isUuid($rawId) ? $rawId : (string) Str::uuid7();
                    $rawType = strtolower(trim((string) ($area['type'] ?? 'building')));
                    $type = in_array($rawType, ['campus', 'building', 'block', 'floor', 'zone'], true) ? $rawType : 'building';
                    $slug = Str::slug($name) ?: ('loc-'.strtolower(Str::random(6)));

                    $exists = DB::table('organization_locations')
                        ->where('tenant_id', $org->id)
                        ->where(fn ($q) => $q->where('id', $id)->orWhere('slug', $slug))
                        ->exists();
                    if (! $exists) {
                        DB::table('organization_locations')->insert([
                            'id' => $id,
                            'tenant_id' => $org->id,
                            'parent_id' => null,
                            'name' => $name,
                            'slug' => $slug,
                            'type' => $type,
                            'sort_order' => $order++,
                            'is_active' => true,
                            'created_at' => now(),
                            'updated_at' => now(),
                        ]);
                    }
                }
            }
        }

        // Enable PostgreSQL RLS on the new tenant-scoped organization tables
        if (DB::getDriverName() === 'pgsql') {
            foreach (['organization_locations', 'organization_banners', 'organization_kiosks', 'organization_kiosk_slides'] as $tbl) {
                if (Schema::hasTable($tbl)) {
                    DB::statement("ALTER TABLE \"{$tbl}\" ENABLE ROW LEVEL SECURITY");
                    DB::statement("ALTER TABLE \"{$tbl}\" FORCE ROW LEVEL SECURITY");
                    DB::statement("DROP POLICY IF EXISTS tenant_isolation ON \"{$tbl}\"");
                    DB::statement(
                        "CREATE POLICY tenant_isolation ON \"{$tbl}\" USING ("
                        ."current_setting('app.bypass_rls', true) = 'on' "
                        ."OR (NULLIF(current_setting('app.current_tenant_id', true), '') IS NOT NULL "
                        ."AND tenant_id::text = current_setting('app.current_tenant_id', true))"
                        .') WITH CHECK ('
                        ."current_setting('app.bypass_rls', true) = 'on' "
                        ."OR (NULLIF(current_setting('app.current_tenant_id', true), '') IS NOT NULL "
                        ."AND tenant_id::text = current_setting('app.current_tenant_id', true))"
                        .')'
                    );
                }
            }
        }
    }

    public function down(): void
    {
        Schema::dropIfExists('organization_kiosk_slides');
        Schema::dropIfExists('organization_kiosks');
        Schema::dropIfExists('organization_banners');
        Schema::dropIfExists('organization_locations');

        if (Schema::hasTable('tenants')) {
            try {
                Schema::table('tenants', function (Blueprint $table): void {
                    $table->dropUnique('tenants_subdomain_unique');
                });
            } catch (Throwable) {
            }

            Schema::table('tenants', function (Blueprint $table): void {
                if (Schema::hasColumn('tenants', 'subdomain')) {
                    $table->dropColumn('subdomain');
                }
                if (Schema::hasColumn('tenants', 'access_method')) {
                    $table->dropColumn('access_method');
                }
            });
        }
    }
};
