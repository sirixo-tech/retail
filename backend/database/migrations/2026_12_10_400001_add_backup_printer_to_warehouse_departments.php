<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (Schema::hasTable('warehouse_departments') && ! Schema::hasColumn('warehouse_departments', 'backup_printer_id')) {
            Schema::table('warehouse_departments', function (Blueprint $table): void {
                $table->uuid('backup_printer_id')->nullable()->after('printer_id');
                $table->index('backup_printer_id', 'wh_depts_backup_printer_idx');
            });
        }
    }

    public function down(): void
    {
        if (Schema::hasTable('warehouse_departments') && Schema::hasColumn('warehouse_departments', 'backup_printer_id')) {
            Schema::table('warehouse_departments', function (Blueprint $table): void {
                $table->dropIndex('wh_depts_backup_printer_idx');
                $table->dropColumn('backup_printer_id');
            });
        }
    }
};
