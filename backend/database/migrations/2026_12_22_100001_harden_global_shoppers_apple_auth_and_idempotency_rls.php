<?php

declare(strict_types=1);

use App\Support\Tenancy\RlsHelper;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (Schema::hasTable('global_shoppers')) {
            Schema::table('global_shoppers', function (Blueprint $table): void {
                if (! Schema::hasColumn('global_shoppers', 'phone_verified_at')) {
                    $table->timestamp('phone_verified_at')->nullable()->after('phone_e164');
                }
                if (! Schema::hasColumn('global_shoppers', 'email_verified_at')) {
                    $table->timestamp('email_verified_at')->nullable()->after('email');
                }
                if (! Schema::hasColumn('global_shoppers', 'apple_sub')) {
                    $table->string('apple_sub', 191)->nullable()->unique('global_shoppers_apple_sub_unique')->after('google_sub');
                }
            });

            DB::table('global_shoppers')
                ->whereNotNull('google_sub')
                ->whereNull('email_verified_at')
                ->update(['email_verified_at' => DB::raw('created_at')]);

            DB::table('global_shoppers')
                ->whereNotNull('phone_e164')
                ->whereNull('password_hash')
                ->whereNull('phone_verified_at')
                ->update(['phone_verified_at' => DB::raw('created_at')]);
        }

        if (Schema::hasTable('customers')) {
            Schema::table('customers', function (Blueprint $table): void {
                if (! Schema::hasColumn('customers', 'global_shopper_id')) {
                    $table->uuid('global_shopper_id')->nullable()->index('customers_global_shopper_id_idx');
                }
                if (! Schema::hasColumn('customers', 'apple_sub')) {
                    $table->string('apple_sub', 191)->nullable()->index('customers_apple_sub_idx');
                }
            });
        }

        RlsHelper::enableRls('idempotency_keys', true);
    }

    public function down(): void
    {
        RlsHelper::enableRls('idempotency_keys', false);

        if (Schema::hasTable('customers')) {
            if (Schema::hasColumn('customers', 'apple_sub')) {
                Schema::table('customers', function (Blueprint $table): void {
                    $table->dropIndex('customers_apple_sub_idx');
                    $table->dropColumn('apple_sub');
                });
            }
            if (Schema::hasColumn('customers', 'global_shopper_id')) {
                Schema::table('customers', function (Blueprint $table): void {
                    $table->dropIndex('customers_global_shopper_id_idx');
                    $table->dropColumn('global_shopper_id');
                });
            }
        }

        if (Schema::hasTable('global_shoppers')) {
            if (Schema::hasColumn('global_shoppers', 'apple_sub')) {
                Schema::table('global_shoppers', function (Blueprint $table): void {
                    $table->dropUnique('global_shoppers_apple_sub_unique');
                    $table->dropColumn('apple_sub');
                });
            }
            if (Schema::hasColumn('global_shoppers', 'email_verified_at')) {
                Schema::table('global_shoppers', function (Blueprint $table): void {
                    $table->dropColumn('email_verified_at');
                });
            }
            if (Schema::hasColumn('global_shoppers', 'phone_verified_at')) {
                Schema::table('global_shoppers', function (Blueprint $table): void {
                    $table->dropColumn('phone_verified_at');
                });
            }
        }
    }
};
