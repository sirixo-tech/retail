<?php

namespace App\Support\Tenancy;

use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

class RlsHelper
{
    /**
     * List of tenant-scoped tables requiring PostgreSQL Row-Level Security.
     */
    public const TENANT_TABLES = [
        'stores',
        'store_items',
        'store_item_barcodes',
        'sales',
        'sale_lines',
        'orders',
        'order_fulfillments',
        'order_lines',
        'customers',
        'customer_addresses',
        'customer_sessions',
        'customer_favourites',
        'customer_feedback',
        'customer_segments',
        'staff_profiles',
        'attendance_punches',
        'shifts',
        'shift_cash_movements',
        'pos_holds',
        'pos_quick_keys',
        'counters',
        'printers',
        'print_jobs',
        'print_profiles',
        'pairing_sessions',
        'document_templates',
        'coupons',
        'coupon_redemptions',
        'payments',
        'payment_gateways',
        'subscriptions',
        'billing_invoices',
        'billing_utrs',
        'purchase_orders',
        'purchase_returns',
        'suppliers',
        'supplier_ledger_entries',
        'supplier_payments',
        'stock_counts',
        'stock_ledger_entries',
        'stock_reservations',
        'stock_transfers',
        'delivery_zones',
        'deliveries',
        'api_keys',
        'webhook_endpoints',
        'notification_logs',
        'audit_logs',
        'daily_store_metrics',
        'saved_reports',
        'report_schedules',
        'loyalty_entries',
        'khata_entries',
        'sale_credit_notes',
        'tenant_brands',
        'tenant_categories',
        'tenant_units',
        'tenant_feature_overrides',
        'tenant_provision_steps',
        'invoice_series',
        'catalog_subscriptions',
        'e_invoices',
        'stock_alerts',
        'stock_batches',
        'warehouse_departments',
        'warehouse_department_routes',
        'legal_entities',
        'goods_receipts',
        'warehouse_bins',
        'warehouse_bin_balances',
        'putaway_movements',
        'stock_condition_buckets',
        'purchase_requisitions',
        'purchase_requisition_lines',
        'supplier_quotations',
        'supplier_quotation_lines',
        'approval_requests',
        'warehouse_checklists',
        'supplier_products',
        'hrm_companies',
        'hrm_departments',
        'hrm_designations',
        'hrm_office_shifts',
        'hrm_employees',
        'hrm_leave_types',
        'hrm_leave_requests',
        'hrm_holidays',
        'hrm_payrolls',
        'hrm_contracts',
        'support_tickets',
        'support_ticket_messages',
        'tenant_module_overrides',
        'tenant_business_feature_overrides',
        'customer_portal_payments',
        'order_returns',
        'order_return_lines',
        'accounting_postings',
        'ai_bulk_jobs',
        'ai_generated_media',
        'ai_report_runs',
        'ai_saved_reports',
        'ai_usage_logs',
        'billing_reminders',
        'cms_pages',
        'daily_order_numbers',
        'daily_token_numbers',
        'delivery_messages',
        'delivery_partner_settings',
        'delivery_time_slots',
        'delivery_slot_exceptions',
        'email_suppressions',
        'expense_categories',
        'expenses',
        'franchise_maintenance_logs',
        'franchise_payments',
        'franchise_plans',
        'franchises',
        'integration_logs',
        'marketing_campaigns',
        'marketing_segments',
        'marketing_templates',
        'offline_sales',
        'opening_stock_imports',
        'opening_stock_import_rows',
        'price_lists',
        'product_license_keys',
        'purchase_order_status_logs',
        'purchase_rfq_suppliers',
        'purchase_rfqs',
        'push_campaigns',
        'push_device_tokens',
        'rider_earnings_ledger',
        'selfx_hardware_orders',
        'size_guides',
        'storefronts',
        'supplier_invoices',
        'supplier_return_replacements',
        'tenant_integrations',
        'time_slots',
        'warehouse_locations',
        'warehouse_store_links',
        'organization_locations',
        'organization_banners',
        'organization_kiosks',
        'organization_kiosk_slides',
        'terminal_connection_events',
        'roles',
        'model_has_roles',
        'billing_payment_links',
        'idempotency_keys',
        'impersonation_tickets',
        'marketing_automations',
        'marketing_automation_logs',
        'marketing_campaign_recipients',
        'tenant_import_jobs',
        'fleet_vehicles',
        'fleet_trips',
        'fleet_trip_stops',
        'fleet_telemetry_logs',
        'fleet_gps_devices',
        'fleet_geofences',
        'fleet_alerts',
        'recommendation_rules',
        'customer_deletion_requests',
        'promotions',
        'promotion_redemptions',
        'masked_call_sessions',
        'masked_call_logs',
        'product_reviews',
        'gift_cards',
        'gift_card_transactions',
        'in_app_notifications',
    ];

    /**
     * Pre-authentication tables carrying a nullable/contextual tenant_id that MUST NOT
     * have PostgreSQL FORCE RLS enabled, because login/OTP verification and session
     * resolution query them before app.current_tenant_id is bound.
     *
     * @see 2026_12_19_140001_disable_rls_on_pre_auth_tables.php
     */
    public const PRE_AUTH_EXCLUDED_TABLES = [
        'sessions',
        'phone_otps',
        'portal_otp_codes',
    ];

    /**
     * Tables that can have tenant_id IS NULL for shared / global platform reference records.
     */
    public const NULLABLE_TENANT_TABLES = [
        'document_templates',
        'audit_logs',
        'cms_pages',
        'roles',
        'model_has_roles',
        'support_tickets',
        'support_ticket_messages',
        'ai_usage_logs',
        'email_suppressions',
        'push_campaigns',
        'push_device_tokens',
        'idempotency_keys',
    ];

    public static function enableRls(string $table, bool $allowNullTenant = false): void
    {
        if (DB::getDriverName() !== 'pgsql') {
            return;
        }

        if (! Schema::hasTable($table) || ! Schema::hasColumn($table, 'tenant_id')) {
            return;
        }

        DB::statement("ALTER TABLE \"{$table}\" ENABLE ROW LEVEL SECURITY;");
        DB::statement("ALTER TABLE \"{$table}\" FORCE ROW LEVEL SECURITY;");
        DB::statement("DROP POLICY IF EXISTS tenant_isolation_policy ON \"{$table}\";");
        DB::statement("DROP POLICY IF EXISTS tenant_isolation_select_policy ON \"{$table}\";");
        DB::statement("DROP POLICY IF EXISTS tenant_isolation_insert_policy ON \"{$table}\";");
        DB::statement("DROP POLICY IF EXISTS tenant_isolation_update_policy ON \"{$table}\";");
        DB::statement("DROP POLICY IF EXISTS tenant_isolation_delete_policy ON \"{$table}\";");

        $strictCondition = "NULLIF(current_setting('app.bypass_rls', true), 'off') = 'on' "
                         ."OR \"tenant_id\" = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid";

        if ($allowNullTenant) {
            $selectCondition = $strictCondition.' OR "tenant_id" IS NULL';

            DB::statement("
                CREATE POLICY tenant_isolation_select_policy ON \"{$table}\"
                FOR SELECT
                USING ({$selectCondition});
            ");
            DB::statement("
                CREATE POLICY tenant_isolation_insert_policy ON \"{$table}\"
                FOR INSERT
                WITH CHECK ({$strictCondition});
            ");
            DB::statement("
                CREATE POLICY tenant_isolation_update_policy ON \"{$table}\"
                FOR UPDATE
                USING ({$strictCondition})
                WITH CHECK ({$strictCondition});
            ");
            DB::statement("
                CREATE POLICY tenant_isolation_delete_policy ON \"{$table}\"
                FOR DELETE
                USING ({$strictCondition});
            ");
        } else {
            DB::statement("
                CREATE POLICY tenant_isolation_policy ON \"{$table}\"
                FOR ALL
                USING ({$strictCondition})
                WITH CHECK ({$strictCondition});
            ");
        }
    }

    public static function disableRls(string $table): void
    {
        if (DB::getDriverName() !== 'pgsql') {
            return;
        }

        if (! Schema::hasTable($table)) {
            return;
        }

        DB::statement("DROP POLICY IF EXISTS tenant_isolation_policy ON \"{$table}\";");
        DB::statement("DROP POLICY IF EXISTS tenant_isolation_select_policy ON \"{$table}\";");
        DB::statement("DROP POLICY IF EXISTS tenant_isolation_insert_policy ON \"{$table}\";");
        DB::statement("DROP POLICY IF EXISTS tenant_isolation_update_policy ON \"{$table}\";");
        DB::statement("DROP POLICY IF EXISTS tenant_isolation_delete_policy ON \"{$table}\";");
        DB::statement("ALTER TABLE \"{$table}\" DISABLE ROW LEVEL SECURITY;");
    }

    public static function enableAll(): void
    {
        foreach (self::TENANT_TABLES as $table) {
            $allowNull = in_array($table, self::NULLABLE_TENANT_TABLES, true);
            self::enableRls($table, $allowNull);
        }
    }

    public static function disableAll(): void
    {
        foreach (self::TENANT_TABLES as $table) {
            self::disableRls($table);
        }
    }
}
