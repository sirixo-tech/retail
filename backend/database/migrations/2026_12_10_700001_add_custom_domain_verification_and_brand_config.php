<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Phase 7 (W7.1 + W7.2): Custom-domain verification metadata & white-label brand config on tenants.
 * Note: `tenants.custom_domain` already exists from 2026_10_21_500000_add_organization_id_to_tenants.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('tenants', function (Blueprint $table): void {
            if (! Schema::hasColumn('tenants', 'custom_domain_verified_at')) {
                $table->timestamp('custom_domain_verified_at')->nullable();
            }
            if (! Schema::hasColumn('tenants', 'custom_domain_verification_token')) {
                $table->string('custom_domain_verification_token', 64)->nullable();
            }
            if (! Schema::hasColumn('tenants', 'brand_config')) {
                $table->json('brand_config')->nullable();
            }
        });
    }

    public function down(): void
    {
        Schema::table('tenants', function (Blueprint $table): void {
            $drop = [];
            foreach (['custom_domain_verified_at', 'custom_domain_verification_token', 'brand_config'] as $col) {
                if (Schema::hasColumn('tenants', $col)) {
                    $drop[] = $col;
                }
            }
            if ($drop !== []) {
                $table->dropColumn($drop);
            }
        });
    }
};
