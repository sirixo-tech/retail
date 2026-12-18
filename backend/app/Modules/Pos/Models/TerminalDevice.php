<?php

declare(strict_types=1);

namespace App\Modules\Pos\Models;

use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Foundation\Auth\User as Authenticatable;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use Laravel\Sanctum\HasApiTokens;

/**
 * Dedicated Authenticatable principal for paired POS and Kiosk terminals (`counters` table).
 *
 * Decouples long-lived hardware device tokens from human `User` accounts (SEC-03) so that:
 * - Paired devices never inherit owner/admin credentials or permissions.
 * - Changing an owner's password never breaks paired terminals.
 * - Unpairing or deactivating a terminal immediately revokes all associated tokens.
 */
class TerminalDevice extends Authenticatable
{
    use HasApiTokens, HasUuids;

    protected $table = 'counters';

    protected $keyType = 'string';

    public $incrementing = false;

    /**
     * Runtime compatibility switch enabled solely by HydrateSessionFromHeader when a paired
     * POS terminal authenticates an allowed POS route inside the `kind:staff` middleware group.
     */
    private bool $posStaffKindCompat = false;

    /**
     * @var list<string>
     */
    protected $fillable = [
        'id',
        'store_id',
        'tenant_id',
        'name',
        'code',
        'kind',
        'status',
        'pin_hash',
        'auto_lock_enabled',
        'auto_lock_minutes',
        'settings',
        'receipt_printer_id',
        'pairing_code',
        'pairing_expires_at',
        'paired_at',
        'device_name',
        'device_fingerprint',
        'device_token_hash',
        'last_seen_at',
        'disconnected_at',
        'disconnected_by',
        'disconnected_by_name',
        'app_version',
        'platform',
        'ip_address',
        'printer_online',
    ];

    /**
     * @var list<string>
     */
    protected $hidden = [
        'pin_hash',
        'device_token_hash',
        'pairing_code',
    ];

    /**
     * @return array<string, string>
     */
    protected function casts(): array
    {
        return [
            'settings' => 'array',
            'pairing_expires_at' => 'datetime',
            'paired_at' => 'datetime',
            'last_seen_at' => 'datetime',
            'disconnected_at' => 'datetime',
            'printer_online' => 'boolean',
            'auto_lock_enabled' => 'boolean',
            'auto_lock_minutes' => 'integer',
        ];
    }

    public function newUniqueId(): string
    {
        return (string) Str::uuid7();
    }

    /**
     * @return list<string>
     */
    public function uniqueIds(): array
    {
        return ['id'];
    }

    public function isTerminalDevice(): bool
    {
        return true;
    }

    public function isPlatform(): bool
    {
        return false;
    }

    /**
     * Canonical hardware terminal kind ('kiosk' or 'pos') directly from `counters.kind`.
     */
    public function deviceKind(): string
    {
        $raw = $this->attributes['kind'] ?? null;
        $normalized = strtolower(trim((string) ($raw ?: 'pos')));

        return $normalized === 'kiosk' ? 'kiosk' : 'pos';
    }

    /**
     * Enable route-middleware compatibility for paired POS terminals hitting POS endpoints
     * registered under the `kind:staff` group. Never applies to kiosks or platform routes.
     */
    public function enablePosRouteKindCompatibility(): void
    {
        if ($this->deviceKind() === 'pos') {
            $this->posStaffKindCompat = true;
        }
    }

    public function getKindAttribute(?string $value): string
    {
        $raw = strtolower(trim((string) ($value ?: 'pos')));
        if ($this->posStaffKindCompat && $raw !== 'kiosk') {
            return 'staff';
        }

        return $raw;
    }

    public function isActivelyPaired(): bool
    {
        return $this->paired_at !== null
            && $this->disconnected_at === null
            && strtolower((string) ($this->status ?? 'active')) === 'active';
    }

    /**
     * Strictly least-privilege permission set granted to this hardware terminal.
     * Never grants owner, staff, settings, billing, export, platform, org, or finance privileges.
     *
     * @return list<string>
     */
    public function allowedPermissions(): array
    {
        if ($this->deviceKind() === 'kiosk') {
            return [
                'kiosk.order',
                'kiosk.read',
                'catalog.read',
                'printers.read',
            ];
        }

        return [
            'pos.sell',
            'pos.shift',
            'pos.print',
            'pos.read',
            'catalog.read',
            'customers.read',
            'customers.create',
            'orders.read',
            'orders.manage',
            'printers.read',
        ];
    }

    public function hasDevicePermission(string $permission): bool
    {
        $normalized = trim($permission);
        if ($normalized === '') {
            return false;
        }

        return in_array($normalized, $this->allowedPermissions(), true);
    }

    /**
     * Immediately revoke all Sanctum personal access tokens bound to this terminal,
     * including both `TerminalDevice`-owned tokens and legacy `User`-owned device tokens.
     */
    public function revokeAllTokens(): int
    {
        if (! Schema::hasTable('personal_access_tokens')) {
            return 0;
        }

        $deleted = (int) $this->tokens()->delete();

        $counterId = (string) $this->getKey();
        if ($counterId !== '') {
            $deleted += (int) DB::table('personal_access_tokens')
                ->where(function ($query) use ($counterId): void {
                    $query->where('name', 'kiosk:'.$counterId)
                        ->orWhere('name', 'like', 'kiosk:'.$counterId.':%')
                        ->orWhere('name', 'like', 'terminal:'.$counterId.':%')
                        ->orWhere('abilities', 'like', '%"counter:'.$counterId.'"%');
                })
                ->delete();
        }

        return $deleted;
    }
}
