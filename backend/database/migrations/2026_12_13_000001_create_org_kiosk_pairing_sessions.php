<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (! Schema::hasTable('organization_kiosk_pairing_sessions')) {
            Schema::create('organization_kiosk_pairing_sessions', function (Blueprint $table): void {
                $table->uuid('id')->primary();
                $table->string('code', 12)->unique();
                $table->string('poll_token_hash', 128);
                $table->string('status', 24)->default('pending'); // pending | paired | consumed | expired
                $table->string('device_name', 120)->nullable();
                $table->string('device_fingerprint', 120)->nullable();
                $table->string('app_version', 40)->nullable();
                $table->uuid('organization_id')->nullable();
                $table->uuid('kiosk_id')->nullable();
                $table->text('handoff_token_encrypted')->nullable();
                $table->uuid('claimed_by_user_id')->nullable();
                $table->timestamp('claimed_at')->nullable();
                $table->timestamp('expires_at');
                $table->timestamps();

                $table->index(['status', 'expires_at'], 'org_kp_status_exp_idx');
                $table->index('organization_id', 'org_kp_org_idx');
            });
        }
    }

    public function down(): void
    {
        Schema::dropIfExists('organization_kiosk_pairing_sessions');
    }
};
