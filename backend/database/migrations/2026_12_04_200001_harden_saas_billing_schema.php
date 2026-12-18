<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (Schema::hasTable('billing_invoices')) {
            Schema::table('billing_invoices', function (Blueprint $table) {
                if (! Schema::hasColumn('billing_invoices', 'igst_paise')) {
                    $table->bigInteger('igst_paise')->default(0)->after('sgst_paise');
                }
                if (! Schema::hasColumn('billing_invoices', 'tax_paise')) {
                    $table->bigInteger('tax_paise')->default(0)->after('igst_paise');
                }
                if (! Schema::hasColumn('billing_invoices', 'credit_applied_paise')) {
                    $table->bigInteger('credit_applied_paise')->default(0)->after('tax_paise');
                }
                if (! Schema::hasColumn('billing_invoices', 'refunded_paise')) {
                    $table->bigInteger('refunded_paise')->default(0)->after('total_paise');
                }
                if (! Schema::hasColumn('billing_invoices', 'payment_gateway')) {
                    $table->string('payment_gateway', 40)->nullable()->after('refunded_paise');
                }
                if (! Schema::hasColumn('billing_invoices', 'payment_reference')) {
                    $table->string('payment_reference', 120)->nullable()->after('payment_gateway');
                }
                if (! Schema::hasColumn('billing_invoices', 'utr')) {
                    $table->string('utr', 60)->nullable()->after('payment_reference');
                }
                if (! Schema::hasColumn('billing_invoices', 'issued_at')) {
                    $table->timestamp('issued_at')->nullable()->after('period_end');
                }
                if (! Schema::hasColumn('billing_invoices', 'due_at')) {
                    $table->timestamp('due_at')->nullable()->after('issued_at');
                }
                if (! Schema::hasColumn('billing_invoices', 'paid_at')) {
                    $table->timestamp('paid_at')->nullable()->after('due_at');
                }
                if (! Schema::hasColumn('billing_invoices', 'voided_at')) {
                    $table->timestamp('voided_at')->nullable()->after('paid_at');
                }
                if (! Schema::hasColumn('billing_invoices', 'notes')) {
                    $table->text('notes')->nullable()->after('specimen');
                }
            });

            // Safe backfill for existing invoices
            DB::table('billing_invoices')->orderBy('id')->chunk(200, function ($rows) {
                foreach ($rows as $row) {
                    $tax = (int) ($row->cgst_paise ?? 0) + (int) ($row->sgst_paise ?? 0) + (int) ($row->igst_paise ?? 0);
                    $issued = $row->issued_at ?? $row->created_at ?? $row->period_start ?? now();
                    $due = $row->due_at ?? Carbon::parse($issued)->addDays(7);
                    $paid = $row->paid_at ?? ($row->status === 'paid' ? ($row->updated_at ?? $issued) : null);

                    DB::table('billing_invoices')->where('id', $row->id)->update([
                        'tax_paise' => $tax,
                        'issued_at' => $issued,
                        'due_at' => $due,
                        'paid_at' => $paid,
                    ]);
                }
            });
        }

        if (Schema::hasTable('billing_utrs')) {
            Schema::table('billing_utrs', function (Blueprint $table) {
                if (! Schema::hasColumn('billing_utrs', 'invoice_id')) {
                    $table->uuid('invoice_id')->nullable()->after('tenant_id')->index();
                }
                if (! Schema::hasColumn('billing_utrs', 'status')) {
                    $table->string('status', 30)->default('pending')->after('amount_paise');
                }
                if (! Schema::hasColumn('billing_utrs', 'review_note')) {
                    $table->string('review_note', 255)->nullable()->after('status');
                }
                if (! Schema::hasColumn('billing_utrs', 'reviewed_by')) {
                    $table->uuid('reviewed_by')->nullable()->after('review_note');
                }
                if (! Schema::hasColumn('billing_utrs', 'reviewed_at')) {
                    $table->timestamp('reviewed_at')->nullable()->after('reviewed_by');
                }
                if (! Schema::hasColumn('billing_utrs', 'updated_at')) {
                    $table->timestamp('updated_at')->nullable()->after('created_at');
                }
            });
        }

        if (Schema::hasTable('subscriptions')) {
            Schema::table('subscriptions', function (Blueprint $table) {
                if (! Schema::hasColumn('subscriptions', 'cancel_at_period_end')) {
                    $table->boolean('cancel_at_period_end')->default(false);
                }
                if (! Schema::hasColumn('subscriptions', 'cancelled_at')) {
                    $table->timestamp('cancelled_at')->nullable();
                }
                if (! Schema::hasColumn('subscriptions', 'credit_balance_paise')) {
                    $table->bigInteger('credit_balance_paise')->default(0);
                }
                if (! Schema::hasColumn('subscriptions', 'dunning_attempts')) {
                    $table->integer('dunning_attempts')->default(0);
                }
                if (! Schema::hasColumn('subscriptions', 'last_dunning_at')) {
                    $table->timestamp('last_dunning_at')->nullable();
                }
                if (! Schema::hasColumn('subscriptions', 'last_reminder_at')) {
                    $table->timestamp('last_reminder_at')->nullable();
                }
            });
        }

        if (! Schema::hasTable('billing_reminders')) {
            Schema::create('billing_reminders', function (Blueprint $table) {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id')->index();
                $table->uuid('subscription_id')->nullable()->index();
                $table->uuid('invoice_id')->nullable()->index();
                $table->string('kind', 40);
                $table->string('channel', 20)->default('email');
                $table->string('recipient', 190)->nullable();
                $table->string('status', 30)->default('sent');
                $table->string('detail', 500)->nullable();
                $table->uuid('sent_by')->nullable();
                $table->timestamp('sent_at')->useCurrent();
                $table->timestamps();
            });
        }

        if (! Schema::hasTable('billing_webhook_events')) {
            Schema::create('billing_webhook_events', function (Blueprint $table) {
                $table->uuid('id')->primary();
                $table->string('provider', 40);
                $table->string('event_id', 160);
                $table->string('event_type', 100)->nullable();
                $table->string('status', 30)->default('processed');
                $table->json('payload')->nullable();
                $table->timestamp('processed_at')->useCurrent();
                $table->timestamps();
                $table->unique(['provider', 'event_id']);
            });
        }

        if (! Schema::hasTable('billing_invoice_sequences')) {
            Schema::create('billing_invoice_sequences', function (Blueprint $table) {
                $table->string('prefix', 24)->primary();
                $table->bigInteger('last_number')->default(0);
                $table->timestamp('updated_at')->useCurrent();
            });
        }
    }

    public function down(): void
    {
        Schema::dropIfExists('billing_invoice_sequences');
        Schema::dropIfExists('billing_webhook_events');
        Schema::dropIfExists('billing_reminders');
    }
};
