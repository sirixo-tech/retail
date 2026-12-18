<?php

namespace App\Modules\Identity\Support;

final class PermissionCatalog
{
    /**
     * Canonical grouped permission catalog used across Team Roles, Organization Governance,
     * LoginUser session hydration, and API route middleware.
     *
     * @return list<array{group: string, items: list<array{key: string, label: string, desc: string}>}>
     */
    public static function groups(): array
    {
        return [
            [
                'group' => 'Counter POS & Shift Operations',
                'items' => [
                    [
                        'key' => 'pos.sell',
                        'label' => 'Create POS Bills & Checkout',
                        'desc' => 'Ring up items, scan barcodes, hold bills, and collect tenders',
                    ],
                    [
                        'key' => 'pos.discount',
                        'label' => 'Apply Line & Bill Discounts',
                        'desc' => 'Apply manual line or bill discounts during counter checkout',
                    ],
                    [
                        'key' => 'pos.returns',
                        'label' => 'Process Returns & Exchanges',
                        'desc' => 'Issue credit notes, customer refunds, and item exchanges',
                    ],
                    [
                        'key' => 'pos.void',
                        'label' => 'Void / Cancel Completed Bills',
                        'desc' => 'Void posted POS bills with mandatory reason audit trail',
                    ],
                    [
                        'key' => 'pos.shift',
                        'label' => 'Open / Close Shifts & Cash Drawer',
                        'desc' => 'Open/close register shifts, record cash drops, and view X/Z readings',
                    ],
                    [
                        'key' => 'pos.offline_sales.view',
                        'label' => 'View Offline POS Sales',
                        'desc' => 'Inspect synced, rejected, and discarded offline register bills',
                    ],
                    [
                        'key' => 'pos.offline_sales.manage',
                        'label' => 'Retry & Discard Offline POS Sales',
                        'desc' => 'Retry or discard rejected offline POS sales with audit logging',
                    ],
                ],
            ],
            [
                'group' => 'Products, Catalog & AI Tools',
                'items' => [
                    [
                        'key' => 'catalog.view',
                        'label' => 'View Products, Prices & Barcodes',
                        'desc' => 'Browse store catalog, MRPs, categories, and generate barcode labels',
                    ],
                    [
                        'key' => 'catalog.manage',
                        'label' => 'Create & Edit Products, Brands & Categories',
                        'desc' => 'Add, edit, duplicate, or delete items, categories, brands, and units',
                    ],
                    [
                        'key' => 'products.price_override',
                        'label' => 'Bulk Price Updates & Override',
                        'desc' => 'Import and override selling prices or MRPs across products',
                    ],
                    [
                        'key' => 'products.import_export',
                        'label' => 'Bulk Product CSV Import & Export',
                        'desc' => 'Upload spreadsheets and bulk import items into store catalog',
                    ],
                    [
                        'key' => 'catalog.time_slots',
                        'label' => 'Manage Menu & Product Time Slots',
                        'desc' => 'Configure scheduled visibility windows across channels and categories',
                    ],
                    [
                        'key' => 'ai.tools',
                        'label' => 'AI Catalog Upload, Bulk Actions & Assistant',
                        'desc' => 'Use AI menu/invoice extraction, bulk product translation/actions, and AI chat',
                    ],
                ],
            ],
            [
                'group' => 'Inventory, Stock & Purchases',
                'items' => [
                    [
                        'key' => 'inventory.view',
                        'label' => 'View Stock Ledger, Batches & Expiry Alerts',
                        'desc' => 'Inspect stock on hand, low-stock alerts, batches, and expiry dates',
                    ],
                    [
                        'key' => 'inventory.adjust',
                        'label' => 'Stock Adjustments, Counts, Opening Stock & Transfers',
                        'desc' => 'Post stock adjustments, cycle counts, opening stock, and branch transfers',
                    ],
                    [
                        'key' => 'inventory.transfer',
                        'label' => 'Stock Transfers Between Branches & Warehouses',
                        'desc' => 'Request, dispatch, receive, and reconcile stock transfers between locations',
                    ],
                    [
                        'key' => 'inventory.manual_receive',
                        'label' => 'Manual Stock Receive (Emergency / Correction)',
                        'desc' => 'Owner/Manager permission to post audited manual stock receipt adjustments with mandatory reason',
                    ],
                    [
                        'key' => 'inventory.opening_stock',
                        'label' => 'Manage Opening Stock',
                        'desc' => 'View and post opening stock entries for stores and warehouses',
                    ],
                    [
                        'key' => 'opening_stock.import',
                        'label' => 'Import Opening Stock (Excel)',
                        'desc' => 'Upload, validate, commit, and reverse bulk Excel opening stock sheets',
                    ],
                    [
                        'key' => 'warehouse.delete',
                        'label' => 'Delete Warehouses (or Request Deletion)',
                        'desc' => 'Soft-delete empty warehouses or submit deletion requests for owner approval',
                    ],
                    [
                        'key' => 'warehouse.approve_delete',
                        'label' => 'Approve Warehouse Deletion Requests',
                        'desc' => 'Owner-level approval to finalize pending warehouse deletion requests',
                    ],
                    [
                        'key' => 'activity.view',
                        'label' => 'View Platform Activity Log',
                        'desc' => 'Inspect append-only audit trail with before/after diffs and approval history',
                    ],
                    [
                        'key' => 'activity.export',
                        'label' => 'Export Platform Activity Log',
                        'desc' => 'Download filtered Activity Log entries as CSV',
                    ],
                    [
                        'key' => 'purchases.view',
                        'label' => 'View Suppliers, Purchase Orders & Auto-PO',
                        'desc' => 'Inspect supplier profiles, purchase history, and reorder suggestions',
                    ],
                    [
                        'key' => 'purchases.create_grn',
                        'label' => 'Receive Goods (GRN) & Purchase Returns',
                        'desc' => 'Post goods receipt notes (GRN) against approved purchase orders and record purchase returns',
                    ],
                    [
                        'key' => 'purchases.manage',
                        'label' => 'Manage Purchases (POs, GRN), Returns & Supplier Payments',
                        'desc' => 'Create suppliers and purchase orders, receive GRNs, record PO payments, and purchase returns',
                    ],
                ],
            ],
            [
                'group' => 'Supplier Workspace',
                'items' => [
                    [
                        'key' => 'supplier.dashboard',
                        'label' => 'Supplier Dashboard',
                        'desc' => 'View supplier KPIs, open purchase orders, quotation status, and payout summary',
                    ],
                    [
                        'key' => 'supplier.orders',
                        'label' => 'Supplier Purchase Orders',
                        'desc' => 'View purchase orders raised by the retailer and respond with delivery dates',
                    ],
                    [
                        'key' => 'supplier.quotations',
                        'label' => 'Supplier Quotations',
                        'desc' => 'Create and submit quotations against purchase orders and track acceptance status',
                    ],
                    [
                        'key' => 'supplier.status_board',
                        'label' => 'Supplier Status Board',
                        'desc' => 'Update purchase order fulfillment stages across the Kanban status board',
                    ],
                ],
            ],
            [
                'group' => 'Orders, Store Display & Delivery Fleet',
                'items' => [
                    [
                        'key' => 'orders.view',
                        'label' => 'View Orders & Store Display',
                        'desc' => 'View online and counter orders, pick-lists, and store display',
                    ],
                    [
                        'key' => 'orders.manage',
                        'label' => 'Accept, Pack & Transition Orders',
                        'desc' => 'Accept, pack, mark ready, scan pickup QR, or cancel store orders',
                    ],
                    [
                        'key' => 'orders.allocate',
                        'label' => 'Allocate and reserve online orders',
                        'desc' => 'Allocate an order to a fulfilling location and reserve stock',
                    ],
                    [
                        'key' => 'orders.pick',
                        'label' => 'Pick list results',
                        'desc' => 'Mark a line picked, unavailable, substituted, or damaged',
                    ],
                    [
                        'key' => 'orders.delivery',
                        'label' => 'Driver App PWA & Delivery Orders',
                        'desc' => 'Sign in to Driver App PWA (/driver-app), accept online delivery offers, navigate routes, and verify OTP',
                    ],
                    [
                        'key' => 'delivery.dispatch',
                        'label' => 'Delivery Map & Rider Dispatch',
                        'desc' => 'View live Delivery Map, assign riders to online orders, and manage delivery fleet',
                    ],
                    [
                        'key' => 'delivery.dashboard',
                        'label' => 'Delivery Partner Dashboard',
                        'desc' => "See today's assigned, on-road, and completed deliveries metrics",
                    ],
                    [
                        'key' => 'delivery.chat',
                        'label' => 'Customer Delivery Chat',
                        'desc' => 'Message customers on active deliveries via console or Driver PWA',
                    ],
                    [
                        'key' => 'delivery.settings',
                        'label' => 'Delivery Partner Preferences & Alerts',
                        'desc' => 'Configure driver vehicle, phone privacy sharing, and push alert preferences',
                    ],
                ],
            ],
            [
                'group' => 'Online Storefront, Fashion & Marketing',
                'items' => [
                    [
                        'key' => 'storefront.manage',
                        'label' => 'Manage Online Storefront, Banners & Delivery Zones',
                        'desc' => 'Configure storefront theme, collections, banners, shipping, taxes, and customer approvals',
                    ],
                    [
                        'key' => 'coupons.manage',
                        'label' => 'Manage Promo Coupons & Discounts',
                        'desc' => 'Create, toggle, and delete online and counter promotional coupons',
                    ],
                    [
                        'key' => 'fashion.manage',
                        'label' => 'Fashion Store & AI Virtual Try-On Settings',
                        'desc' => 'Configure fashion storefront lookbook and AI virtual try-on channel',
                    ],
                    [
                        'key' => 'marketing.manage',
                        'label' => 'Marketing Campaigns, Segments & Templates',
                        'desc' => 'Run SMS, WhatsApp, and email campaigns and manage customer segments',
                    ],
                    [
                        'key' => 'loyalty.manage',
                        'label' => 'Loyalty Program & Reward Rules',
                        'desc' => 'Configure points accrual, redemption rules, and loyalty tiers',
                    ],
                ],
            ],
            [
                'group' => 'Customers & Credit (Khata)',
                'items' => [
                    [
                        'key' => 'customers.view',
                        'label' => 'View Customers, Addresses & Segments',
                        'desc' => 'Browse customers, purchase history, and CRM segments',
                    ],
                    [
                        'key' => 'customers.manage',
                        'label' => 'Create, Edit & Import Customers',
                        'desc' => 'Add, edit, merge, and import/export customer records and addresses',
                    ],
                    [
                        'key' => 'customers.khata',
                        'label' => 'Manage Customer Khata (Credit Ledger)',
                        'desc' => 'Post credit sales and record Khata balance repayments',
                    ],
                ],
            ],
            [
                'group' => 'Devices, Warehouses & Hardware',
                'items' => [
                    [
                        'key' => 'devices.terminals',
                        'label' => 'Manage POS Terminals & Self-Order Kiosks',
                        'desc' => 'Create, pair, set PINs, and configure POS terminals and kiosk settings',
                    ],
                    [
                        'key' => 'warehouse.manage',
                        'label' => 'Manage Warehouse Departments & Routing',
                        'desc' => 'Configure warehouse dispatch stations and category/product routing rules',
                    ],
                    [
                        'key' => 'settings.printer',
                        'label' => 'Configure Printers & Receipt Templates',
                        'desc' => 'Pair thermal printers, print profiles, QR builder, and receipt layouts',
                    ],
                    [
                        'key' => 'hardware.manage',
                        'label' => 'Hardware Store & Platform Apps Directory',
                        'desc' => 'Order POS hardware devices, submit RMAs, and download client apps',
                    ],
                ],
            ],
            [
                'group' => 'Team, Branches & Attendance',
                'items' => [
                    [
                        'key' => 'branches.manage',
                        'label' => 'Manage Store Branches & Locations',
                        'desc' => 'Create, edit, or deactivate store branch locations',
                    ],
                    [
                        'key' => 'staff.view',
                        'label' => 'View Team Members & Role Presets',
                        'desc' => 'View staff directory and inspect assigned role permission sets',
                    ],
                    [
                        'key' => 'staff.manage',
                        'label' => 'Manage Staff, Roles & Permissions',
                        'desc' => 'Add, edit, suspend, or remove team members and edit role permission sets',
                    ],
                    [
                        'key' => 'staff.attendance',
                        'label' => 'Clock In/Out & View Attendance Logs',
                        'desc' => 'Record shift check-in/out and review store staff attendance records',
                    ],
                    [
                        'key' => 'hrm.view',
                        'label' => 'View HRM Directory, Shifts, Leaves & Payroll',
                        'desc' => 'Inspect companies, departments, designations, employee records, attendance, leave requests, holidays, payrolls, and contracts',
                    ],
                    [
                        'key' => 'hrm.manage',
                        'label' => 'Manage HRM, Payroll & Employee Onboarding',
                        'desc' => 'Create and edit HRM employees (auto-synced to Staff), approve leaves, generate payroll, and manage contracts',
                    ],
                ],
            ],
            [
                'group' => 'Reports, Analytics & Audit',
                'items' => [
                    [
                        'key' => 'reports.view',
                        'label' => 'Access Sales, Profit, Stock & Audit Reports',
                        'desc' => 'View dashboard summaries, P&L, cash flow, GST, stock, and audit reports',
                    ],
                    [
                        'key' => 'reports.export',
                        'label' => 'Export GST Returns (GSTR-1), Audit Packs & CSVs',
                        'desc' => 'Download GSTR-1 filings, GST audit packs, and bulk data exports',
                    ],
                    [
                        'key' => 'finance.ledger.customer_sales',
                        'label' => 'Customer sales ledger',
                        'desc' => 'Read the customer sales ledger',
                    ],
                    [
                        'key' => 'finance.ledger.supplier_payable',
                        'label' => 'Supplier payables ledger',
                        'desc' => 'Read the supplier payables ledger',
                    ],
                    [
                        'key' => 'procurement.requisitions',
                        'label' => 'Manage Purchase Requisitions',
                        'desc' => 'Raise, submit, and convert purchase requisitions',
                    ],
                    [
                        'key' => 'procurement.quotations',
                        'label' => 'Manage Supplier Quotations',
                        'desc' => 'Record, compare, and select supplier quotations',
                    ],
                    [
                        'key' => 'approvals.manage',
                        'label' => 'Approve Operational & Financial Overrides',
                        'desc' => 'Approve purchases, price changes, stock adjustments, transfers, refunds, and write-offs',
                    ],
                    [
                        'key' => 'warehouse.bins',
                        'label' => 'Manage Warehouse Zones & Bins',
                        'desc' => 'Create and manage warehouse zones, racks, shelves, bins, and condition buckets',
                    ],
                    [
                        'key' => 'warehouse.putaway',
                        'label' => 'Record Warehouse Put-Away',
                        'desc' => 'Scan and put away received inventory into warehouse bins',
                    ],
                    [
                        'key' => 'finance.accounting_export',
                        'label' => 'Export Accounting & ERP Journals',
                        'desc' => 'Download accounting journal exports for purchases, sales, returns, and transfers',
                    ],
                ],
            ],
            [
                'group' => 'Store Settings, Hours, Payments & Billing',
                'items' => [
                    [
                        'key' => 'settings.hours',
                        'label' => 'Manage Store Hours & Ordering Availability',
                        'desc' => 'Toggle Open/Closed status, weekly shifts, and closed storefront messages',
                    ],
                    [
                        'key' => 'settings.view',
                        'label' => 'View Store Settings & Configuration',
                        'desc' => 'Read store profile, invoice formatting, tax, and regional settings',
                    ],
                    [
                        'key' => 'settings.manage',
                        'label' => 'General Store Settings, API Keys & Webhooks',
                        'desc' => 'Edit store profile, invoice formatting, regional settings, API keys, and webhooks',
                    ],
                    [
                        'key' => 'settings.gateways',
                        'label' => 'Configure Payment Gateways & Credentials',
                        'desc' => 'Enable Razorpay, Cashfree, PhonePe, or UPI gateways and update API keys',
                    ],
                    [
                        'key' => 'integrations.manage',
                        'label' => 'Manage Third-Party Integrations',
                        'desc' => 'Configure WooCommerce, Shopify, WhatsApp Business, Telegram, and sync logs',
                    ],
                    [
                        'key' => 'settings.billing',
                        'label' => 'Subscription Plan, Upgrades & Invoices',
                        'desc' => 'Change SaaS plans, view usage quotas, settle UTRs, and download plan invoices',
                    ],
                ],
            ],
        ];
    }

    /**
     * All canonical permission keys in display order.
     *
     * @return list<string>
     */
    public static function allKeys(): array
    {
        $keys = [];
        foreach (self::groups() as $group) {
            foreach ($group['items'] as $item) {
                $keys[] = $item['key'];
            }
        }

        return $keys;
    }

    /**
     * Compact catalog formatted for Organization Member Governance.
     *
     * @return list<array{group: string, items: list<array{key: string, label: string}>}>
     */
    public static function governanceGroups(): array
    {
        return array_map(
            static fn (array $group): array => [
                'group' => $group['group'],
                'items' => array_map(
                    static fn (array $item): array => [
                        'key' => $item['key'],
                        'label' => $item['label'],
                    ],
                    $group['items']
                ),
            ],
            self::groups()
        );
    }

    /**
     * Any permission in this set qualifies a staff member to authenticate in the Driver App PWA.
     *
     * @return list<string>
     */
    public static function deliveryDriverKeys(): array
    {
        return ['orders.delivery', 'delivery.driver_app', 'delivery.dashboard'];
    }

    /**
     * Default permissions for built-in system roles.
     *
     * @return array<string, list<string>>
     */
    public static function defaultRolePermissions(): array
    {
        return [
            'owner' => array_merge(['*'], self::allKeys()),
            'manager' => [
                'pos.sell', 'pos.discount', 'pos.returns', 'pos.void', 'pos.shift',
                'pos.offline_sales.view', 'pos.offline_sales.manage',
                'catalog.view', 'catalog.manage', 'products.price_override', 'products.import_export', 'catalog.time_slots', 'ai.tools',
                'inventory.view', 'inventory.adjust', 'inventory.transfer', 'inventory.manual_receive', 'inventory.opening_stock', 'opening_stock.import', 'purchases.view', 'purchases.create_grn', 'purchases.manage',
                'warehouse.delete', 'activity.view', 'activity.export',
                'supplier.dashboard', 'supplier.orders', 'supplier.quotations', 'supplier.status_board',
                'procurement.requisitions', 'procurement.quotations', 'approvals.manage',
                'warehouse.bins', 'warehouse.putaway',
                'orders.view', 'orders.manage', 'orders.allocate', 'orders.pick', 'delivery.dispatch',
                'storefront.manage', 'coupons.manage', 'fashion.manage', 'marketing.manage', 'loyalty.manage',
                'customers.view', 'customers.manage', 'customers.khata',
                'devices.terminals', 'warehouse.manage', 'settings.printer',
                'staff.view', 'staff.manage', 'staff.attendance', 'hrm.view', 'hrm.manage',
                'reports.view', 'reports.export', 'finance.accounting_export',
                'finance.ledger.customer_sales', 'finance.ledger.supplier_payable',
                'settings.view', 'settings.hours',
            ],
            'cashier' => [
                'pos.sell', 'pos.discount', 'pos.shift', 'pos.offline_sales.view',
                'catalog.view',
                'orders.view', 'orders.manage',
                'customers.view', 'customers.manage', 'customers.khata',
                'staff.attendance',
            ],
            'inventory' => [
                'catalog.view', 'catalog.manage', 'products.import_export',
                'inventory.view', 'inventory.adjust', 'inventory.transfer', 'inventory.manual_receive', 'inventory.opening_stock', 'opening_stock.import', 'purchases.view', 'purchases.create_grn', 'purchases.manage',
                'procurement.requisitions', 'warehouse.manage', 'warehouse.bins', 'warehouse.putaway',
                'reports.view',
                'staff.attendance',
            ],
            'warehouse_manager' => [
                'inventory.view', 'inventory.adjust', 'inventory.transfer',
                'warehouse.manage', 'warehouse.bins', 'warehouse.putaway',
                'catalog.view',
                'purchases.view', 'purchases.create_grn',
                'orders.view', 'orders.manage', 'orders.pick', 'delivery.dispatch',
                'settings.printer',
                'staff.attendance',
            ],
            'delivery' => [
                'orders.view', 'orders.delivery', 'delivery.dashboard', 'delivery.chat', 'delivery.settings',
                'customers.view',
                'staff.attendance',
            ],
            'supplier' => [
                'supplier.dashboard',
                'supplier.orders',
                'supplier.quotations',
                'supplier.status_board',
            ],
            'org_operations_manager' => [
                'settings.view', 'branches.manage', 'reports.view', 'settings.manage',
            ],
            'org_merchandising_lead' => [
                'settings.view', 'catalog.manage', 'reports.view',
            ],
            'org_finance_admin' => [
                'settings.view', 'billing.manage', 'settings.billing', 'reports.view',
            ],
            'org_directory_editor' => [
                'settings.view', 'storefront.manage',
            ],
        ];
    }

    /**
     * True equivalence synonym clusters so legacy saved keys and canonical keys remain interoperable.
     * Notice `settings.manage` does NOT unlock `settings.billing`, `settings.gateways`,
     * `settings.hours`, `branches.manage`, or `integrations.manage`.
     * When `$includeImplications` is true (ONLY for granted permissions, NEVER for route requirements),
     * one-way implications such as `purchases.manage` -> `purchases.create_grn` are also expanded
     * without letting `purchases.create_grn` back-imply `purchases.manage` or `purchases.pay_supplier`.
     *
     * @param  iterable<string>  $perms
     * @return list<string>
     */
    public static function expandAliases(iterable $perms, bool $includeImplications = false): array
    {
        $clusters = [
            ['pos.sell', 'pos.access'],
            ['pos.returns', 'pos.refund'],
            ['pos.void', 'pos.void_bill'],
            ['pos.shift', 'pos.open_close_shift', 'pos.cash_movement'],
            ['catalog.view', 'products.view'],
            ['catalog.manage', 'products.manage', 'products.create', 'products.edit', 'products.delete'],
            ['inventory.adjust', 'inventory.manage', 'inventory.adjust_stock', 'inventory.stock_count', 'inventory.transfer', 'inventory.transfers'],
            ['inventory.opening_stock', 'opening_stock.import'],
            ['purchases.manage', 'purchases.returns', 'purchases.pay_supplier'],
            ['orders.manage', 'orders.manage_status'],
            ['orders.delivery', 'delivery.driver_app'],
            ['delivery.dispatch', 'orders.assign_delivery'],
            ['customers.khata', 'customers.manage_khata'],
            ['loyalty.manage', 'customers.manage_loyalty'],
            ['devices.terminals', 'kiosk.manage', 'kiosk.validate_qr'],
            ['reports.view', 'reports.sales', 'reports.inventory', 'reports.profit_loss', 'reports.tax_gst'],
            ['settings.manage', 'settings.store'],
            ['staff.manage', 'staff.roles_permissions'],
        ];

        $implications = [
            'purchases.manage' => ['purchases.create_grn'],
        ];

        $lookup = [];
        foreach ($clusters as $cluster) {
            foreach ($cluster as $key) {
                $lookup[$key] = $cluster;
            }
        }

        $expanded = [];
        foreach ($perms as $raw) {
            $perm = trim((string) $raw);
            if ($perm === '') {
                continue;
            }
            $expanded[] = $perm;
            if (isset($lookup[$perm])) {
                foreach ($lookup[$perm] as $alias) {
                    $expanded[] = $alias;
                }
            }
        }

        if ($includeImplications) {
            foreach (array_unique($expanded) as $perm) {
                if (isset($implications[$perm])) {
                    foreach ($implications[$perm] as $implied) {
                        $expanded[] = $implied;
                    }
                }
            }
        }

        return array_values(array_unique($expanded));
    }
}
