<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        // 1. Laravel Sanctum personal_access_tokens (UUID-compatible tokenable_id for PostgreSQL & SQLite)
        if (! Schema::hasTable('personal_access_tokens')) {
            Schema::create('personal_access_tokens', function (Blueprint $table) {
                $table->id();
                $table->string('tokenable_type');
                $table->string('tokenable_id', 64);
                $table->text('name');
                $table->string('token', 64)->unique();
                $table->text('abilities')->nullable();
                $table->timestamp('last_used_at')->nullable();
                $table->timestamp('expires_at')->nullable()->index();
                $table->timestamps();

                $table->index(['tokenable_type', 'tokenable_id'], 'pat_tokenable_idx');
            });
        }

        // 2. Hashed device tokens on counters (POS/Kiosk) and printers
        if (Schema::hasTable('counters') && ! Schema::hasColumn('counters', 'device_token_hash')) {
            Schema::table('counters', function (Blueprint $table) {
                $table->string('device_token_hash', 64)->nullable();
                $table->index('device_token_hash', 'counters_device_token_hash_idx');
            });
        }

        if (Schema::hasTable('printers') && ! Schema::hasColumn('printers', 'device_token_hash')) {
            Schema::table('printers', function (Blueprint $table) {
                $table->string('device_token_hash', 64)->nullable();
                $table->index('device_token_hash', 'printers_device_token_hash_idx');
            });

            if (Schema::hasColumn('printers', 'device_token')) {
                $rows = DB::table('printers')
                    ->whereNotNull('device_token')
                    ->where('device_token', '!=', '')
                    ->get(['id', 'device_token']);

                foreach ($rows as $row) {
                    $raw = trim((string) $row->device_token);
                    if ($raw === '') {
                        continue;
                    }
                    DB::table('printers')
                        ->where('id', $row->id)
                        ->update([
                            'device_token_hash' => hash('sha256', $raw),
                            'device_token' => null,
                        ]);
                }
            }
        }

        // 3. Encrypt any existing plaintext tenant supplier_email.smtp_password values at rest
        if (Schema::hasTable('tenants') && Schema::hasColumn('tenants', 'settings')) {
            $tenants = DB::table('tenants')->whereNotNull('settings')->get(['id', 'settings']);
            foreach ($tenants as $tenant) {
                $decoded = is_string($tenant->settings)
                    ? json_decode($tenant->settings, true)
                    : (is_array($tenant->settings) ? $tenant->settings : null);
                if (! is_array($decoded)) {
                    continue;
                }
                $pw = $decoded['profile']['supplier_email']['smtp_password'] ?? null;
                if (is_string($pw) && trim($pw) !== '' && ! str_starts_with($pw, 'enc:') && $pw !== '••••••••') {
                    $decoded['profile']['supplier_email']['smtp_password'] = 'enc:'.Crypt::encryptString(trim($pw));
                    DB::table('tenants')
                        ->where('id', $tenant->id)
                        ->update(['settings' => json_encode($decoded)]);
                }
            }
        }
    }

    public function down(): void
    {
        if (Schema::hasTable('printers') && Schema::hasColumn('printers', 'device_token_hash')) {
            Schema::table('printers', function (Blueprint $table) {
                $table->dropIndex('printers_device_token_hash_idx');
                $table->dropColumn('device_token_hash');
            });
        }

        if (Schema::hasTable('counters') && Schema::hasColumn('counters', 'device_token_hash')) {
            Schema::table('counters', function (Blueprint $table) {
                $table->dropIndex('counters_device_token_hash_idx');
                $table->dropColumn('device_token_hash');
            });
        }

        Schema::dropIfExists('personal_access_tokens');
    }
};
