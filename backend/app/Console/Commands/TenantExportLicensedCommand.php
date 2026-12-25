<?php

namespace App\Console\Commands;

use App\Modules\Catalog\Models\Brand as CatalogBrand;
use App\Modules\Catalog\Models\Category as CatalogCategory;
use App\Modules\Catalog\Models\Identifier as CatalogIdentifier;
use App\Modules\Catalog\Models\Product as CatalogProduct;
use App\Modules\Catalog\Models\TaxClass as CatalogTaxClass;
use App\Modules\Tenancy\Models\Tenant;
use App\Support\Tenancy\RlsHelper;
use App\Support\Tenancy\TenantContext;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;

/**
 * SaaS -> Licensed Edition Tenant Exporter (W7.2 — Option A).
 *
 * Exports 100% of one SaaS tenant's relational records in topological FK order
 * by dynamically discovering all tables in `RlsHelper::TENANT_TABLES` plus
 * tenant-owned child tables, core non-tenant lookup tables, and referenced shared
 * catalog records (`tax_classes`, `brands`, `categories`, `products`, `identifiers`),
 * alongside an integrity verification manifest (`table_counts`, exact
 * `stock_ledger_net_qty`, `stock_balance_on_hand`, `sales_total_paise`, and `sha256`).
 */
class TenantExportLicensedCommand extends Command
{
    protected $signature = 'tenant:export-licensed
        {tenant : Tenant slug or UUID}
        {--output= : Destination JSON archive path (defaults to storage/app/exports/<slug>-licensed.json)}';

    protected $description = 'Export a single SaaS tenant dataset with stock-ledger & row-count integrity manifest for Licensed Edition import';

    /**
     * Core non-tenant lookup tables needed so a fresh Licensed Edition database
     * satisfies FKs on `subscriptions`, `tenant_feature_overrides`, hardware orders, and localization.
     *
     * @var list<string>
     */
    public const CORE_LOOKUP_TABLES = [
        'plans',
        'features',
        'plan_features',
        'plan_prices',
        'platform_currencies',
        'platform_languages',
        'selfx_hardware_products',
    ];

    /**
     * Topological FK anchor order (parents strictly before children).
     * Any additional table in `RlsHelper::TENANT_TABLES` is dynamically appended in `discoverExportTables()`.
     *
     * @var list<string>
     */
    public const EXPORT_TABLES = [
        'legal_entities',
        'stores',
        'roles',
        'model_has_roles',
        'staff_profiles',
        'attendance_punches',
        'two_factor_recovery_codes',
        'subscriptions',
        'billing_invoices',
        'billing_utrs',
        'billing_reminders',
        'billing_payment_links',
        'tenant_feature_overrides',
        'tenant_module_overrides',
        'tenant_provision_steps',
        'tenant_integrations',
        'warehouse_locations',
        'warehouse_departments',
        'warehouse_bins',
        'warehouse_department_routes',
        'warehouse_store_links',
        'warehouse_checklists',
        'tenant_categories',
        'tenant_brands',
        'tenant_units',
        'size_guides',
        'price_lists',
        'catalog_subscriptions',
        'store_items',
        'store_item_prices',
        'store_item_barcodes',
        'stock_batches',
        'stock_balances',
        'warehouse_bin_balances',
        'putaway_movements',
        'stock_condition_buckets',
        'stock_ledger_entries',
        'stock_reservations',
        'stock_alerts',
        'product_license_keys',
        'suppliers',
        'supplier_products',
        'customers',
        'customer_addresses',
        'customer_segments',
        'customer_segment_members',
        'customer_favourites',
        'customer_feedback',
        'customer_sessions',
        'customer_portal_payments',
        'customer_deletion_requests',
        'product_reviews',
        'khata_entries',
        'loyalty_entries',
        'coupons',
        'promotions',
        'gift_cards',
        'counters',
        'shifts',
        'denomination_counts',
        'shift_cash_movements',
        'pos_holds',
        'pos_quick_keys',
        'printers',
        'print_profiles',
        'print_jobs',
        'pairing_sessions',
        'terminal_connection_events',
        'payment_gateways',
        'storefronts',
        'storefront_sections',
        'cms_pages',
        'invoice_series',
        'invoice_number_blocks',
        'document_templates',
        'document_template_versions',
        'time_slots',
        'delivery_zones',
        'delivery_partner_settings',
        'delivery_time_slots',
        'delivery_slot_exceptions',
        'orders',
        'order_lines',
        'order_status_events',
        'order_fulfillments',
        'deliveries',
        'delivery_messages',
        'order_returns',
        'order_return_lines',
        'payments',
        'sales',
        'sale_lines',
        'sale_line_batches',
        'sale_payments',
        'sale_credit_notes',
        'sale_credit_note_lines',
        'offline_sales',
        'e_invoices',
        'coupon_redemptions',
        'promotion_redemptions',
        'gift_card_transactions',
        'purchase_requisitions',
        'purchase_requisition_lines',
        'purchase_rfqs',
        'purchase_rfq_suppliers',
        'supplier_quotations',
        'supplier_quotation_lines',
        'purchase_orders',
        'purchase_order_lines',
        'purchase_order_status_logs',
        'goods_receipts',
        'goods_receipt_lines',
        'purchase_returns',
        'supplier_invoices',
        'supplier_payments',
        'supplier_ledger_entries',
        'supplier_return_replacements',
        'stock_counts',
        'stock_count_lines',
        'stock_transfers',
        'stock_transfer_lines',
        'opening_stock_imports',
        'opening_stock_import_rows',
        'expense_categories',
        'expenses',
        'accounting_postings',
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
        'fleet_vehicles',
        'fleet_gps_devices',
        'fleet_geofences',
        'fleet_trips',
        'fleet_trip_stops',
        'fleet_telemetry_logs',
        'fleet_alerts',
        'rider_earnings_ledger',
        'marketing_segments',
        'marketing_templates',
        'marketing_campaigns',
        'marketing_campaign_recipients',
        'marketing_automations',
        'marketing_automation_logs',
        'push_campaigns',
        'push_device_tokens',
        'masked_call_sessions',
        'masked_call_logs',
        'franchise_plans',
        'franchises',
        'franchise_payments',
        'franchise_maintenance_logs',
        'organization_locations',
        'organization_banners',
        'organization_kiosks',
        'organization_kiosk_slides',
        'org_catalog_items',
        'org_warehouse_enrollments',
        'org_stock_indents',
        'org_stock_indent_lines',
        'support_tickets',
        'support_ticket_messages',
        'recommendation_rules',
        'saved_reports',
        'report_schedules',
        'daily_store_metrics',
        'daily_order_numbers',
        'daily_token_numbers',
        'ai_saved_reports',
        'ai_report_runs',
        'ai_bulk_jobs',
        'ai_generated_media',
        'ai_usage_logs',
        'selfx_hardware_orders',
        'tenant_import_jobs',
        'approval_requests',
        'api_keys',
        'webhook_endpoints',
        'email_suppressions',
        'integration_logs',
        'notification_logs',
        'audit_logs',
        'idempotency_keys',
        'impersonation_tickets',
    ];

    /**
     * Tenant-owned child tables without a direct `tenant_id` column, linked via a parent table FK.
     *
     * @var array<string, array{parent: string, fk: string}>
     */
    public const CHILD_FK_MAP = [
        'model_has_roles' => ['parent' => 'roles', 'fk' => 'role_id'],
        'two_factor_recovery_codes' => ['parent' => 'users', 'fk' => 'user_id'],
        'storefront_sections' => ['parent' => 'stores', 'fk' => 'store_id'],
        'invoice_number_blocks' => ['parent' => 'stores', 'fk' => 'store_id'],
        'store_item_prices' => ['parent' => 'store_items', 'fk' => 'store_item_id'],
        'store_item_barcodes' => ['parent' => 'store_items', 'fk' => 'store_item_id'],
        'stock_balances' => ['parent' => 'store_items', 'fk' => 'store_item_id'],
        'customer_addresses' => ['parent' => 'customers', 'fk' => 'customer_id'],
        'customer_segment_members' => ['parent' => 'customer_segments', 'fk' => 'segment_id'],
        'denomination_counts' => ['parent' => 'shifts', 'fk' => 'shift_id'],
        'document_template_versions' => ['parent' => 'document_templates', 'fk' => 'template_id'],
        'order_lines' => ['parent' => 'orders', 'fk' => 'order_id'],
        'order_status_events' => ['parent' => 'orders', 'fk' => 'order_id'],
        'order_return_lines' => ['parent' => 'order_returns', 'fk' => 'order_return_id'],
        'sale_lines' => ['parent' => 'sales', 'fk' => 'sale_id'],
        'sale_line_batches' => ['parent' => 'sale_lines', 'fk' => 'sale_line_id'],
        'sale_payments' => ['parent' => 'sales', 'fk' => 'sale_id'],
        'sale_credit_note_lines' => ['parent' => 'sale_credit_notes', 'fk' => 'credit_note_id'],
        'purchase_order_lines' => ['parent' => 'purchase_orders', 'fk' => 'purchase_order_id'],
        'goods_receipt_lines' => ['parent' => 'goods_receipts', 'fk' => 'goods_receipt_id'],
        'stock_count_lines' => ['parent' => 'stock_counts', 'fk' => 'stock_count_id'],
        'stock_transfer_lines' => ['parent' => 'stock_transfers', 'fk' => 'transfer_id'],
        'org_stock_indent_lines' => ['parent' => 'org_stock_indents', 'fk' => 'indent_id'],
    ];

    /**
     * Organization-scoped tables keyed by `organization_id` (and optionally `member_tenant_id`).
     *
     * @var list<string>
     */
    private const ORG_SCOPED_TABLES = [
        'org_catalog_items',
        'org_warehouse_enrollments',
        'org_stock_indents',
    ];

    /**
     * Dynamically discover every tenant & child table to export in FK-safe topological order,
     * merging the parent-first anchor sequence with `RlsHelper::TENANT_TABLES` and `CHILD_FK_MAP`,
     * filtered strictly to tables that exist in the active database schema.
     *
     * @return list<string>
     */
    public static function discoverExportTables(): array
    {
        $ordered = array_values(array_unique(array_merge(
            self::EXPORT_TABLES,
            RlsHelper::TENANT_TABLES,
            array_keys(self::CHILD_FK_MAP),
        )));

        $existing = [];
        foreach ($ordered as $table) {
            if (Schema::hasTable($table)) {
                $existing[] = $table;
            }
        }

        return $existing;
    }

    public function handle(TenantContext $context): int
    {
        $identifier = trim((string) $this->argument('tenant'));

        $tenant = $context->withoutTenantScope(fn () => Tenant::query()
            ->where(function ($q) use ($identifier): void {
                $q->where('slug', $identifier);
                if (Str::isUuid($identifier)) {
                    $q->orWhere('id', $identifier);
                }
            })
            ->first());

        if (! $tenant) {
            $this->error("Tenant '{$identifier}' not found.");

            return self::FAILURE;
        }

        $tenantId = (string) $tenant->id;
        $tablesData = [];
        $tableCounts = [];

        $context->withoutTenantScope(function () use ($tenantId, &$tablesData, &$tableCounts): void {
            // 0. Export core non-tenant lookup tables (plans, features, currencies, languages, hardware catalog)
            foreach (self::CORE_LOOKUP_TABLES as $lookupTable) {
                if (! Schema::hasTable($lookupTable)) {
                    continue;
                }
                $lookupRows = DB::table($lookupTable)
                    ->get()
                    ->map(static fn ($r): array => (array) $r)
                    ->all();
                if ($lookupRows !== []) {
                    $tablesData[$lookupTable] = $lookupRows;
                    $tableCounts[$lookupTable] = count($lookupRows);
                }
            }

            // 1. Export tenant row itself
            $tenantRow = (array) DB::table('tenants')->where('id', $tenantId)->first();
            $tablesData['tenants'] = [$tenantRow];
            $tableCounts['tenants'] = 1;

            // 2. Export users associated with this tenant via staff_profiles
            $userIds = Schema::hasTable('staff_profiles')
                ? DB::table('staff_profiles')->where('tenant_id', $tenantId)->pluck('user_id')->unique()->values()->all()
                : [];
            $users = $userIds !== []
                ? DB::table('users')->whereIn('id', $userIds)->get()->map(static fn ($r): array => (array) $r)->all()
                : [];
            $tablesData['users'] = $users;
            $tableCounts['users'] = count($users);

            // 2b. Export referenced shared catalog records so Licensed Edition DB has zero dangling master_product_id FKs
            $masterProductIds = Schema::hasTable('store_items')
                ? DB::table('store_items')
                    ->where('tenant_id', $tenantId)
                    ->whereNotNull('master_product_id')
                    ->pluck('master_product_id')
                    ->unique()
                    ->values()
                    ->all()
                : [];

            if ($masterProductIds !== []) {
                $catProductTable = (new CatalogProduct)->getTable();
                $catBrandTable = (new CatalogBrand)->getTable();
                $catCategoryTable = (new CatalogCategory)->getTable();
                $catTaxTable = (new CatalogTaxClass)->getTable();
                $catIdentifierTable = (new CatalogIdentifier)->getTable();

                if (Schema::hasTable($catProductTable)) {
                    $catProducts = DB::table($catProductTable)
                        ->whereIn('id', $masterProductIds)
                        ->get()
                        ->map(static fn ($r): array => (array) $r)
                        ->all();

                    $brandIds = array_values(array_unique(array_filter(array_map(static fn (array $r) => $r['brand_id'] ?? null, $catProducts))));
                    $categoryIds = array_values(array_unique(array_filter(array_map(static fn (array $r) => $r['category_id'] ?? null, $catProducts))));
                    $taxIds = array_values(array_unique(array_filter(array_map(static fn (array $r) => $r['tax_class_id'] ?? null, $catProducts))));

                    if ($taxIds !== [] && Schema::hasTable($catTaxTable)) {
                        $taxRows = DB::table($catTaxTable)->whereIn('id', $taxIds)->get()->map(static fn ($r): array => (array) $r)->all();
                        $tablesData[$catTaxTable] = $taxRows;
                        $tableCounts[$catTaxTable] = count($taxRows);
                    }
                    if ($brandIds !== [] && Schema::hasTable($catBrandTable)) {
                        $brandRows = DB::table($catBrandTable)->whereIn('id', $brandIds)->get()->map(static fn ($r): array => (array) $r)->all();
                        $tablesData[$catBrandTable] = $brandRows;
                        $tableCounts[$catBrandTable] = count($brandRows);
                    }
                    if ($categoryIds !== [] && Schema::hasTable($catCategoryTable)) {
                        $catRows = DB::table($catCategoryTable)->whereIn('id', $categoryIds)->get()->map(static fn ($r): array => (array) $r)->all();
                        $tablesData[$catCategoryTable] = $catRows;
                        $tableCounts[$catCategoryTable] = count($catRows);
                    }

                    $tablesData[$catProductTable] = $catProducts;
                    $tableCounts[$catProductTable] = count($catProducts);

                    if (Schema::hasTable($catIdentifierTable)) {
                        $identRows = DB::table($catIdentifierTable)->whereIn('product_id', $masterProductIds)->get()->map(static fn ($r): array => (array) $r)->all();
                        $tablesData[$catIdentifierTable] = $identRows;
                        $tableCounts[$catIdentifierTable] = count($identRows);
                    }
                }
            }

            // Track parent IDs for every parent table referenced by CHILD_FK_MAP
            $parentIds = [
                'users' => $userIds,
            ];
            foreach (self::CHILD_FK_MAP as $mapping) {
                if (! array_key_exists($mapping['parent'], $parentIds)) {
                    $parentIds[$mapping['parent']] = [];
                }
            }

            foreach (self::discoverExportTables() as $table) {
                $rows = [];
                if (Schema::hasColumn($table, 'tenant_id')) {
                    $rows = DB::table($table)
                        ->where('tenant_id', $tenantId)
                        ->get()
                        ->map(static fn ($r): array => (array) $r)
                        ->all();
                } elseif (in_array($table, self::ORG_SCOPED_TABLES, true) && Schema::hasColumn($table, 'organization_id')) {
                    $q = DB::table($table)->where('organization_id', $tenantId);
                    if (Schema::hasColumn($table, 'member_tenant_id')) {
                        $q->orWhere('member_tenant_id', $tenantId);
                    }
                    $rows = $q->get()->map(static fn ($r): array => (array) $r)->all();
                } elseif (isset(self::CHILD_FK_MAP[$table])) {
                    $parent = self::CHILD_FK_MAP[$table]['parent'];
                    $fk = self::CHILD_FK_MAP[$table]['fk'];
                    $ids = $parentIds[$parent] ?? [];
                    if ($ids !== [] && Schema::hasColumn($table, $fk)) {
                        foreach (array_chunk($ids, 500) as $idChunk) {
                            $chunkRows = DB::table($table)
                                ->whereIn($fk, $idChunk)
                                ->get()
                                ->map(static fn ($r): array => (array) $r)
                                ->all();
                            array_push($rows, ...$chunkRows);
                        }
                    }
                }

                if (array_key_exists($table, $parentIds)) {
                    $parentIds[$table] = array_values(array_filter(array_map(
                        static fn (array $row) => $row['id'] ?? null,
                        $rows,
                    )));
                }

                $tablesData[$table] = $rows;
                $tableCounts[$table] = count($rows);
            }
        });

        // Compute financial & stock ledger parity checksums
        $ledgerNetQty = 0.0;
        foreach ($tablesData['stock_ledger_entries'] ?? [] as $row) {
            $ledgerNetQty += (float) ($row['qty_delta'] ?? 0);
        }
        $balanceOnHand = 0.0;
        foreach ($tablesData['stock_balances'] ?? [] as $row) {
            $balanceOnHand += (float) ($row['on_hand'] ?? 0);
        }
        $salesTotalPaise = 0;
        foreach ($tablesData['sales'] ?? [] as $row) {
            $salesTotalPaise += (int) ($row['total_paise'] ?? 0);
        }

        $dataJson = json_encode($tablesData, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR);
        $archive = [
            'format_version' => '1.0',
            'exported_at' => now()->toIso8601String(),
            'tenant_id' => $tenantId,
            'tenant_slug' => (string) $tenant->slug,
            'manifest' => [
                'table_counts' => $tableCounts,
                'stock_ledger_net_qty' => round($ledgerNetQty, 4),
                'stock_balance_on_hand' => round($balanceOnHand, 4),
                'sales_total_paise' => $salesTotalPaise,
                'sha256' => hash('sha256', $dataJson),
            ],
            'data' => $tablesData,
        ];

        $outputPath = trim((string) $this->option('output'));
        if ($outputPath === '') {
            $dir = storage_path('app/exports');
            if (! is_dir($dir)) {
                mkdir($dir, 0775, true);
            }
            $outputPath = $dir.'/'.$tenant->slug.'-licensed.json';
        } else {
            $dir = dirname($outputPath);
            if (! is_dir($dir)) {
                mkdir($dir, 0775, true);
            }
        }

        file_put_contents(
            $outputPath,
            json_encode($archive, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR),
        );

        $this->info("Exported tenant '{$tenant->slug}' ({$tenantId}) -> {$outputPath} (".count($tableCounts).' tables)');
        $this->line('SHA-256: '.$archive['manifest']['sha256']);
        $this->line('Stock ledger net qty: '.$archive['manifest']['stock_ledger_net_qty']);

        return self::SUCCESS;
    }
}
