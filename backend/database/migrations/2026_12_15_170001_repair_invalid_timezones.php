<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * Repairs tenants.timezone / stores.timezone rows that were saved with UI display labels
 * such as "Asia/Kolkata (IST +05:30)" which crash Carbon (dashboard 500 + forced logout loop).
 */
return new class extends Migration
{
    public function up(): void
    {
        foreach (['tenants', 'stores'] as $table) {
            if (! Schema::hasTable($table) || ! Schema::hasColumn($table, 'timezone')) {
                continue;
            }

            DB::table($table)
                ->whereNotNull('timezone')
                ->orderBy('id')
                ->select(['id', 'timezone'])
                ->chunk(500, function ($rows) use ($table): void {
                    foreach ($rows as $row) {
                        $raw = trim((string) $row->timezone);
                        if ($raw === '') {
                            continue;
                        }
                        $iana = rtrim(explode(' ', $raw)[0], ',;()');
                        $valid = $iana !== '' && in_array($iana, DateTimeZone::listIdentifiers(), true);
                        $clean = $valid ? $iana : 'Asia/Kolkata';
                        if ($clean !== $raw) {
                            DB::table($table)->where('id', $row->id)->update(['timezone' => $clean]);
                        }
                    }
                });
        }
    }

    public function down(): void
    {
        // Irreversible data repair.
    }
};
