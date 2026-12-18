<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (Schema::hasTable('stores')) {
            Schema::table('stores', function (Blueprint $table): void {
                if (! Schema::hasColumn('stores', 'state_code')) {
                    $table->string('state_code', 2)->nullable();
                }
                if (! Schema::hasColumn('stores', 'is_composition_dealer')) {
                    $table->boolean('is_composition_dealer')->default(false);
                }
                if (! Schema::hasColumn('stores', 'reverse_charge_default')) {
                    $table->boolean('reverse_charge_default')->default(false);
                }
                if (! Schema::hasColumn('stores', 'fssai_number')) {
                    $table->string('fssai_number', 32)->nullable();
                }
                if (! Schema::hasColumn('stores', 'drug_license_number')) {
                    $table->string('drug_license_number', 64)->nullable();
                }
                if (! Schema::hasColumn('stores', 'cin_number')) {
                    $table->string('cin_number', 32)->nullable();
                }
                if (! Schema::hasColumn('stores', 'pan_number')) {
                    $table->string('pan_number', 16)->nullable();
                }
                if (! Schema::hasColumn('stores', 'default_gst_bps')) {
                    $table->integer('default_gst_bps')->default(0);
                }
                if (! Schema::hasColumn('stores', 'eway_bill_threshold_paise')) {
                    $table->bigInteger('eway_bill_threshold_paise')->default(5000000);
                }
                if (! Schema::hasColumn('stores', 'enable_einvoice')) {
                    $table->boolean('enable_einvoice')->default(false);
                }
                if (! Schema::hasColumn('stores', 'tcs_threshold_paise')) {
                    $table->bigInteger('tcs_threshold_paise')->default(500000000);
                }
                if (! Schema::hasColumn('stores', 'tcs_rate_bps')) {
                    $table->integer('tcs_rate_bps')->default(0);
                }
            });

            // Backfill from existing stores.settings['tenant'] JSON
            $stores = DB::table('stores')->select(['id', 'gstin', 'settings'])->get();
            foreach ($stores as $s) {
                $settings = is_string($s->settings) ? json_decode($s->settings, true) : $s->settings;
                $t = is_array($settings['tenant'] ?? null) ? $settings['tenant'] : [];
                if ($t === []) {
                    continue;
                }
                $updates = [];
                if (empty($s->gstin) && ! empty($t['gstin'])) {
                    $updates['gstin'] = strtoupper(trim((string) $t['gstin']));
                }
                if (! empty($t['stateCode'])) {
                    $updates['state_code'] = substr(preg_replace('/\D+/', '', (string) $t['stateCode']) ?? '', 0, 2) ?: null;
                }
                if (! empty($t['fssai'])) {
                    $updates['fssai_number'] = trim((string) $t['fssai']);
                }
                if (! empty($t['pan'])) {
                    $updates['pan_number'] = strtoupper(trim((string) $t['pan']));
                }
                if (! empty($t['cin'])) {
                    $updates['cin_number'] = strtoupper(trim((string) $t['cin']));
                }
                if (! empty($t['drugLicense'])) {
                    $updates['drug_license_number'] = trim((string) $t['drugLicense']);
                }
                if (isset($t['defaultGstPercent']) && is_numeric($t['defaultGstPercent'])) {
                    $updates['default_gst_bps'] = (int) round(((float) $t['defaultGstPercent']) * 100);
                }
                if (! empty($t['taxCalculationMethod'])) {
                    $updates['gst_pricing_mode'] = strtolower((string) $t['taxCalculationMethod']) === 'exclusive' ? 'exclusive' : 'inclusive';
                }
                if ($updates !== []) {
                    DB::table('stores')->where('id', $s->id)->update($updates);
                }
            }
        }
    }

    public function down(): void
    {
        if (Schema::hasTable('stores')) {
            Schema::table('stores', function (Blueprint $table): void {
                // Note: `state_code` was created in 2026_10_19_100000_create_identity_and_tenancy_tables.php, so never drop it here (`DB-48`).
                $cols = [
                    'is_composition_dealer', 'reverse_charge_default',
                    'fssai_number', 'drug_license_number', 'cin_number', 'pan_number',
                    'default_gst_bps', 'eway_bill_threshold_paise', 'enable_einvoice',
                    'tcs_threshold_paise', 'tcs_rate_bps',
                ];
                foreach ($cols as $col) {
                    if (Schema::hasColumn('stores', $col)) {
                        $table->dropColumn($col);
                    }
                }
            });
        }
    }
};
