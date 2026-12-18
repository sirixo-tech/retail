<?php

declare(strict_types=1);

use App\Support\Tenancy\RlsHelper;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        $driver = DB::getDriverName();

        // 1. DB-07 / INV-04: Scope store_item_barcodes uniqueness to (store_id, value_normalised)
        if (Schema::hasTable('store_item_barcodes')) {
            if (! Schema::hasColumn('store_item_barcodes', 'store_id')) {
                Schema::table('store_item_barcodes', function (Blueprint $table): void {
                    $table->uuid('store_id')->nullable()->after('tenant_id');
                });
            }

            if (Schema::hasTable('store_items') && Schema::hasColumn('store_items', 'store_id')) {
                DB::statement(
                    'UPDATE store_item_barcodes SET store_id = (SELECT store_id FROM store_items WHERE store_items.id = store_item_barcodes.store_item_id) WHERE store_id IS NULL'
                );
            }

            if ($driver === 'pgsql') {
                DB::statement('ALTER TABLE "store_item_barcodes" DROP CONSTRAINT IF EXISTS "store_item_barcodes_tenant_id_value_normalised_unique"');
                DB::statement('DROP INDEX IF EXISTS "store_item_barcodes_tenant_id_value_normalised_unique"');
                DB::statement('CREATE INDEX IF NOT EXISTS "store_item_barcodes_tenant_id_idx" ON "store_item_barcodes" ("tenant_id")');
                DB::statement('CREATE UNIQUE INDEX IF NOT EXISTS "store_item_barcodes_store_id_value_normalised_unique" ON "store_item_barcodes" ("store_id", "value_normalised")');
            } elseif ($driver === 'sqlite') {
                DB::statement('DROP INDEX IF EXISTS "store_item_barcodes_tenant_id_value_normalised_unique"');
                DB::statement('CREATE INDEX IF NOT EXISTS "store_item_barcodes_tenant_id_idx" ON "store_item_barcodes" ("tenant_id")');
                DB::statement('CREATE UNIQUE INDEX IF NOT EXISTS "store_item_barcodes_store_id_value_normalised_unique" ON "store_item_barcodes" ("store_id", "value_normalised")');
            } else {
                try {
                    Schema::table('store_item_barcodes', function (Blueprint $table): void {
                        $table->dropUnique('store_item_barcodes_tenant_id_value_normalised_unique');
                    });
                } catch (Throwable) {
                }

                Schema::table('store_item_barcodes', function (Blueprint $table): void {
                    $table->index('tenant_id', 'store_item_barcodes_tenant_id_idx');
                    $table->unique(['store_id', 'value_normalised'], 'store_item_barcodes_store_id_value_normalised_unique');
                });
            }
        }

        // 2. DB-07: Scope org_stock_indents.indent_number uniqueness to (organization_id, indent_number)
        if (Schema::hasTable('org_stock_indents')) {
            if ($driver === 'pgsql') {
                DB::statement('ALTER TABLE "org_stock_indents" DROP CONSTRAINT IF EXISTS "org_stock_indents_indent_number_unique"');
                DB::statement('DROP INDEX IF EXISTS "org_stock_indents_indent_number_unique"');
                DB::statement('CREATE UNIQUE INDEX IF NOT EXISTS "org_stock_indents_org_indent_number_unique" ON "org_stock_indents" ("organization_id", "indent_number")');
            } elseif ($driver === 'sqlite') {
                DB::statement('DROP INDEX IF EXISTS "org_stock_indents_indent_number_unique"');
                DB::statement('CREATE UNIQUE INDEX IF NOT EXISTS "org_stock_indents_org_indent_number_unique" ON "org_stock_indents" ("organization_id", "indent_number")');
            } else {
                try {
                    Schema::table('org_stock_indents', function (Blueprint $table): void {
                        $table->dropUnique('org_stock_indents_indent_number_unique');
                    });
                } catch (Throwable) {
                }

                Schema::table('org_stock_indents', function (Blueprint $table): void {
                    $table->unique(['organization_id', 'indent_number'], 'org_stock_indents_org_indent_number_unique');
                });
            }
        }

        // 3. DB-07: Scope cms_pages.slug uniqueness to (tenant_id, slug) + partial global unique
        if (Schema::hasTable('cms_pages')) {
            if ($driver === 'pgsql') {
                DB::statement('ALTER TABLE "cms_pages" DROP CONSTRAINT IF EXISTS "cms_pages_slug_unique"');
                DB::statement('DROP INDEX IF EXISTS "cms_pages_slug_unique"');
                DB::statement('CREATE UNIQUE INDEX IF NOT EXISTS "cms_pages_tenant_id_slug_unique" ON "cms_pages" ("tenant_id", "slug")');
                DB::statement('CREATE UNIQUE INDEX IF NOT EXISTS "cms_pages_global_slug_unique" ON "cms_pages" ("slug") WHERE "tenant_id" IS NULL');
            } elseif ($driver === 'sqlite') {
                DB::statement('DROP INDEX IF EXISTS "cms_pages_slug_unique"');
                DB::statement('CREATE UNIQUE INDEX IF NOT EXISTS "cms_pages_tenant_id_slug_unique" ON "cms_pages" ("tenant_id", "slug")');
                DB::statement('CREATE UNIQUE INDEX IF NOT EXISTS "cms_pages_global_slug_unique" ON "cms_pages" ("slug") WHERE "tenant_id" IS NULL');
            } else {
                try {
                    Schema::table('cms_pages', function (Blueprint $table): void {
                        $table->dropUnique('cms_pages_slug_unique');
                    });
                } catch (Throwable) {
                }

                Schema::table('cms_pages', function (Blueprint $table): void {
                    $table->unique(['tenant_id', 'slug'], 'cms_pages_tenant_id_slug_unique');
                });
            }
        }

        // 4. DB-08: Fix PostgreSQL NULL != NULL uniqueness for idempotency_keys and roles
        if ($driver === 'pgsql') {
            if (Schema::hasTable('idempotency_keys')) {
                DB::statement('CREATE UNIQUE INDEX IF NOT EXISTS "idem_global_scope_key_uniq" ON "idempotency_keys" ("scope", "idempotency_key") WHERE "tenant_id" IS NULL');
            }
            if (Schema::hasTable('roles')) {
                DB::statement('CREATE UNIQUE INDEX IF NOT EXISTS "roles_global_name_guard_uniq" ON "roles" ("name", "guard_name") WHERE "tenant_id" IS NULL');
            }

            // 5. ARCH-003 / DB-04: Drop stale policy on warehouse_store_links and re-apply all RLS policies
            if (Schema::hasTable('warehouse_store_links')) {
                DB::statement('DROP POLICY IF EXISTS tenant_isolation ON "warehouse_store_links"');
            }

            RlsHelper::enableAll();
        }
    }

    public function down(): void
    {
        $driver = DB::getDriverName();

        if ($driver === 'pgsql') {
            DB::statement('DROP INDEX IF EXISTS "idem_global_scope_key_uniq"');
            DB::statement('DROP INDEX IF EXISTS "roles_global_name_guard_uniq"');
        }

        if (Schema::hasTable('cms_pages')) {
            if (in_array($driver, ['pgsql', 'sqlite'], true)) {
                DB::statement('DROP INDEX IF EXISTS "cms_pages_global_slug_unique"');
                DB::statement('DROP INDEX IF EXISTS "cms_pages_tenant_id_slug_unique"');
                DB::statement('CREATE UNIQUE INDEX IF NOT EXISTS "cms_pages_slug_unique" ON "cms_pages" ("slug")');
            } else {
                Schema::table('cms_pages', function (Blueprint $table): void {
                    $table->dropUnique('cms_pages_tenant_id_slug_unique');
                    $table->unique('slug', 'cms_pages_slug_unique');
                });
            }
        }

        if (Schema::hasTable('org_stock_indents')) {
            if (in_array($driver, ['pgsql', 'sqlite'], true)) {
                DB::statement('DROP INDEX IF EXISTS "org_stock_indents_org_indent_number_unique"');
                DB::statement('CREATE UNIQUE INDEX IF NOT EXISTS "org_stock_indents_indent_number_unique" ON "org_stock_indents" ("indent_number")');
            } else {
                Schema::table('org_stock_indents', function (Blueprint $table): void {
                    $table->dropUnique('org_stock_indents_org_indent_number_unique');
                    $table->unique('indent_number', 'org_stock_indents_indent_number_unique');
                });
            }
        }

        if (Schema::hasTable('store_item_barcodes')) {
            if (in_array($driver, ['pgsql', 'sqlite'], true)) {
                DB::statement('DROP INDEX IF EXISTS "store_item_barcodes_store_id_value_normalised_unique"');
                DB::statement('DROP INDEX IF EXISTS "store_item_barcodes_tenant_id_idx"');
                DB::statement('CREATE UNIQUE INDEX IF NOT EXISTS "store_item_barcodes_tenant_id_value_normalised_unique" ON "store_item_barcodes" ("tenant_id", "value_normalised")');
            } else {
                Schema::table('store_item_barcodes', function (Blueprint $table): void {
                    $table->dropUnique('store_item_barcodes_store_id_value_normalised_unique');
                    $table->dropIndex('store_item_barcodes_tenant_id_idx');
                    $table->unique(['tenant_id', 'value_normalised'], 'store_item_barcodes_tenant_id_value_normalised_unique');
                });
            }

            if (Schema::hasColumn('store_item_barcodes', 'store_id')) {
                Schema::table('store_item_barcodes', function (Blueprint $table): void {
                    $table->dropColumn('store_id');
                });
            }
        }
    }
};
