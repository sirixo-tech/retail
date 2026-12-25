<?php

declare(strict_types=1);

use App\Support\Tenancy\RlsHelper;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /**
     * Post-Dec-15 tenant tables that were added to RlsHelper::TENANT_TABLES after the last
     * bulk RLS sweep (`2026_12_15_180001_harden_postgresql_rls_and_unique_constraints.php`),
     * tracked explicitly so `down()` can safely reverse this migration without stripping
     * core RLS policies from pre-existing tables.
     *
     * @var list<string>
     */
    private const NEWLY_HARDENED_TABLES = [
        'tenant_import_jobs',
        'fleet_vehicles',
        'fleet_trips',
        'fleet_trip_stops',
        'fleet_telemetry_logs',
        'fleet_gps_devices',
        'fleet_geofences',
        'fleet_alerts',
        'order_fulfillments',
        'recommendation_rules',
        'customer_deletion_requests',
        'promotions',
        'promotion_redemptions',
        'product_reviews',
        'gift_cards',
        'gift_card_transactions',
        'masked_call_sessions',
        'masked_call_logs',
    ];

    public function up(): void
    {
        if (DB::getDriverName() !== 'pgsql') {
            return;
        }

        // Idempotently enforce PostgreSQL 16 ENABLE + FORCE ROW LEVEL SECURITY across every
        // active table in RlsHelper::TENANT_TABLES that exists and defines a tenant_id column.
        foreach (RlsHelper::TENANT_TABLES as $table) {
            if (! Schema::hasTable($table) || ! Schema::hasColumn($table, 'tenant_id')) {
                continue;
            }

            $allowNullTenant = in_array($table, RlsHelper::NULLABLE_TENANT_TABLES, true);
            RlsHelper::enableRls($table, $allowNullTenant);
        }
    }

    public function down(): void
    {
        if (DB::getDriverName() !== 'pgsql') {
            return;
        }

        foreach (self::NEWLY_HARDENED_TABLES as $table) {
            if (Schema::hasTable($table)) {
                RlsHelper::disableRls($table);
            }
        }
    }
};
