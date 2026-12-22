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
        if (Schema::hasTable('push_device_tokens')) {
            Schema::table('push_device_tokens', function (Blueprint $table): void {
                if (! Schema::hasColumn('push_device_tokens', 'store_id')) {
                    $table->uuid('store_id')->nullable()->index('pdt_store_id_idx');
                }
                if (! Schema::hasColumn('push_device_tokens', 'app_type')) {
                    $table->string('app_type', 32)->nullable()->index('pdt_app_type_idx');
                }
            });
        }

        if (Schema::hasTable('push_campaigns')) {
            Schema::table('push_campaigns', function (Blueprint $table): void {
                if (! Schema::hasColumn('push_campaigns', 'tenant_id')) {
                    $table->uuid('tenant_id')->nullable()->index('pc_tenant_id_idx');
                }
                if (! Schema::hasColumn('push_campaigns', 'audience')) {
                    $table->string('audience', 32)->nullable();
                }
                if (! Schema::hasColumn('push_campaigns', 'image_url')) {
                    $table->string('image_url', 500)->nullable();
                }
                if (! Schema::hasColumn('push_campaigns', 'deep_link')) {
                    $table->string('deep_link', 500)->nullable();
                }
            });

            if (DB::getDriverName() === 'pgsql') {
                RlsHelper::enableRls('push_campaigns', true);
            }
        }
    }

    public function down(): void
    {
        if (Schema::hasTable('push_campaigns')) {
            if (DB::getDriverName() === 'pgsql') {
                RlsHelper::disableRls('push_campaigns');
            }
            Schema::table('push_campaigns', function (Blueprint $table): void {
                foreach (['deep_link', 'image_url', 'audience', 'tenant_id'] as $col) {
                    if (Schema::hasColumn('push_campaigns', $col)) {
                        $table->dropColumn($col);
                    }
                }
            });
        }

        if (Schema::hasTable('push_device_tokens')) {
            Schema::table('push_device_tokens', function (Blueprint $table): void {
                foreach (['app_type', 'store_id'] as $col) {
                    if (Schema::hasColumn('push_device_tokens', $col)) {
                        $table->dropColumn($col);
                    }
                }
            });
        }
    }
};
