<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (! Schema::hasTable('support_tickets')) {
            Schema::create('support_tickets', function (Blueprint $table): void {
                $table->uuid('id')->primary();
                $table->string('ticket_number', 32)->unique();
                $table->uuid('tenant_id')->nullable()->index();
                $table->uuid('store_id')->nullable()->index();
                $table->string('source', 20)->default('tenant'); // customer | tenant
                $table->string('handler_level', 20)->default('tenant'); // tenant | platform
                $table->string('category', 64);
                $table->string('sub_category', 120)->nullable();
                $table->string('affected_module', 64)->nullable();
                $table->string('subject', 200);
                $table->text('description');
                $table->string('priority', 20)->default('medium'); // low | medium | high | urgent
                $table->string('status', 24)->default('open'); // open | in_progress | waiting_customer | escalated | resolved | closed
                $table->string('requester_name', 140);
                $table->string('requester_email', 180)->nullable();
                $table->string('requester_phone', 32)->nullable();
                $table->string('order_number', 64)->nullable();
                $table->uuid('created_by_user_id')->nullable()->index();
                $table->uuid('assigned_to_user_id')->nullable()->index();
                $table->timestamp('escalated_at')->nullable();
                $table->uuid('escalated_by_user_id')->nullable();
                $table->text('escalation_reason')->nullable();
                $table->timestamp('resolved_at')->nullable();
                $table->text('resolution_summary')->nullable();
                $table->string('public_tracking_token', 64)->unique();
                $table->json('metadata')->nullable();
                $table->timestamps();
            });
        }

        if (! Schema::hasTable('support_ticket_messages')) {
            Schema::create('support_ticket_messages', function (Blueprint $table): void {
                $table->uuid('id')->primary();
                $table->uuid('ticket_id')->index();
                $table->uuid('tenant_id')->nullable()->index();
                $table->string('sender_type', 20); // customer | tenant | platform | system
                $table->uuid('sender_user_id')->nullable();
                $table->string('sender_name', 140);
                $table->text('body');
                $table->boolean('is_internal_note')->default(false);
                $table->timestamps();

                $table->foreign('ticket_id')
                    ->references('id')
                    ->on('support_tickets')
                    ->onDelete('cascade');
            });
        }

        if (! Schema::hasTable('platform_module_states')) {
            Schema::create('platform_module_states', function (Blueprint $table): void {
                $table->string('module_key', 64)->primary();
                $table->boolean('global_enabled')->default(true);
                $table->uuid('updated_by')->nullable();
                $table->timestamps();
            });
        }

        if (! Schema::hasTable('tenant_module_overrides')) {
            Schema::create('tenant_module_overrides', function (Blueprint $table): void {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id')->index();
                $table->string('module_key', 64);
                $table->boolean('enabled')->default(true);
                $table->uuid('updated_by')->nullable();
                $table->timestamps();

                $table->unique(['tenant_id', 'module_key']);
            });
        }
    }

    public function down(): void
    {
        Schema::dropIfExists('tenant_module_overrides');
        Schema::dropIfExists('platform_module_states');
        Schema::dropIfExists('support_ticket_messages');
        Schema::dropIfExists('support_tickets');
    }
};
