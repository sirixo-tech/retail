<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (Schema::hasTable('purchase_orders')) {
            Schema::table('purchase_orders', function (Blueprint $table): void {
                if (! Schema::hasColumn('purchase_orders', 'lifecycle_stage')) {
                    $table->string('lifecycle_stage', 40)->default('po_created')->index();
                }
                if (! Schema::hasColumn('purchase_orders', 'delivery_qr_token')) {
                    $table->string('delivery_qr_token', 64)->nullable()->unique();
                }
                if (! Schema::hasColumn('purchase_orders', 'delivery_qr_scanned_at')) {
                    $table->timestamp('delivery_qr_scanned_at')->nullable();
                }
                if (! Schema::hasColumn('purchase_orders', 'delivery_qr_scanned_by')) {
                    $table->uuid('delivery_qr_scanned_by')->nullable();
                }
                if (! Schema::hasColumn('purchase_orders', 'grn_accepted_at')) {
                    $table->timestamp('grn_accepted_at')->nullable();
                }
                if (! Schema::hasColumn('purchase_orders', 'payment_clearance_at')) {
                    $table->timestamp('payment_clearance_at')->nullable();
                }
            });

            // Backfill lifecycle_stage for existing purchase_orders
            $orders = DB::table('purchase_orders')->select(['id', 'status', 'quotation_status', 'supplier_stage'])->get();
            foreach ($orders as $o) {
                $stage = 'po_created';
                if (in_array($o->status, ['fully_received', 'closed'], true)) {
                    $stage = 'payment_clearance';
                } elseif ($o->supplier_stage === 'delivered') {
                    $stage = 'order_delivered';
                } elseif ($o->supplier_stage === 'dispatched') {
                    $stage = 'delivery_date_set';
                } elseif (in_array($o->supplier_stage, ['accepted', 'preparing'], true)) {
                    $stage = 'order_confirmed';
                } elseif ($o->quotation_status === 'accepted') {
                    $stage = 'quotation_accepted';
                } elseif ($o->quotation_status === 'submitted' || $o->supplier_stage === 'quoted') {
                    $stage = 'quotation_sent';
                }
                DB::table('purchase_orders')->where('id', $o->id)->update(['lifecycle_stage' => $stage]);
            }
        }

        if (! Schema::hasTable('purchase_order_status_logs')) {
            Schema::create('purchase_order_status_logs', function (Blueprint $table): void {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id')->index();
                $table->uuid('purchase_order_id')->index();
                $table->string('from_stage', 40)->nullable();
                $table->string('to_stage', 40);
                $table->uuid('actor_user_id')->nullable();
                $table->string('actor_role', 30)->default('system');
                $table->text('note')->nullable();
                $table->json('metadata_json')->nullable();
                $table->timestamp('created_at')->useCurrent();
            });
        }
    }

    public function down(): void
    {
        Schema::dropIfExists('purchase_order_status_logs');
        if (Schema::hasTable('purchase_orders')) {
            Schema::table('purchase_orders', function (Blueprint $table): void {
                $cols = [
                    'lifecycle_stage', 'delivery_qr_token', 'delivery_qr_scanned_at',
                    'delivery_qr_scanned_by', 'grn_accepted_at', 'payment_clearance_at',
                ];
                foreach ($cols as $col) {
                    if (Schema::hasColumn('purchase_orders', $col)) {
                        $table->dropColumn($col);
                    }
                }
            });
        }
    }
};
