<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (! Schema::hasTable('printers')) {
            return;
        }

        $legacyMockNames = [
            'Epson TM-T82III Counter #1',
            'TSC TE244 Barcode Roll Printer',
            'HP LaserJet Pro A4',
        ];

        $query = DB::table('printers')
            ->whereIn('name', $legacyMockNames)
            ->whereNull('last_heartbeat_at')
            ->whereNull('last_printed_at');

        $ids = $query->pluck('id')->all();
        if ($ids === []) {
            return;
        }

        if (Schema::hasTable('warehouse_departments') && Schema::hasColumn('warehouse_departments', 'printer_id')) {
            DB::table('warehouse_departments')
                ->whereIn('printer_id', $ids)
                ->update(['printer_id' => null, 'updated_at' => now()]);
        }

        if (Schema::hasTable('print_profiles') && Schema::hasColumn('print_profiles', 'default_printer_id')) {
            DB::table('print_profiles')
                ->whereIn('default_printer_id', $ids)
                ->update(['default_printer_id' => null, 'updated_at' => now()]);
        }

        DB::table('printers')->whereIn('id', $ids)->delete();
    }

    public function down(): void
    {
        // Legacy mock data removal is intentionally irreversible.
    }
};
