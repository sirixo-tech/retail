<?php

namespace App\Modules\Identity\Support;

class PlatformPermissionCatalog
{
    /**
     * Grouped Super Admin platform permissions matching Images 3 & 4.
     *
     * @return array<int, array{group: string, key: string, permissions: array<int, array{key: string, label: string, description: string}>}>
     */
    public static function groups(): array
    {
        return [
            [
                'group' => 'Tenants',
                'key' => 'tenants',
                'permissions' => [
                    ['key' => 'tenants.view', 'label' => 'View Tenants', 'description' => 'View tenant list, details, and provisioning status'],
                    ['key' => 'tenants.manage', 'label' => 'Manage Tenants', 'description' => 'Create, edit, approve, suspend, and archive tenants'],
                    ['key' => 'tenants.impersonate', 'label' => 'Impersonate Tenants', 'description' => 'Sign in as a tenant owner for support workflows'],
                ],
            ],
            [
                'group' => 'Organizations',
                'key' => 'organizations',
                'permissions' => [
                    ['key' => 'organizations.view', 'label' => 'View Organizations', 'description' => 'View enterprise organization groups and member outlets'],
                    ['key' => 'organizations.manage', 'label' => 'Manage Organizations', 'description' => 'Create, edit, link/unlink member stores, and manage billing modes'],
                ],
            ],
            [
                'group' => 'Plans & Subscriptions',
                'key' => 'plans',
                'permissions' => [
                    ['key' => 'plans.view', 'label' => 'View Plans', 'description' => 'View subscription plans, pricing tiers, and feature limits'],
                    ['key' => 'plans.manage', 'label' => 'Manage Plans', 'description' => 'Create, edit, and archive subscription plans and overrides'],
                ],
            ],
            [
                'group' => 'Billing & Gateways',
                'key' => 'billing',
                'permissions' => [
                    ['key' => 'billing.view', 'label' => 'View Billing', 'description' => 'View SaaS payments, transactions, invoices, and pending UTRs'],
                    ['key' => 'billing.manage', 'label' => 'Manage Billing', 'description' => 'Approve UTRs, issue invoices, and adjust tenant subscriptions'],
                    ['key' => 'gateways.manage', 'label' => 'Manage Payment Gateways', 'description' => 'Configure platform payment gateways and credentials'],
                ],
            ],
            [
                'group' => 'Orders',
                'key' => 'orders',
                'permissions' => [
                    ['key' => 'orders.view', 'label' => 'View Platform Orders', 'description' => 'Browse read-only cross-tenant orders and POS sales with masked customer PII'],
                    ['key' => 'orders.reveal_pii', 'label' => 'Reveal Customer PII on Orders', 'description' => 'Unmask customer name, phone, and address on individual order views (audited)'],
                ],
            ],
            [
                'group' => 'Staff',
                'key' => 'staff',
                'permissions' => [
                    ['key' => 'staff.view', 'label' => 'View Staff', 'description' => 'View Super Admin staff members and their assigned roles'],
                    ['key' => 'staff.manage', 'label' => 'Manage Staff', 'description' => 'Create, edit, suspend, and remove Super Admin staff'],
                ],
            ],
            [
                'group' => 'Roles',
                'key' => 'roles',
                'permissions' => [
                    ['key' => 'roles.view', 'label' => 'View Roles', 'description' => 'View Super Admin roles and permission sets'],
                    ['key' => 'roles.manage', 'label' => 'Manage Roles', 'description' => 'Create, edit, and delete Super Admin roles'],
                ],
            ],
            [
                'group' => 'Settings & Channels',
                'key' => 'settings',
                'permissions' => [
                    ['key' => 'settings.view', 'label' => 'View Settings', 'description' => 'View platform settings, SMTP, SMS, WhatsApp, and AI config'],
                    ['key' => 'settings.manage', 'label' => 'Manage Settings', 'description' => 'Update platform settings, channels, AI keys, and landing CMS'],
                    ['key' => 'push.manage', 'label' => 'Manage Push Notifications', 'description' => 'Configure Firebase FCM credentials and send push campaigns'],
                ],
            ],
            [
                'group' => 'Modules, Catalog & Apps',
                'key' => 'platform',
                'permissions' => [
                    ['key' => 'modules.manage', 'label' => 'Manage Business Modules', 'description' => 'Toggle global and per-tenant business modules'],
                    ['key' => 'catalog.manage', 'label' => 'Manage Global Catalog', 'description' => 'Manage master catalog products, categories, and tax classes'],
                    ['key' => 'apps.view', 'label' => 'View Apps & Updates', 'description' => 'View mobile/desktop app versions and update channels'],
                    ['key' => 'apps.manage', 'label' => 'Manage Apps & Updates', 'description' => 'Publish app versions, installers, and force-update rules'],
                ],
            ],
            [
                'group' => 'Support, Health & System',
                'key' => 'system',
                'permissions' => [
                    ['key' => 'support.view', 'label' => 'View Support & Logs', 'description' => 'View support tickets, impersonation logs, and system health'],
                    ['key' => 'support.manage', 'label' => 'Manage Support Tickets', 'description' => 'Reply to, assign, and resolve tenant support tickets'],
                    ['key' => 'logs.view', 'label' => 'View Audit & API Logs', 'description' => 'Inspect platform audit trail and API request logs'],
                    ['key' => 'system.backups', 'label' => 'Manage Backups & Queues', 'description' => 'Run database backups, retry failed jobs, and manage queues'],
                ],
            ],
        ];
    }

    /**
     * @return array<int, string>
     */
    public static function allKeys(): array
    {
        $keys = [];
        foreach (self::groups() as $g) {
            foreach ($g['permissions'] as $p) {
                $keys[] = $p['key'];
            }
        }

        return $keys;
    }

    /**
     * @return array<int, array{id: string, name: string, description: string, permissions: array<int, string>}>
     */
    public static function presets(): array
    {
        $all = self::allKeys();

        return [
            [
                'id' => 'platform_admin',
                'name' => 'Platform admin',
                'description' => 'Full platform access including staff, roles, and settings.',
                'permissions' => $all,
            ],
            [
                'id' => 'support',
                'name' => 'Support',
                'description' => 'View tenants and impersonate accounts for support workflows.',
                'permissions' => ['tenants.view', 'tenants.impersonate', 'organizations.view', 'orders.view', 'support.view', 'support.manage', 'logs.view'],
            ],
            [
                'id' => 'billing',
                'name' => 'Billing',
                'description' => 'Manage subscription plans, gateways, and view tenant accounts.',
                'permissions' => ['tenants.view', 'organizations.view', 'orders.view', 'plans.view', 'plans.manage', 'billing.view', 'billing.manage', 'gateways.manage'],
            ],
            [
                'id' => 'view_only',
                'name' => 'View only',
                'description' => 'Read-only access — no create, edit, or delete actions.',
                'permissions' => ['tenants.view', 'organizations.view', 'orders.view', 'plans.view', 'billing.view', 'staff.view', 'roles.view', 'settings.view', 'apps.view', 'support.view', 'logs.view'],
            ],
        ];
    }
}
