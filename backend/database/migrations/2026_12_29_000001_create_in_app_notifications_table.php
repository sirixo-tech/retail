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
        if (! Schema::hasTable('in_app_notifications')) {
            Schema::create('in_app_notifications', function (Blueprint $table): void {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id')->index();
                $table->uuid('store_id')->nullable();
                $table->uuid('recipient_user_id')->nullable();
                $table->uuid('recipient_supplier_id')->nullable();
                $table->string('audience', 24)->default('staff');
                $table->string('category', 32)->default('system');
                $table->string('event_key', 80);
                $table->string('title', 180);
                $table->text('body')->nullable();
                $table->string('action_url', 255)->nullable();
                $table->json('meta_json')->nullable();
                $table->timestamp('read_at')->nullable();
                $table->timestamps();

                $table->index(['tenant_id', 'audience', 'read_at', 'created_at'], 'ian_tenant_audience_read_created_idx');
                $table->index(['tenant_id', 'recipient_supplier_id', 'read_at', 'created_at'], 'ian_tenant_supplier_read_created_idx');
                $table->index(['tenant_id', 'recipient_user_id', 'read_at', 'created_at'], 'ian_tenant_user_read_created_idx');
            });
        }

        if (DB::getDriverName() === 'pgsql') {
            RlsHelper::enableRls('in_app_notifications');
        }
    }

    public function down(): void
    {
        if (DB::getDriverName() === 'pgsql') {
            RlsHelper::disableRls('in_app_notifications');
        }

        Schema::dropIfExists('in_app_notifications');
    }
};
