<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

return new class extends Migration
{
    public function up(): void
    {
        $keys = [
            ['module.kiosk', 'Self-ordering kiosk', 'boolean', true],
            ['module.kitchen', 'Kitchen display', 'boolean', true],
        ];

        foreach ($keys as [$key, $name, $type, $public]) {
            if (DB::table('features')->where('key', $key)->exists()) {
                continue;
            }
            DB::table('features')->insert([
                'id' => (string) Str::uuid7(),
                'key' => $key,
                'name' => $name,
                'value_type' => $type,
                'show_on_pricing' => $public,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }

        $featureIds = DB::table('features')->whereIn('key', ['module.kiosk', 'module.kitchen'])->pluck('id', 'key');
        $plans = DB::table('plans')->whereNull('deleted_at')->pluck('id');
        foreach ($plans as $planId) {
            foreach ($featureIds as $featureId) {
                $exists = DB::table('plan_features')->where('plan_id', $planId)->where('feature_id', $featureId)->exists();
                if ($exists) {
                    continue;
                }
                DB::table('plan_features')->insert([
                    'id' => (string) Str::uuid7(),
                    'plan_id' => $planId,
                    'feature_id' => $featureId,
                    'value' => 0,
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);
            }
        }
    }

    public function down(): void
    {
        $ids = DB::table('features')->whereIn('key', ['module.kiosk', 'module.kitchen'])->pluck('id');
        DB::table('plan_features')->whereIn('feature_id', $ids)->delete();
        DB::table('features')->whereIn('id', $ids)->delete();
    }
};
