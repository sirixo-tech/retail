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
        if (! Schema::hasTable('customer_deletion_requests')) {
            Schema::create('customer_deletion_requests', function (Blueprint $table): void {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id')->index('cdr_tenant_id_idx');
                $table->uuid('customer_id')->index('cdr_customer_id_idx');
                // customer_portal | storefront_account | user_app
                $table->string('requested_via', 32)->default('customer_portal');
                $table->text('reason')->nullable();
                // pending | completed | rejected | cancelled
                $table->string('status', 24)->default('pending');
                $table->json('blockers_snapshot')->nullable();
                $table->uuid('reviewed_by')->nullable();
                $table->text('review_notes')->nullable();
                $table->timestamp('requested_at')->useCurrent();
                $table->timestamp('reviewed_at')->nullable();
                $table->timestamp('completed_at')->nullable();
                $table->timestamps();

                $table->index(['tenant_id', 'status', 'requested_at'], 'cdr_tenant_status_req_idx');
                $table->index(['tenant_id', 'customer_id', 'status'], 'cdr_tenant_customer_status_idx');
            });
        }

        if (Schema::hasTable('customer_portal_payments') && ! Schema::hasColumn('customer_portal_payments', 'note')) {
            Schema::table('customer_portal_payments', function (Blueprint $table): void {
                $table->string('note', 255)->nullable()->after('status');
            });
        }

        if (DB::getDriverName() === 'pgsql' && Schema::hasTable('customer_deletion_requests')) {
            RlsHelper::enableRls('customer_deletion_requests');
        }
    }

    public function down(): void
    {
        if (Schema::hasTable('customer_portal_payments') && Schema::hasColumn('customer_portal_payments', 'note')) {
            Schema::table('customer_portal_payments', function (Blueprint $table): void {
                $table->dropColumn('note');
            });
        }

        Schema::dropIfExists('customer_deletion_requests');
    }
};
