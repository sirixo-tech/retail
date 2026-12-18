<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (! Schema::hasTable('global_shoppers')) {
            Schema::create('global_shoppers', function (Blueprint $table): void {
                $table->uuid('id')->primary();
                $table->string('name', 120)->nullable();
                $table->string('phone_e164', 32)->nullable()->unique('global_shoppers_phone_e164_unique');
                $table->string('email', 191)->nullable()->unique('global_shoppers_email_unique');
                $table->string('password_hash')->nullable();
                $table->string('google_sub', 191)->nullable()->unique('global_shoppers_google_sub_unique');
                $table->string('avatar_url', 500)->nullable();
                $table->timestamp('deletion_requested_at')->nullable();
                $table->timestamp('deletion_scheduled_for')->nullable();
                $table->text('deletion_reason')->nullable();
                $table->softDeletes();
                $table->timestamps();
            });
        }

        if (! Schema::hasTable('global_shopper_sessions')) {
            Schema::create('global_shopper_sessions', function (Blueprint $table): void {
                $table->uuid('id')->primary();
                $table->uuid('shopper_id')->index('gss_shopper_id_idx');
                $table->string('token_hash', 64)->unique('gss_token_hash_unique');
                // otp | password | google | firebase
                $table->string('auth_provider', 32)->default('otp');
                $table->string('user_agent', 255)->nullable();
                $table->string('ip_address', 64)->nullable();
                $table->timestamp('last_used_at')->nullable();
                $table->timestamp('expires_at');
                $table->timestamp('revoked_at')->nullable();
                $table->timestamps();

                $table->index(['shopper_id', 'revoked_at', 'expires_at'], 'gss_shopper_active_idx');
            });
        }

        if (! Schema::hasTable('global_shopper_addresses')) {
            Schema::create('global_shopper_addresses', function (Blueprint $table): void {
                $table->uuid('id')->primary();
                $table->uuid('shopper_id')->index('gsa_shopper_id_idx');
                // Home | Work | Other
                $table->string('label', 32)->default('Home');
                $table->string('recipient_name', 120)->nullable();
                $table->string('recipient_phone', 32)->nullable();
                $table->string('line1', 255);
                $table->string('line2', 255)->nullable();
                $table->string('landmark', 180)->nullable();
                $table->string('city', 100)->nullable();
                $table->string('state', 100)->nullable();
                $table->string('pincode', 16)->nullable();
                $table->decimal('latitude', 10, 7)->nullable();
                $table->decimal('longitude', 10, 7)->nullable();
                $table->boolean('is_default')->default(false);
                $table->softDeletes();
                $table->timestamps();

                $table->index(['shopper_id', 'is_default', 'deleted_at'], 'gsa_shopper_default_idx');
            });
        }

        if (! Schema::hasTable('global_shopper_push_tokens')) {
            Schema::create('global_shopper_push_tokens', function (Blueprint $table): void {
                $table->uuid('id')->primary();
                $table->uuid('shopper_id')->index('gspt_shopper_id_idx');
                $table->string('token', 512)->unique('gspt_token_unique');
                // android | ios | web
                $table->string('platform', 16)->default('android');
                $table->timestamp('last_seen_at')->nullable();
                $table->timestamps();
            });
        }

        if (! Schema::hasTable('global_shopper_otps')) {
            Schema::create('global_shopper_otps', function (Blueprint $table): void {
                $table->uuid('id')->primary();
                $table->string('phone_e164', 32)->index('gso_phone_e164_idx');
                $table->string('code_hash', 128);
                $table->unsignedInteger('attempts')->default(0);
                $table->timestamp('expires_at');
                $table->timestamp('consumed_at')->nullable();
                $table->timestamps();

                $table->index(['phone_e164', 'consumed_at', 'expires_at'], 'gso_phone_active_idx');
            });
        }
    }

    public function down(): void
    {
        Schema::dropIfExists('global_shopper_otps');
        Schema::dropIfExists('global_shopper_push_tokens');
        Schema::dropIfExists('global_shopper_addresses');
        Schema::dropIfExists('global_shopper_sessions');
        Schema::dropIfExists('global_shoppers');
    }
};
