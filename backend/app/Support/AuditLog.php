<?php

declare(strict_types=1);

namespace App\Support;

use Illuminate\Support\Str;

class AuditLog
{
    /** @var array<string, string> */
    private const array ACTION_PREFIX_TO_MODULE = [
        'staff' => 'staff',
        'auth' => 'auth',
        'impersonation' => 'security',
        'privileged' => 'platform',
        'platform' => 'platform',
        'billing' => 'billing',
        'payment' => 'payments',
        'payment_link' => 'payments',
        'gateway' => 'settings',
        'settings' => 'settings',
        'store' => 'settings',
        'tenant' => 'settings',
        'brand' => 'settings',
        'domain' => 'settings',
        'printer' => 'devices',
        'print' => 'devices',
        'template' => 'devices',
        'terminal' => 'pos',
        'pos' => 'pos',
        'shift' => 'pos',
        'sale' => 'sales',
        'order' => 'orders',
        'return' => 'orders',
        'delivery' => 'delivery',
        'fleet' => 'delivery',
        'catalog' => 'catalog',
        'product' => 'catalog',
        'category' => 'catalog',
        'inventory' => 'inventory',
        'stock' => 'inventory',
        'warehouse' => 'warehouse',
        'purchase' => 'purchases',
        'supplier' => 'suppliers',
        'customer' => 'customers',
        'loyalty' => 'loyalty',
        'marketing' => 'marketing',
        'push' => 'marketing',
        'coupon' => 'promotions',
        'promotion' => 'promotions',
        'gift_card' => 'promotions',
        'expense' => 'expenses',
        'support' => 'support',
        'integration' => 'integrations',
        'messaging' => 'integrations',
        'hardware' => 'hardware',
        'organization' => 'organization',
        'franchise' => 'franchise',
        'hrm' => 'hrm',
        'attendance' => 'hrm',
        'backup' => 'platform',
    ];

    /**
     * Write an append-only audit entry through `ActivityLogger::record()`.
     * Preserves legacy signature while routing everything into the unified `audit_logs` schema.
     *
     * @param  array<string, mixed>  $meta
     */
    public static function write(?string $tenantId, ?string $actorId, string $action, ?string $subjectId = null, array $meta = []): void
    {
        $cleanMeta = $meta;

        $before = null;
        if (isset($cleanMeta['before_values']) && is_array($cleanMeta['before_values'])) {
            $before = $cleanMeta['before_values'];
            unset($cleanMeta['before_values']);
        } elseif (isset($cleanMeta['before']) && is_array($cleanMeta['before'])) {
            $before = $cleanMeta['before'];
            unset($cleanMeta['before']);
        }

        $after = null;
        if (isset($cleanMeta['after_values']) && is_array($cleanMeta['after_values'])) {
            $after = $cleanMeta['after_values'];
            unset($cleanMeta['after_values']);
        } elseif (isset($cleanMeta['after']) && is_array($cleanMeta['after'])) {
            $after = $cleanMeta['after'];
            unset($cleanMeta['after']);
        }

        $module = is_string($cleanMeta['module'] ?? null) && trim($cleanMeta['module']) !== ''
            ? trim($cleanMeta['module'])
            : self::deriveModule($action);
        unset($cleanMeta['module']);

        $entityType = is_string($cleanMeta['entity_type'] ?? null) && trim($cleanMeta['entity_type']) !== ''
            ? trim($cleanMeta['entity_type'])
            : self::deriveEntityType($action);
        unset($cleanMeta['entity_type']);

        $entityLabel = is_string($cleanMeta['entity_label'] ?? null) && trim($cleanMeta['entity_label']) !== ''
            ? trim($cleanMeta['entity_label'])
            : null;
        unset($cleanMeta['entity_label']);

        $status = is_string($cleanMeta['status'] ?? null) && trim($cleanMeta['status']) !== ''
            ? trim($cleanMeta['status'])
            : 'success';
        unset($cleanMeta['status']);

        $severity = is_string($cleanMeta['severity'] ?? null) && trim($cleanMeta['severity']) !== ''
            ? trim($cleanMeta['severity'])
            : self::deriveSeverity($action);
        unset($cleanMeta['severity']);

        $storeId = is_string($cleanMeta['store_id'] ?? null) && Str::isUuid($cleanMeta['store_id'])
            ? $cleanMeta['store_id']
            : null;

        $channel = is_string($cleanMeta['channel'] ?? null) && trim($cleanMeta['channel']) !== ''
            ? trim($cleanMeta['channel'])
            : null;
        unset($cleanMeta['channel']);

        $actorRole = is_string($cleanMeta['actor_role'] ?? null) && trim($cleanMeta['actor_role']) !== ''
            ? trim($cleanMeta['actor_role'])
            : null;
        unset($cleanMeta['actor_role']);

        if ($entityLabel === null) {
            foreach (['name', 'label', 'title', 'code', 'order_number', 'po_number', 'ticket_number', 'email'] as $labelKey) {
                if (isset($cleanMeta[$labelKey]) && is_string($cleanMeta[$labelKey]) && trim($cleanMeta[$labelKey]) !== '') {
                    $entityLabel = trim($cleanMeta[$labelKey]);
                    break;
                }
            }
        }

        if ($subjectId !== null && trim($subjectId) !== '' && ! Str::isUuid($subjectId)) {
            $cleanMeta['raw_subject_id'] = trim($subjectId);
            if ($entityLabel === null) {
                $entityLabel = trim($subjectId);
            }
        }

        ActivityLogger::record(
            tenantId: $tenantId,
            actorId: $actorId,
            module: $module,
            action: $action,
            entityType: $entityType,
            entityId: $subjectId,
            entityLabel: $entityLabel,
            before: $before,
            after: $after,
            status: $status,
            severity: $severity,
            metadata: $cleanMeta,
            storeId: $storeId,
            actorRole: $actorRole,
            channel: $channel,
        );
    }

    /**
     * Record privileged platform administrator cross-tenant access.
     */
    public static function privilegedAccess(string $platformAdminId, string $action, ?string $tenantId = null, ?string $subjectId = null): void
    {
        ActivityLogger::record(
            tenantId: $tenantId,
            actorId: $platformAdminId,
            module: 'platform',
            action: 'privileged.'.$action,
            entityType: 'privileged_access',
            entityId: $subjectId,
            entityLabel: $subjectId !== null && ! Str::isUuid($subjectId) ? $subjectId : null,
            status: 'success',
            severity: 'warning',
            metadata: ['privileged' => true],
            actorRole: 'platform_admin',
            channel: 'admin',
        );
    }

    private static function deriveModule(string $action): string
    {
        $prefix = strtolower((string) strtok($action, '.'));
        if ($prefix === '') {
            return 'general';
        }

        if (isset(self::ACTION_PREFIX_TO_MODULE[$prefix])) {
            return self::ACTION_PREFIX_TO_MODULE[$prefix];
        }

        if (str_contains($action, 'settings')) {
            return 'settings';
        }

        return Str::limit($prefix, 48, '');
    }

    private static function deriveEntityType(string $action): string
    {
        $parts = explode('.', strtolower($action), 2);
        $prefix = $parts[0] ?? 'general';
        $rest = $parts[1] ?? '';

        if ($rest !== '') {
            foreach (['navigation_layout', 'portal_auth', 'legal_entity', 'payment_gateway', 'gateway', 'role', 'webhook', 'domain', 'brand'] as $known) {
                if (str_contains($rest, $known)) {
                    return $known;
                }
            }
        }

        return Str::limit($prefix !== '' ? $prefix : 'general', 64, '');
    }

    private static function deriveSeverity(string $action): string
    {
        $lower = strtolower($action);
        if (str_contains($lower, 'deleted') || str_contains($lower, 'revoked') || str_contains($lower, 'suspended') || str_contains($lower, 'impersonation') || str_contains($lower, 'privileged') || str_contains($lower, 'failed')) {
            return 'warning';
        }

        return 'info';
    }
}
