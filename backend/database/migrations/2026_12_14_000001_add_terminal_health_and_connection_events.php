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
        if (Schema::hasTable('counters')) {
            Schema::table('counters', function (Blueprint $table): void {
                if (! Schema::hasColumn('counters', 'last_seen_at')) {
                    $table->timestamp('last_seen_at')->nullable();
                }
                if (! Schema::hasColumn('counters', 'disconnected_at')) {
                    $table->timestamp('disconnected_at')->nullable();
                }
                if (! Schema::hasColumn('counters', 'disconnected_by')) {
                    $table->string('disconnected_by', 24)->nullable();
                }
                if (! Schema::hasColumn('counters', 'disconnected_by_name')) {
                    $table->string('disconnected_by_name', 120)->nullable();
                }
                if (! Schema::hasColumn('counters', 'app_version')) {
                    $table->string('app_version', 40)->nullable();
                }
                if (! Schema::hasColumn('counters', 'platform')) {
                    $table->string('platform', 32)->nullable();
                }
                if (! Schema::hasColumn('counters', 'ip_address')) {
                    $table->string('ip_address', 64)->nullable();
                }
                if (! Schema::hasColumn('counters', 'printer_online')) {
                    $table->boolean('printer_online')->nullable();
                }
            });
        }

        if (Schema::hasTable('organization_kiosks')) {
            Schema::table('organization_kiosks', function (Blueprint $table): void {
                if (! Schema::hasColumn('organization_kiosks', 'disconnected_at')) {
                    $table->timestamp('disconnected_at')->nullable();
                }
                if (! Schema::hasColumn('organization_kiosks', 'disconnected_by')) {
                    $table->string('disconnected_by', 24)->nullable();
                }
                if (! Schema::hasColumn('organization_kiosks', 'disconnected_by_name')) {
                    $table->string('disconnected_by_name', 120)->nullable();
                }
                if (! Schema::hasColumn('organization_kiosks', 'app_version')) {
                    $table->string('app_version', 40)->nullable();
                }
                if (! Schema::hasColumn('organization_kiosks', 'platform')) {
                    $table->string('platform', 32)->nullable();
                }
                if (! Schema::hasColumn('organization_kiosks', 'ip_address')) {
                    $table->string('ip_address', 64)->nullable();
                }
                if (! Schema::hasColumn('organization_kiosks', 'printer_online')) {
                    $table->boolean('printer_online')->nullable();
                }
            });
        }

        if (! Schema::hasTable('terminal_connection_events')) {
            Schema::create('terminal_connection_events', function (Blueprint $table): void {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id')->index();
                $table->uuid('store_id')->nullable()->index();
                $table->string('terminal_type', 24);
                $table->uuid('terminal_id')->index();
                $table->string('event', 32);
                $table->string('initiated_by', 24);
                $table->string('actor_name', 120)->nullable();
                $table->string('device_name', 120)->nullable();
                $table->string('platform', 32)->nullable();
                $table->string('app_version', 40)->nullable();
                $table->string('ip_address', 64)->nullable();
                $table->string('reason', 255)->nullable();
                $table->json('metadata')->nullable();
                $table->timestamp('created_at')->index();

                $table->index(['tenant_id', 'terminal_id', 'created_at'], 'tce_tenant_terminal_created_idx');
            });

            if (DB::getDriverName() === 'pgsql') {
                RlsHelper::enableRls('terminal_connection_events');
            }
        }
    }

    public function down(): void
    {
        Schema::dropIfExists('terminal_connection_events');

        if (Schema::hasTable('organization_kiosks')) {
            Schema::table('organization_kiosks', function (Blueprint $table): void {
                foreach (['disconnected_at', 'disconnected_by', 'disconnected_by_name', 'app_version', 'platform', 'ip_address', 'printer_online'] as $col) {
                    if (Schema::hasColumn('organization_kiosks', $col)) {
                        $table->dropColumn($col);
                    }
                }
            });
        }

        if (Schema::hasTable('counters')) {
            Schema::table('counters', function (Blueprint $table): void {
                foreach (['last_seen_at', 'disconnected_at', 'disconnected_by', 'disconnected_by_name', 'app_version', 'platform', 'ip_address', 'printer_online'] as $col) {
                    if (Schema::hasColumn('counters', $col)) {
                        $table->dropColumn($col);
                    }
                }
            });
        }
    }
};
