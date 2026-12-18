<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('audit_logs', function (Blueprint $table) {
            if (! Schema::hasColumn('audit_logs', 'module')) {
                $table->string('module', 48)->nullable()->index();
            }
            if (! Schema::hasColumn('audit_logs', 'entity_type')) {
                $table->string('entity_type', 64)->nullable();
            }
            if (! Schema::hasColumn('audit_logs', 'entity_label')) {
                $table->string('entity_label', 160)->nullable();
            }
            if (! Schema::hasColumn('audit_logs', 'before_values')) {
                $table->json('before_values')->nullable();
            }
            if (! Schema::hasColumn('audit_logs', 'after_values')) {
                $table->json('after_values')->nullable();
            }
            if (! Schema::hasColumn('audit_logs', 'status')) {
                $table->string('status', 32)->default('success')->index();
            }
            if (! Schema::hasColumn('audit_logs', 'severity')) {
                $table->string('severity', 16)->default('info')->index();
            }
            if (! Schema::hasColumn('audit_logs', 'ip_address')) {
                $table->string('ip_address', 64)->nullable();
            }
            if (! Schema::hasColumn('audit_logs', 'user_agent')) {
                $table->string('user_agent', 255)->nullable();
            }
            if (! Schema::hasColumn('audit_logs', 'metadata')) {
                $table->json('metadata')->nullable();
            }
            $table->index(['tenant_id', 'module', 'created_at'], 'audit_tenant_module_created_idx');
            $table->index(['tenant_id', 'actor_id', 'created_at'], 'audit_tenant_actor_created_idx');
        });
    }

    public function down(): void
    {
        Schema::table('audit_logs', function (Blueprint $table) {
            $table->dropIndex('audit_tenant_module_created_idx');
            $table->dropIndex('audit_tenant_actor_created_idx');
            foreach (['metadata', 'user_agent', 'ip_address', 'severity', 'status', 'after_values', 'before_values', 'entity_label', 'entity_type', 'module'] as $col) {
                if (Schema::hasColumn('audit_logs', $col)) {
                    $table->dropColumn($col);
                }
            }
        });
    }
};
