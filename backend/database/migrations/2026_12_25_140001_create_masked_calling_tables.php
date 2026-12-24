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
        if (! Schema::hasTable('masked_call_sessions')) {
            Schema::create('masked_call_sessions', function (Blueprint $table): void {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id')->index();
                $table->uuid('store_id')->nullable();
                $table->uuid('order_id')->index();
                $table->string('provider', 32);
                $table->string('virtual_number', 32)->nullable();
                $table->string('caller_role', 16);
                $table->string('customer_phone_e164', 32)->nullable();
                $table->string('driver_phone_e164', 32)->nullable();
                $table->string('status', 24)->default('active');
                $table->timestamp('expires_at')->nullable();
                $table->timestamp('ended_at')->nullable();
                $table->timestamps();

                $table->index(['tenant_id', 'order_id', 'status'], 'mcs_tenant_order_status_idx');
                $table->index(['virtual_number', 'status', 'expires_at'], 'mcs_vnum_status_exp_idx');
            });
        }

        if (! Schema::hasTable('masked_call_logs')) {
            Schema::create('masked_call_logs', function (Blueprint $table): void {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id')->index();
                $table->uuid('store_id')->nullable();
                $table->uuid('order_id')->index();
                $table->uuid('session_id')->nullable();
                $table->string('provider', 32);
                $table->string('provider_call_sid', 128)->nullable()->index();
                $table->string('direction', 32);
                $table->string('caller_role', 16);
                $table->string('callee_role', 16);
                $table->string('virtual_number', 32)->nullable();
                $table->string('status', 24)->default('initiated');
                $table->unsignedInteger('duration_seconds')->default(0);
                $table->text('recording_url')->nullable();
                $table->timestamp('started_at')->nullable();
                $table->timestamp('ended_at')->nullable();
                $table->timestamps();

                $table->index(['tenant_id', 'order_id', 'created_at'], 'mcl_tenant_order_created_idx');
                $table->index(['provider', 'provider_call_sid'], 'mcl_provider_sid_idx');
            });
        }

        if (DB::getDriverName() === 'pgsql') {
            RlsHelper::enableRls('masked_call_sessions');
            RlsHelper::enableRls('masked_call_logs');
        }
    }

    public function down(): void
    {
        if (DB::getDriverName() === 'pgsql') {
            RlsHelper::disableRls('masked_call_logs');
            RlsHelper::disableRls('masked_call_sessions');
        }

        Schema::dropIfExists('masked_call_logs');
        Schema::dropIfExists('masked_call_sessions');
    }
};
