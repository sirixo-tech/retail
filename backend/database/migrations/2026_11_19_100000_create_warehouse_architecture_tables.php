<?php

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
        if (! Schema::hasTable('warehouse_departments')) {
            Schema::create('warehouse_departments', function (Blueprint $table) {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id')->index();
                $table->foreignUuid('store_id')->constrained('stores')->cascadeOnDelete();
                $table->string('name', 100);
                $table->string('counter_name', 100);
                $table->string('code', 24)->nullable();
                $table->string('zone', 80)->nullable();
                $table->uuid('printer_id')->nullable()->index();
                $table->integer('sort_order')->default(0);
                $table->boolean('is_active')->default(true);
                $table->boolean('is_default')->default(false);
                $table->boolean('accepts_pos')->default(true);
                $table->boolean('accepts_online')->default(true);
                $table->json('settings')->nullable();
                $table->timestamps();
                $table->softDeletes();

                $table->index(['store_id', 'sort_order']);
                $table->index(['tenant_id', 'store_id']);
            });
        }

        if (! Schema::hasTable('warehouse_department_routes')) {
            Schema::create('warehouse_department_routes', function (Blueprint $table) {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id')->index();
                $table->uuid('store_id')->index();
                $table->foreignUuid('department_id')->constrained('warehouse_departments')->cascadeOnDelete();
                $table->string('target_type', 20); // 'category' | 'product'
                $table->uuid('target_id');
                $table->timestamps();

                $table->unique(['store_id', 'target_type', 'target_id'], 'wh_dept_routes_store_target_unique');
                $table->index(['store_id', 'department_id']);
            });
        }

        if (Schema::hasTable('printers')) {
            Schema::table('printers', function (Blueprint $table) {
                if (! Schema::hasColumn('printers', 'is_active')) {
                    $table->boolean('is_active')->default(true);
                }
                if (! Schema::hasColumn('printers', 'is_default')) {
                    $table->boolean('is_default')->default(false);
                }
                if (! Schema::hasColumn('printers', 'is_pos_receipt')) {
                    $table->boolean('is_pos_receipt')->default(true);
                }
                if (! Schema::hasColumn('printers', 'last_printed_at')) {
                    $table->timestamp('last_printed_at')->nullable();
                }
            });

            // Backfill printer booleans from connection_params JSON (SQLite & Postgres safe)
            $printers = DB::table('printers')->get(['id', 'connection_params', 'status']);
            foreach ($printers as $printer) {
                $params = is_string($printer->connection_params)
                    ? json_decode($printer->connection_params, true)
                    : (is_array($printer->connection_params) ? $printer->connection_params : []);
                $params = is_array($params) ? $params : [];

                DB::table('printers')->where('id', $printer->id)->update([
                    'is_active' => array_key_exists('active', $params) ? (bool) $params['active'] : true,
                    'is_default' => (bool) ($params['is_default'] ?? false),
                    'is_pos_receipt' => array_key_exists('pos_receipt', $params) ? (bool) $params['pos_receipt'] : true,
                ]);
            }
        }

        if (Schema::hasTable('counters')) {
            Schema::table('counters', function (Blueprint $table) {
                if (! Schema::hasColumn('counters', 'receipt_printer_id')) {
                    $table->uuid('receipt_printer_id')->nullable()->index();
                }
            });

            // Backfill counters.receipt_printer_id from legacy settings JSON printer_id when valid
            $validPrinterIds = Schema::hasTable('printers')
                ? DB::table('printers')->whereNull('deleted_at')->pluck('id')->all()
                : [];
            $validLookup = array_flip($validPrinterIds);

            $counters = DB::table('counters')->get(['id', 'settings']);
            foreach ($counters as $counter) {
                $settings = is_string($counter->settings)
                    ? json_decode($counter->settings, true)
                    : (is_array($counter->settings) ? $counter->settings : []);
                $legacyPrinterId = is_array($settings) ? ($settings['printer_id'] ?? null) : null;
                if (is_string($legacyPrinterId) && $legacyPrinterId !== '' && isset($validLookup[$legacyPrinterId])) {
                    DB::table('counters')->where('id', $counter->id)->update([
                        'receipt_printer_id' => $legacyPrinterId,
                    ]);
                }
            }
        }

        // Ensure every existing store has a default Main Warehouse department
        if (Schema::hasTable('stores') && Schema::hasTable('warehouse_departments')) {
            $stores = DB::table('stores')->whereNull('deleted_at')->get(['id', 'tenant_id']);
            foreach ($stores as $store) {
                $hasDept = DB::table('warehouse_departments')
                    ->where('store_id', $store->id)
                    ->whereNull('deleted_at')
                    ->exists();
                if (! $hasDept) {
                    DB::table('warehouse_departments')->insert([
                        'id' => (string) Str::uuid7(),
                        'tenant_id' => $store->tenant_id,
                        'store_id' => $store->id,
                        'name' => 'Main Warehouse',
                        'counter_name' => 'Main Dispatch',
                        'code' => 'WH1',
                        'zone' => null,
                        'printer_id' => null,
                        'sort_order' => 0,
                        'is_active' => true,
                        'is_default' => true,
                        'accepts_pos' => true,
                        'accepts_online' => true,
                        'settings' => null,
                        'created_at' => now(),
                        'updated_at' => now(),
                    ]);
                }
            }
        }

        RlsHelper::enableRls('warehouse_departments');
        RlsHelper::enableRls('warehouse_department_routes');
    }

    public function down(): void
    {
        RlsHelper::disableRls('warehouse_department_routes');
        RlsHelper::disableRls('warehouse_departments');

        if (Schema::hasTable('counters') && Schema::hasColumn('counters', 'receipt_printer_id')) {
            Schema::table('counters', function (Blueprint $table) {
                $table->dropColumn('receipt_printer_id');
            });
        }

        if (Schema::hasTable('printers')) {
            $cols = array_values(array_filter([
                Schema::hasColumn('printers', 'is_active') ? 'is_active' : null,
                Schema::hasColumn('printers', 'is_default') ? 'is_default' : null,
                Schema::hasColumn('printers', 'is_pos_receipt') ? 'is_pos_receipt' : null,
                Schema::hasColumn('printers', 'last_printed_at') ? 'last_printed_at' : null,
            ]));
            if ($cols !== []) {
                Schema::table('printers', function (Blueprint $table) use ($cols) {
                    $table->dropColumn($cols);
                });
            }
        }

        Schema::dropIfExists('warehouse_department_routes');
        Schema::dropIfExists('warehouse_departments');
    }
};
