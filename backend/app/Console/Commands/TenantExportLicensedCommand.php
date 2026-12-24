<?php

namespace App\Console\Commands;

use App\Modules\Catalog\Models\Brand as CatalogBrand;
use App\Modules\Catalog\Models\Category as CatalogCategory;
use App\Modules\Catalog\Models\Identifier as CatalogIdentifier;
use App\Modules\Catalog\Models\Product as CatalogProduct;
use App\Modules\Catalog\Models\TaxClass as CatalogTaxClass;
use App\Modules\Tenancy\Models\Tenant;
use App\Support\Tenancy\TenantContext;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;

/**
 * SaaS -> Licensed Edition Tenant Exporter (W7.2 — Option A).
 *
 * Exports 100% of one SaaS tenant's relational records in topological FK order
 * along with referenced shared catalog records (`tax_classes`, `brands`, `categories`,
 * `products`, `identifiers`) and an integrity verification manifest (`table_counts`,
 * exact `stock_ledger_net_qty`, `stock_balance_on_hand`, `sales_total_paise`, and `sha256`).
 */
class TenantExportLicensedCommand extends Command
{
    protected $signature = 'tenant:export-licensed
        {tenant : Tenant slug or UUID}
        {--output= : Destination JSON archive path (defaults to storage/app/exports/<slug>-licensed.json)}';

    protected $description = 'Export a single SaaS tenant dataset with stock-ledger & row-count integrity manifest for Licensed Edition import';

    /**
     * Topological FK order for clean replay into a dedicated single-client database.
     *
     * @var list<string>
     */
    public const EXPORT_TABLES = [
        'stores',
        'roles',
        'model_has_roles',
        'staff_profiles',
        'warehouse_locations',
        'warehouse_departments',
        'warehouse_bins',
        'warehouse_bin_balances',
        'warehouse_department_routes',
        'warehouse_store_links',
        'tenant_categories',
        'tenant_brands',
        'tenant_units',
        'size_guides',
        'price_lists',
        'store_items',
        'store_item_prices',
        'store_item_barcodes',
        'stock_batches',
        'stock_balances',
        'stock_ledger_entries',
        'product_license_keys',
        'suppliers',
        'customers',
        'customer_addresses',
        'customer_wallets',
        'wallet_transactions',
        'khata_entries',
        'loyalty_entries',
        'coupons',
        'coupon_redemptions',
        'counters',
        'shifts',
        'printers',
        'print_profiles',
        'payment_gateways',
        'storefronts',
        'storefront_sections',
        'cms_pages',
        'invoice_series',
        'document_templates',
        'time_slots',
        'delivery_zones',
        'delivery_time_slots',
        'delivery_slot_exceptions',
        'orders',
        'order_lines',
        'deliveries',
        'order_returns',
        'order_return_lines',
        'sales',
        'sale_lines',
        'sale_payments',
        'sale_credit_notes',
        'sale_credit_note_lines',
        'purchase_orders',
        'purchase_order_lines',
        'goods_receipts',
        'goods_receipt_lines',
        'stock_transfers',
        'stock_transfer_lines',
        'expense_categories',
        'expenses',
    ];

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
            // 1. Export tenant row itself
            $tenantRow = (array) DB::table('tenants')->where('id', $tenantId)->first();
            $tablesData['tenants'] = [$tenantRow];
            $tableCounts['tenants'] = 1;

            // 2. Export users associated with this tenant via staff_profiles
            $userIds = Schema::hasTable('staff_profiles')
                ? DB::table('staff_profiles')->where('tenant_id', $tenantId)->pluck('user_id')->unique()->values()->all()
                : [];
            $users = $userIds !== []
                ? DB::table('users')->whereIn('id', $userIds)->get()->map(fn ($r) => (array) $r)->all()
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
                        ->map(fn ($r) => (array) $r)
                        ->all();

                    $brandIds = array_values(array_unique(array_filter(array_map(fn ($r) => $r['brand_id'] ?? null, $catProducts))));
                    $categoryIds = array_values(array_unique(array_filter(array_map(fn ($r) => $r['category_id'] ?? null, $catProducts))));
                    $taxIds = array_values(array_unique(array_filter(array_map(fn ($r) => $r['tax_class_id'] ?? null, $catProducts))));

                    if ($taxIds !== [] && Schema::hasTable($catTaxTable)) {
                        $taxRows = DB::table($catTaxTable)->whereIn('id', $taxIds)->get()->map(fn ($r) => (array) $r)->all();
                        $tablesData[$catTaxTable] = $taxRows;
                        $tableCounts[$catTaxTable] = count($taxRows);
                    }
                    if ($brandIds !== [] && Schema::hasTable($catBrandTable)) {
                        $brandRows = DB::table($catBrandTable)->whereIn('id', $brandIds)->get()->map(fn ($r) => (array) $r)->all();
                        $tablesData[$catBrandTable] = $brandRows;
                        $tableCounts[$catBrandTable] = count($brandRows);
                    }
                    if ($categoryIds !== [] && Schema::hasTable($catCategoryTable)) {
                        $catRows = DB::table($catCategoryTable)->whereIn('id', $categoryIds)->get()->map(fn ($r) => (array) $r)->all();
                        $tablesData[$catCategoryTable] = $catRows;
                        $tableCounts[$catCategoryTable] = count($catRows);
                    }

                    $tablesData[$catProductTable] = $catProducts;
                    $tableCounts[$catProductTable] = count($catProducts);

                    if (Schema::hasTable($catIdentifierTable)) {
                        $identRows = DB::table($catIdentifierTable)->whereIn('product_id', $masterProductIds)->get()->map(fn ($r) => (array) $r)->all();
                        $tablesData[$catIdentifierTable] = $identRows;
                        $tableCounts[$catIdentifierTable] = count($identRows);
                    }
                }
            }

            // Track parent IDs for child tables without direct tenant_id column
            $parentIds = [
                'roles' => [],
                'orders' => [],
                'order_returns' => [],
                'sales' => [],
                'sale_credit_notes' => [],
                'purchase_orders' => [],
                'goods_receipts' => [],
                'stock_transfers' => [],
                'store_items' => [],
                'customers' => [],
            ];

            $childFkMap = [
                'model_has_roles' => ['parent' => 'roles', 'fk' => 'role_id'],
                'order_lines' => ['parent' => 'orders', 'fk' => 'order_id'],
                'order_return_lines' => ['parent' => 'order_returns', 'fk' => 'order_return_id'],
                'sale_lines' => ['parent' => 'sales', 'fk' => 'sale_id'],
                'sale_payments' => ['parent' => 'sales', 'fk' => 'sale_id'],
                'sale_credit_note_lines' => ['parent' => 'sale_credit_notes', 'fk' => 'credit_note_id'],
                'purchase_order_lines' => ['parent' => 'purchase_orders', 'fk' => 'purchase_order_id'],
                'goods_receipt_lines' => ['parent' => 'goods_receipts', 'fk' => 'goods_receipt_id'],
                'stock_transfer_lines' => ['parent' => 'stock_transfers', 'fk' => 'transfer_id'],
                'store_item_prices' => ['parent' => 'store_items', 'fk' => 'store_item_id'],
                'store_item_barcodes' => ['parent' => 'store_items', 'fk' => 'store_item_id'],
                'stock_balances' => ['parent' => 'store_items', 'fk' => 'store_item_id'],
                'customer_addresses' => ['parent' => 'customers', 'fk' => 'customer_id'],
            ];

            foreach (self::EXPORT_TABLES as $table) {
                if (! Schema::hasTable($table)) {
                    continue;
                }

                $rows = [];
                if (Schema::hasColumn($table, 'tenant_id')) {
                    $rows = DB::table($table)
                        ->where('tenant_id', $tenantId)
                        ->get()
                        ->map(fn ($r) => (array) $r)
                        ->all();
                } elseif (isset($childFkMap[$table])) {
                    $parent = $childFkMap[$table]['parent'];
                    $fk = $childFkMap[$table]['fk'];
                    $ids = $parentIds[$parent] ?? [];
                    if ($ids !== [] && Schema::hasColumn($table, $fk)) {
                        $rows = DB::table($table)
                            ->whereIn($fk, $ids)
                            ->get()
                            ->map(fn ($r) => (array) $r)
                            ->all();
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

        $this->info("Exported tenant '{$tenant->slug}' ({$tenantId}) -> {$outputPath}");
        $this->line('SHA-256: '.$archive['manifest']['sha256']);
        $this->line('Stock ledger net qty: '.$archive['manifest']['stock_ledger_net_qty']);

        return self::SUCCESS;
    }
}
