<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;

return new class extends Migration
{
    public function up(): void
    {
        if (! Schema::hasTable('platform_config_store')) {
            Schema::create('platform_config_store', function (Blueprint $table): void {
                $table->string('key', 120)->primary();
                $table->longText('value')->nullable();
                $table->timestamps();
            });
        }

        if (! Schema::hasTable('tenant_integrations')) {
            Schema::create('tenant_integrations', function (Blueprint $table): void {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id')->index();
                $table->uuid('store_id')->nullable()->index();
                $table->string('provider', 40);
                $table->boolean('enabled')->default(true);
                $table->string('status', 30)->default('disconnected');
                $table->json('fields_json')->nullable();
                $table->longText('secrets_encrypted')->nullable();
                $table->json('tuning_json')->nullable();
                $table->json('events_json')->nullable();
                $table->json('templates_json')->nullable();
                $table->json('remote_json')->nullable();
                $table->timestamp('last_tested_at')->nullable();
                $table->timestamp('last_synced_at')->nullable();
                $table->text('last_error')->nullable();
                $table->timestamps();

                $table->unique(['tenant_id', 'provider'], 'tenant_integrations_tenant_provider_unique');
            });
        }

        // Backfill existing store-level integrations into tenant_integrations
        if (Schema::hasTable('stores')) {
            $stores = DB::table('stores')->select(['id', 'tenant_id', 'settings'])->get();
            $now = now();

            foreach ($stores as $store) {
                $settings = is_string($store->settings) ? json_decode($store->settings, true) : $store->settings;
                if (! is_array($settings)) {
                    continue;
                }
                $integrations = $settings['integrations'] ?? [];
                if (! is_array($integrations)) {
                    continue;
                }

                foreach ($integrations as $provider => $record) {
                    if (! is_string($provider) || ! is_array($record)) {
                        continue;
                    }
                    $exists = DB::table('tenant_integrations')
                        ->where('tenant_id', $store->tenant_id)
                        ->where('provider', $provider)
                        ->exists();
                    if ($exists) {
                        continue;
                    }

                    DB::table('tenant_integrations')->insert([
                        'id' => (string) Str::uuid(),
                        'tenant_id' => $store->tenant_id,
                        'store_id' => $store->id,
                        'provider' => $provider,
                        'enabled' => true,
                        'status' => (string) ($record['status'] ?? 'disconnected'),
                        'fields_json' => json_encode(is_array($record['fields'] ?? null) ? $record['fields'] : []),
                        'secrets_encrypted' => is_string($record['secret'] ?? null) && $record['secret'] !== '' ? $record['secret'] : null,
                        'tuning_json' => isset($record['tuning']) && is_array($record['tuning']) ? json_encode($record['tuning']) : null,
                        'events_json' => isset($record['events']) && is_array($record['events']) ? json_encode($record['events']) : null,
                        'templates_json' => isset($record['templates']) && is_array($record['templates']) ? json_encode($record['templates']) : null,
                        'remote_json' => isset($record['remote']) && is_array($record['remote']) ? json_encode($record['remote']) : null,
                        'last_tested_at' => $record['last_tested_at'] ?? null,
                        'last_synced_at' => $record['last_synced_at'] ?? null,
                        'last_error' => $record['last_error'] ?? null,
                        'created_at' => $now,
                        'updated_at' => $now,
                    ]);
                }
            }
        }

        // Backfill legacy supplier_email SMTP from tenants.settings into tenant_integrations (provider='email')
        if (Schema::hasTable('tenants')) {
            $tenants = DB::table('tenants')->select(['id', 'settings'])->get();
            $now = now();

            foreach ($tenants as $tenant) {
                $settings = is_string($tenant->settings) ? json_decode($tenant->settings, true) : $tenant->settings;
                $smtp = is_array($settings) ? ($settings['profile']['supplier_email'] ?? null) : null;
                if (! is_array($smtp) || empty($smtp['smtp_host']) || empty($smtp['from_email'])) {
                    continue;
                }

                $exists = DB::table('tenant_integrations')
                    ->where('tenant_id', $tenant->id)
                    ->where('provider', 'email')
                    ->exists();
                if ($exists) {
                    continue;
                }

                $secrets = [];
                if (! empty($smtp['smtp_password']) && is_string($smtp['smtp_password'])) {
                    $secrets['password'] = $smtp['smtp_password'];
                }

                DB::table('tenant_integrations')->insert([
                    'id' => (string) Str::uuid(),
                    'tenant_id' => $tenant->id,
                    'store_id' => null,
                    'provider' => 'email',
                    'enabled' => (bool) ($smtp['use_custom_smtp'] ?? true),
                    'status' => 'configured',
                    'fields_json' => json_encode([
                        'driver' => 'smtp',
                        'host' => (string) ($smtp['smtp_host'] ?? ''),
                        'port' => (string) ($smtp['smtp_port'] ?? '587'),
                        'encryption' => (string) ($smtp['smtp_encryption'] ?? 'tls'),
                        'username' => (string) ($smtp['smtp_username'] ?? ''),
                        'from_email' => (string) ($smtp['from_email'] ?? ''),
                        'from_name' => (string) ($smtp['from_name'] ?? ''),
                        'reply_to' => (string) ($smtp['reply_to'] ?? ''),
                    ]),
                    'secrets_encrypted' => $secrets !== [] ? encrypt(json_encode($secrets)) : null,
                    'created_at' => $now,
                    'updated_at' => $now,
                ]);
            }
        }
    }

    public function down(): void
    {
        Schema::dropIfExists('tenant_integrations');
        Schema::dropIfExists('platform_config_store');
    }
};
