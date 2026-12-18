<?php

declare(strict_types=1);

use App\Support\Tenancy\RlsHelper;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;

return new class extends Migration
{
    public function up(): void
    {
        // 1. Q1 Option A: Persist POS shipping/delivery fee cleanly on sales so UI total === backend invoice total
        if (Schema::hasTable('sales') && ! Schema::hasColumn('sales', 'shipping_paise')) {
            Schema::table('sales', function (Blueprint $table): void {
                $table->bigInteger('shipping_paise')->default(0)->after('discount_paise');
            });
        }

        // 2. B1-07: Tenant Bulk Product & Category Async Import Jobs table
        if (! Schema::hasTable('tenant_import_jobs')) {
            Schema::create('tenant_import_jobs', function (Blueprint $table): void {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id');
                $table->uuid('store_id')->nullable();
                $table->uuid('user_id')->nullable();
                $table->string('kind', 24)->default('products'); // products | categories
                $table->string('duplicate_mode', 32)->default('skip_existing'); // skip_existing | update_all | update_price_stock
                $table->string('status', 24)->default('queued'); // queued | processing | completed | failed
                $table->string('original_filename', 255)->nullable();
                $table->string('storage_path', 500)->nullable();
                $table->unsignedInteger('total_rows')->default(0);
                $table->unsignedInteger('processed_rows')->default(0);
                $table->unsignedInteger('added_count')->default(0);
                $table->unsignedInteger('updated_count')->default(0);
                $table->unsignedInteger('skipped_count')->default(0);
                $table->longText('errors_json')->nullable();
                $table->longText('warnings_json')->nullable();
                $table->text('error_message')->nullable();
                $table->timestamp('started_at')->nullable();
                $table->timestamp('completed_at')->nullable();
                $table->timestamps();

                $table->index(['tenant_id', 'kind', 'created_at'], 'tenant_import_jobs_tenant_kind_idx');
                $table->index(['tenant_id', 'status'], 'tenant_import_jobs_tenant_status_idx');
            });

            if (DB::getDriverName() === 'pgsql') {
                RlsHelper::enableRls('tenant_import_jobs');
            }
        }

        // 3. R2-C03: Idempotently ensure stock_transfer_lines(transfer_id) index exists on already-migrated DBs
        if (Schema::hasTable('stock_transfer_lines') && Schema::hasColumn('stock_transfer_lines', 'transfer_id')) {
            $driver = DB::getDriverName();
            try {
                if ($driver === 'pgsql' || $driver === 'sqlite') {
                    DB::statement('CREATE INDEX IF NOT EXISTS "perf_transfer_lines_transfer_id_idx" ON "stock_transfer_lines" ("transfer_id")');
                } else {
                    Schema::table('stock_transfer_lines', function (Blueprint $table): void {
                        $table->index('transfer_id', 'perf_transfer_lines_transfer_id_idx');
                    });
                }
            } catch (Throwable) {
            }
        }

        // 4. Q7 Option A: Idempotent plan entitlement backfill so existing paying plans stay uninterrupted
        if (Schema::hasTable('features') && Schema::hasTable('plans') && Schema::hasTable('plan_features')) {
            $now = now();
            $extraModuleFeatures = [
                'module.hrm' => ['HRM & Payroll', 'Employee attendance, shifts, QR check-in, and payroll management.'],
                'module.marketing' => ['Marketing Campaigns', 'SMS, Email, and WhatsApp customer campaigns & lifecycle flows.'],
                'module.warehouse' => ['Warehouse Management', 'Standalone warehouses, departments, and inter-branch stock transfers.'],
                'module.franchise' => ['Franchise Network', 'Franchisee onboarding, royalties, and multi-entity operations.'],
            ];

            foreach ($extraModuleFeatures as $key => [$name, $desc]) {
                $exists = DB::table('features')->where('key', $key)->exists();
                if (! $exists) {
                    DB::table('features')->insert([
                        'id' => (string) Str::uuid7(),
                        'key' => $key,
                        'name' => $name,
                        'value_type' => 'boolean',
                        'description' => $desc,
                        'show_on_pricing' => true,
                        'created_at' => $now,
                        'updated_at' => $now,
                    ]);
                }
            }

            $featureIds = DB::table('features')
                ->whereIn('key', array_keys($extraModuleFeatures))
                ->pluck('id', 'key');

            $plans = DB::table('plans')->get(['id', 'code']);
            foreach ($plans as $plan) {
                $code = strtolower((string) $plan->code);
                $isHigherTier = in_array($code, ['professional', 'business', 'enterprise', 'org-starter', 'growth', 'scale'], true);
                foreach ($featureIds as $key => $featureId) {
                    $alreadyMapped = DB::table('plan_features')
                        ->where('plan_id', $plan->id)
                        ->where('feature_id', $featureId)
                        ->exists();
                    if (! $alreadyMapped) {
                        // Safe rollout: backfill higher tiers + warehouse/hrm/marketing enabled on existing plans unless explicitly disabled
                        $defaultVal = match ($key) {
                            'module.franchise' => in_array($code, ['business', 'enterprise'], true),
                            default => $isHigherTier || $code === 'starter',
                        };
                        DB::table('plan_features')->insert([
                            'id' => (string) Str::uuid7(),
                            'plan_id' => $plan->id,
                            'feature_id' => $featureId,
                            'value' => $defaultVal ? 1 : 0,
                            'created_at' => $now,
                            'updated_at' => $now,
                        ]);
                    }
                }
            }
        }
    }

    public function down(): void
    {
        Schema::dropIfExists('tenant_import_jobs');

        if (Schema::hasTable('sales') && Schema::hasColumn('sales', 'shipping_paise')) {
            Schema::table('sales', function (Blueprint $table): void {
                $table->dropColumn('shipping_paise');
            });
        }
    }
};
