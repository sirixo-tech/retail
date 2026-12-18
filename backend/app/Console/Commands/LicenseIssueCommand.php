<?php

namespace App\Console\Commands;

use App\Support\Licensing\Ed25519LicenseService;
use Illuminate\Console\Command;
use Illuminate\Support\Str;

/**
 * Issues a tamper-resistant, offline-verifiable Ed25519 license key for a Licensed Edition client (W7.2).
 */
class LicenseIssueCommand extends Command
{
    protected $signature = 'license:issue
        {--client= : Client legal/display name}
        {--domain=* : Allowed domain(s) bound to this license}
        {--stores=10 : Maximum active retail stores}
        {--warehouses=5 : Maximum active warehouses}
        {--terminals=25 : Maximum paired POS/Kiosk terminals}
        {--staff=100 : Maximum staff accounts}
        {--products=-1 : Maximum catalog SKUs (-1 = unlimited)}
        {--modules=pos,inventory,storefront,delivery,customers,loyalty,khata,kiosk,multi_store,ai : Comma-separated enabled modules}
        {--days=365 : Validity duration in days}
        {--grace-days=14 : Offline grace days after expiry}
        {--license-id= : Optional custom license ID}
        {--secret-key= : Base64 Ed25519 secret key (falls back to SELFX_LICENSE_SECRET_KEY env)}';

    protected $description = 'Issue an offline-verifiable Ed25519 license key for a Dedicated Licensed Edition client';

    public function handle(Ed25519LicenseService $service): int
    {
        $client = trim((string) $this->option('client'));
        if ($client === '') {
            $this->error('--client is required.');

            return self::FAILURE;
        }

        $secretKey = trim((string) ($this->option('secret-key') ?: config('license.secret_key_b64', '')));
        if ($secretKey === '') {
            $this->error('Provide --secret-key or set SELFX_LICENSE_SECRET_KEY.');

            return self::FAILURE;
        }

        $domains = array_values(array_filter(array_map(
            static fn ($d) => strtolower(trim((string) $d)),
            (array) $this->option('domain'),
        )));

        $modules = array_values(array_filter(array_map(
            static fn ($m) => strtolower(trim($m)),
            explode(',', (string) $this->option('modules')),
        )));

        $days = max(1, (int) $this->option('days'));
        $licenseId = trim((string) $this->option('license-id')) ?: ('LIC-'.now()->format('Y').'-'.strtoupper(Str::random(6)));

        $payload = [
            'license_id' => $licenseId,
            'client_name' => $client,
            'edition' => 'enterprise_licensed',
            'allowed_domains' => $domains,
            'issued_at' => now()->toIso8601String(),
            'expires_at' => now()->addDays($days)->toIso8601String(),
            'offline_grace_days' => max(0, (int) $this->option('grace-days')),
            'limits' => [
                'stores' => (int) $this->option('stores'),
                'warehouses' => (int) $this->option('warehouses'),
                'terminals' => (int) $this->option('terminals'),
                'staff' => (int) $this->option('staff'),
                'products' => (int) $this->option('products'),
                'orders_per_month' => -1,
            ],
            'modules' => $modules,
        ];

        $token = $service->issue($payload, $secretKey);
        $this->line($token);

        return self::SUCCESS;
    }
}
