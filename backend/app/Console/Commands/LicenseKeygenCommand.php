<?php

namespace App\Console\Commands;

use App\Support\Licensing\Ed25519LicenseService;
use Illuminate\Console\Command;

/**
 * Generates an Ed25519 keypair for signing & offline-verifying Licensed Edition keys (W7.2).
 */
class LicenseKeygenCommand extends Command
{
    protected $signature = 'license:keygen {--json : Output JSON only}';

    protected $description = 'Generate an Ed25519 keypair for SelfX Licensed Edition license signing and verification';

    public function handle(Ed25519LicenseService $service): int
    {
        $kp = $service->generateKeypair();

        if ($this->option('json')) {
            $this->line((string) json_encode($kp, JSON_PRETTY_PRINT));

            return self::SUCCESS;
        }

        $this->info('Ed25519 License Keypair Generated:');
        $this->line('SELFX_LICENSE_PUBLIC_KEY='.$kp['public_key_b64']);
        $this->warn('SELFX_LICENSE_SECRET_KEY (STORE ONLY IN KMS/SECRETS MANAGER, NEVER ON CLIENT SERVERS):');
        $this->line($kp['secret_key_b64']);

        return self::SUCCESS;
    }
}
