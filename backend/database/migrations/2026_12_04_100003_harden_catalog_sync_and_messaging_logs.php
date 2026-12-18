<?php

use App\Modules\Catalog\Models\ExternalSource;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (! Schema::hasTable('catalog_sync_runs')) {
            Schema::create('catalog_sync_runs', function (Blueprint $table) {
                $table->uuid('id')->primary();
                $table->string('provider', 50)->index();
                $table->string('trigger', 30)->default('scheduled'); // scheduled|manual|webhook
                $table->string('status', 24)->default('running'); // running|completed|failed
                $table->integer('pages_fetched')->default(0);
                $table->integer('items_created')->default(0);
                $table->integer('items_updated')->default(0);
                $table->integer('items_failed')->default(0);
                $table->integer('cursor_page')->default(1);
                $table->text('error_message')->nullable();
                $table->timestamp('started_at')->useCurrent();
                $table->timestamp('finished_at')->nullable();

                $table->index(['provider', 'started_at']);
            });
        }

        try {
            $extTable = (new ExternalSource)->getTable();
            if (Schema::hasTable($extTable) && ! Schema::hasColumn($extTable, 'last_cursor_page')) {
                Schema::table($extTable, function (Blueprint $table) {
                    $table->integer('last_cursor_page')->default(1);
                });
            }
        } catch (Throwable) {
        }

        if (Schema::hasTable('notification_logs')) {
            Schema::table('notification_logs', function (Blueprint $table) {
                if (! Schema::hasColumn('notification_logs', 'store_id')) {
                    $table->uuid('store_id')->nullable()->index();
                }
                if (! Schema::hasColumn('notification_logs', 'provider')) {
                    $table->string('provider', 40)->nullable();
                }
                if (! Schema::hasColumn('notification_logs', 'recipient')) {
                    $table->string('recipient', 190)->nullable()->index();
                }
                if (! Schema::hasColumn('notification_logs', 'provider_message_id')) {
                    $table->string('provider_message_id', 160)->nullable()->index();
                }
                if (! Schema::hasColumn('notification_logs', 'delivery_status')) {
                    $table->string('delivery_status', 30)->default('sent')->index();
                }
                if (! Schema::hasColumn('notification_logs', 'error_code')) {
                    $table->string('error_code', 60)->nullable();
                }
                if (! Schema::hasColumn('notification_logs', 'error_message')) {
                    $table->text('error_message')->nullable();
                }
                if (! Schema::hasColumn('notification_logs', 'meta_json')) {
                    $table->json('meta_json')->nullable();
                }
                if (! Schema::hasColumn('notification_logs', 'delivered_at')) {
                    $table->timestamp('delivered_at')->nullable();
                }
                if (! Schema::hasColumn('notification_logs', 'read_at')) {
                    $table->timestamp('read_at')->nullable();
                }
            });
        }

        if (! Schema::hasTable('email_suppressions')) {
            Schema::create('email_suppressions', function (Blueprint $table) {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id')->index();
                $table->string('email', 190);
                $table->string('reason', 30)->default('bounce'); // bounce|complaint|unsubscribe
                $table->string('source_event', 120)->nullable();
                $table->timestamp('created_at')->useCurrent();

                $table->unique(['tenant_id', 'email']);
            });
        }
    }

    public function down(): void
    {
        Schema::dropIfExists('email_suppressions');
        Schema::dropIfExists('catalog_sync_runs');
    }
};
