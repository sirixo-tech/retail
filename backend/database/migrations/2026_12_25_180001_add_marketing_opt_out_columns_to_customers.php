<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (! Schema::hasTable('customers')) {
            return;
        }

        Schema::table('customers', function (Blueprint $table): void {
            if (! Schema::hasColumn('customers', 'marketing_opt_in')) {
                $table->boolean('marketing_opt_in')->default(true);
            }
            if (! Schema::hasColumn('customers', 'unsubscribed_at')) {
                $table->timestamp('unsubscribed_at')->nullable();
            }
            if (! Schema::hasColumn('customers', 'sms_opt_out')) {
                $table->boolean('sms_opt_out')->default(false);
            }
            if (! Schema::hasColumn('customers', 'whatsapp_opt_out')) {
                $table->boolean('whatsapp_opt_out')->default(false);
            }
        });
    }

    public function down(): void
    {
        if (! Schema::hasTable('customers')) {
            return;
        }

        Schema::table('customers', function (Blueprint $table): void {
            foreach (['whatsapp_opt_out', 'sms_opt_out', 'unsubscribed_at', 'marketing_opt_in'] as $col) {
                if (Schema::hasColumn('customers', $col)) {
                    $table->dropColumn($col);
                }
            }
        });
    }
};
