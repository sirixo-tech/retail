<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (Schema::hasTable('marketing_campaigns')) {
            Schema::table('marketing_campaigns', function (Blueprint $table): void {
                if (! Schema::hasColumn('marketing_campaigns', 'coupon_id')) {
                    $table->uuid('coupon_id')->nullable()->after('template_id');
                }
                if (! Schema::hasColumn('marketing_campaigns', 'coupon_code')) {
                    $table->string('coupon_code', 40)->nullable()->after('coupon_id');
                }
                if (! Schema::hasColumn('marketing_campaigns', 'dlt_template_id')) {
                    $table->string('dlt_template_id', 80)->nullable()->after('coupon_code');
                }
                if (! Schema::hasColumn('marketing_campaigns', 'queued_at')) {
                    $table->timestamp('queued_at')->nullable()->after('scheduled_at');
                }
            });
        }

        if (! Schema::hasTable('marketing_campaign_recipients')) {
            Schema::create('marketing_campaign_recipients', function (Blueprint $table): void {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id');
                $table->uuid('campaign_id');
                $table->uuid('customer_id')->nullable();
                $table->string('recipient_name', 160)->nullable();
                $table->string('channel', 24);
                $table->string('destination', 160);
                $table->string('status', 24)->default('queued'); // queued | sent | failed | clicked | converted
                $table->string('error_message', 255)->nullable();
                $table->string('tracking_token', 40)->unique();
                $table->timestamp('sent_at')->nullable();
                $table->timestamp('clicked_at')->nullable();
                $table->uuid('converted_order_id')->nullable();
                $table->bigInteger('revenue_paise')->default(0);
                $table->timestamps();

                $table->index(['tenant_id', 'campaign_id', 'status'], 'mcr_tenant_camp_status_idx');
                $table->index(['tenant_id', 'destination', 'sent_at'], 'mcr_tenant_dest_sent_idx');
                $table->index(['tenant_id', 'converted_order_id'], 'mcr_tenant_conv_order_idx');
            });
        }

        if (! Schema::hasTable('marketing_automations')) {
            Schema::create('marketing_automations', function (Blueprint $table): void {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id');
                $table->string('trigger_key', 48); // welcome_new_customer | winback_30d | post_purchase_thank_you
                $table->string('name', 140);
                $table->string('channel', 24)->default('whatsapp'); // sms | whatsapp | email
                $table->boolean('is_enabled')->default(false);
                $table->integer('delay_hours')->default(0);
                $table->integer('inactivity_days')->default(30);
                $table->uuid('coupon_id')->nullable();
                $table->string('coupon_code', 40)->nullable();
                $table->string('subject', 200)->nullable();
                $table->text('message_body');
                $table->integer('sent_count')->default(0);
                $table->timestamp('last_run_at')->nullable();
                $table->timestamps();

                $table->unique(['tenant_id', 'trigger_key'], 'ma_tenant_trigger_uniq');
            });
        }

        if (! Schema::hasTable('marketing_automation_logs')) {
            Schema::create('marketing_automation_logs', function (Blueprint $table): void {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id');
                $table->uuid('automation_id');
                $table->uuid('customer_id')->nullable();
                $table->string('destination', 160);
                $table->string('reference_key', 80); // e.g., customer_id or order_id or Y-m bucket
                $table->string('status', 24)->default('sent');
                $table->timestamp('created_at')->useCurrent();

                $table->unique(['tenant_id', 'automation_id', 'reference_key'], 'mal_tenant_auto_ref_uniq');
            });
        }

        if (Schema::hasTable('loyalty_entries')) {
            Schema::table('loyalty_entries', function (Blueprint $table): void {
                if (! Schema::hasColumn('loyalty_entries', 'note')) {
                    $table->string('note', 255)->nullable();
                }
                if (! Schema::hasColumn('loyalty_entries', 'actor_user_id')) {
                    $table->uuid('actor_user_id')->nullable();
                }
                if (! Schema::hasColumn('loyalty_entries', 'channel')) {
                    $table->string('channel', 24)->nullable();
                }
                if (! Schema::hasColumn('loyalty_entries', 'expires_at')) {
                    $table->timestamp('expires_at')->nullable();
                }
            });
        }

        if (DB::getDriverName() === 'pgsql') {
            foreach (['marketing_campaign_recipients', 'marketing_automations', 'marketing_automation_logs'] as $tbl) {
                if (Schema::hasTable($tbl)) {
                    DB::statement("ALTER TABLE \"{$tbl}\" ENABLE ROW LEVEL SECURITY");
                    DB::statement("ALTER TABLE \"{$tbl}\" FORCE ROW LEVEL SECURITY");
                    DB::statement("DROP POLICY IF EXISTS tenant_isolation_policy ON \"{$tbl}\"");
                    DB::statement(
                        "CREATE POLICY tenant_isolation_policy ON \"{$tbl}\" USING ("
                        ."current_setting('app.bypass_rls', true) = 'on' "
                        ."OR (NULLIF(current_setting('app.current_tenant_id', true), '') IS NOT NULL "
                        ."AND tenant_id::text = current_setting('app.current_tenant_id', true))"
                        .') WITH CHECK ('
                        ."current_setting('app.bypass_rls', true) = 'on' "
                        ."OR (NULLIF(current_setting('app.current_tenant_id', true), '') IS NOT NULL "
                        ."AND tenant_id::text = current_setting('app.current_tenant_id', true))"
                        .')'
                    );
                }
            }
        }
    }

    public function down(): void
    {
        Schema::dropIfExists('marketing_automation_logs');
        Schema::dropIfExists('marketing_automations');
        Schema::dropIfExists('marketing_campaign_recipients');

        if (Schema::hasTable('marketing_campaigns')) {
            Schema::table('marketing_campaigns', function (Blueprint $table): void {
                foreach (['coupon_id', 'coupon_code', 'dlt_template_id', 'queued_at'] as $col) {
                    if (Schema::hasColumn('marketing_campaigns', $col)) {
                        $table->dropColumn($col);
                    }
                }
            });
        }

        if (Schema::hasTable('loyalty_entries')) {
            Schema::table('loyalty_entries', function (Blueprint $table): void {
                foreach (['note', 'actor_user_id', 'channel', 'expires_at'] as $col) {
                    if (Schema::hasColumn('loyalty_entries', $col)) {
                        $table->dropColumn($col);
                    }
                }
            });
        }
    }
};
