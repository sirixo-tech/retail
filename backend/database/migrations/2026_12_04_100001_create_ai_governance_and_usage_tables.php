<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (! Schema::hasTable('ai_usage_logs')) {
            Schema::create('ai_usage_logs', function (Blueprint $table) {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id')->nullable()->index();
                $table->uuid('user_id')->nullable()->index();
                $table->string('feature', 60)->index();
                $table->string('provider', 30)->index();
                $table->string('model', 100)->nullable();
                $table->integer('input_tokens')->default(0);
                $table->integer('output_tokens')->default(0);
                $table->integer('credits_charged')->default(0);
                $table->decimal('estimated_cost_usd', 10, 6)->default(0);
                $table->integer('latency_ms')->default(0);
                $table->string('status', 24)->default('ok'); // ok|fallback|error|blocked
                $table->string('error_code', 80)->nullable();
                $table->timestamp('created_at')->useCurrent()->index();

                $table->index(['tenant_id', 'created_at']);
                $table->index(['feature', 'created_at']);
            });
        }

        if (! Schema::hasTable('ai_report_runs')) {
            Schema::create('ai_report_runs', function (Blueprint $table) {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id')->index();
                $table->uuid('user_id')->nullable();
                $table->uuid('store_id')->nullable();
                $table->text('question');
                $table->string('intent', 60)->nullable();
                $table->json('query_plan_json')->nullable();
                $table->integer('row_count')->default(0);
                $table->integer('latency_ms')->default(0);
                $table->string('status', 24)->default('ok'); // ok|out_of_scope|error
                $table->timestamp('created_at')->useCurrent()->index();

                $table->index(['tenant_id', 'created_at']);
            });
        }

        if (! Schema::hasTable('ai_saved_reports')) {
            Schema::create('ai_saved_reports', function (Blueprint $table) {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id')->index();
                $table->uuid('user_id')->nullable();
                $table->string('title', 160);
                $table->text('question');
                $table->uuid('store_id')->nullable();
                $table->timestamp('last_run_at')->nullable();
                $table->timestamps();

                $table->index(['tenant_id', 'created_at']);
            });
        }

        if (! Schema::hasTable('ai_generated_media')) {
            Schema::create('ai_generated_media', function (Blueprint $table) {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id')->index();
                $table->string('entity_type', 30); // product|category|subcategory|brand
                $table->uuid('entity_id')->nullable()->index();
                $table->text('prompt');
                $table->string('style_preset', 40)->default('clean_catalog');
                $table->string('provider', 30)->nullable();
                $table->string('model', 100)->nullable();
                $table->text('temp_path')->nullable();
                $table->text('applied_url')->nullable();
                $table->string('status', 24)->default('preview'); // preview|applied|rejected|failed
                $table->integer('credits_charged')->default(0);
                $table->uuid('created_by')->nullable();
                $table->timestamps();

                $table->index(['tenant_id', 'entity_type', 'created_at']);
            });
        }

        if (! Schema::hasTable('ai_bulk_jobs')) {
            Schema::create('ai_bulk_jobs', function (Blueprint $table) {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id')->index();
                $table->uuid('user_id')->nullable();
                $table->string('job_type', 50);
                $table->integer('total_items')->default(0);
                $table->integer('processed_items')->default(0);
                $table->integer('failed_items')->default(0);
                $table->string('status', 24)->default('queued'); // queued|running|completed|failed
                $table->json('errors_json')->nullable();
                $table->timestamps();
                $table->timestamp('completed_at')->nullable();

                $table->index(['tenant_id', 'created_at']);
            });
        }
    }

    public function down(): void
    {
        Schema::dropIfExists('ai_bulk_jobs');
        Schema::dropIfExists('ai_generated_media');
        Schema::dropIfExists('ai_saved_reports');
        Schema::dropIfExists('ai_report_runs');
        Schema::dropIfExists('ai_usage_logs');
    }
};
