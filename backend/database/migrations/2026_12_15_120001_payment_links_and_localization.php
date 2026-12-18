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
        if (Schema::hasTable('billing_invoices')) {
            if (Schema::hasColumn('billing_invoices', 'subscription_id')) {
                if (DB::getDriverName() === 'pgsql') {
                    DB::statement('ALTER TABLE billing_invoices ALTER COLUMN subscription_id DROP NOT NULL');
                } else {
                    Schema::table('billing_invoices', function (Blueprint $table) {
                        $table->uuid('subscription_id')->nullable()->change();
                    });
                }
            }

            Schema::table('billing_invoices', function (Blueprint $table) {
                if (! Schema::hasColumn('billing_invoices', 'payment_link_id')) {
                    $table->uuid('payment_link_id')->nullable()->index();
                }
                if (! Schema::hasColumn('billing_invoices', 'title')) {
                    $table->string('title', 180)->nullable();
                }
                if (! Schema::hasColumn('billing_invoices', 'currency')) {
                    $table->string('currency', 10)->default('INR');
                }
            });
        }

        if (! Schema::hasTable('billing_payment_links')) {
            Schema::create('billing_payment_links', function (Blueprint $table) {
                $table->uuid('id')->primary();
                $table->string('token', 64)->unique();
                $table->string('code', 32)->unique();
                $table->uuid('tenant_id')->index();
                $table->string('title', 180);
                $table->text('description')->nullable();
                $table->bigInteger('amount_paise');
                $table->string('currency', 10)->default('INR');
                $table->string('status', 24)->default('active');
                $table->timestamp('expires_at')->nullable();
                $table->string('recipient_email', 190)->nullable();
                $table->timestamp('email_sent_at')->nullable();
                $table->unsignedInteger('email_send_count')->default(0);
                $table->timestamp('paid_at')->nullable();
                $table->string('payment_gateway', 40)->nullable();
                $table->string('payment_reference', 140)->nullable();
                $table->uuid('invoice_id')->nullable()->index();
                $table->uuid('created_by')->nullable();
                $table->timestamps();

                $table->index(['tenant_id', 'status'], 'bpl_tenant_status_idx');
                $table->index('status', 'bpl_status_idx');
            });
        }

        if (! Schema::hasTable('platform_currencies')) {
            Schema::create('platform_currencies', function (Blueprint $table) {
                $table->uuid('id')->primary();
                $table->string('code', 10)->unique();
                $table->string('name', 80);
                $table->string('symbol', 16);
                $table->string('position', 10)->default('left');
                $table->unsignedSmallInteger('decimals')->default(2);
                $table->string('thousands_separator', 4)->default(',');
                $table->string('decimal_separator', 4)->default('.');
                $table->string('locale', 16)->default('en-IN');
                $table->boolean('is_default')->default(false);
                $table->boolean('is_active')->default(true);
                $table->integer('sort_order')->default(0);
                $table->timestamps();
            });
        }

        if (Schema::hasTable('platform_currencies') && DB::table('platform_currencies')->count() === 0) {
            $now = now();
            DB::table('platform_currencies')->insert([
                [
                    'id' => (string) Str::uuid7(),
                    'code' => 'INR',
                    'name' => 'Indian Rupee',
                    'symbol' => '₹',
                    'position' => 'left',
                    'decimals' => 2,
                    'thousands_separator' => ',',
                    'decimal_separator' => '.',
                    'locale' => 'en-IN',
                    'is_default' => true,
                    'is_active' => true,
                    'sort_order' => 1,
                    'created_at' => $now,
                    'updated_at' => $now,
                ],
                [
                    'id' => (string) Str::uuid7(),
                    'code' => 'USD',
                    'name' => 'US Dollar',
                    'symbol' => '$',
                    'position' => 'left',
                    'decimals' => 2,
                    'thousands_separator' => ',',
                    'decimal_separator' => '.',
                    'locale' => 'en-US',
                    'is_default' => false,
                    'is_active' => true,
                    'sort_order' => 2,
                    'created_at' => $now,
                    'updated_at' => $now,
                ],
                [
                    'id' => (string) Str::uuid7(),
                    'code' => 'EUR',
                    'name' => 'Euro',
                    'symbol' => '€',
                    'position' => 'left',
                    'decimals' => 2,
                    'thousands_separator' => ',',
                    'decimal_separator' => '.',
                    'locale' => 'en-US',
                    'is_default' => false,
                    'is_active' => true,
                    'sort_order' => 3,
                    'created_at' => $now,
                    'updated_at' => $now,
                ],
            ]);
        }

        if (! Schema::hasTable('platform_languages')) {
            Schema::create('platform_languages', function (Blueprint $table) {
                $table->uuid('id')->primary();
                $table->string('code', 16)->unique();
                $table->string('name', 80);
                $table->string('native_name', 80);
                $table->string('flag', 16)->default('US');
                $table->string('direction', 4)->default('ltr');
                $table->boolean('is_default')->default(false);
                $table->boolean('is_active')->default(true);
                $table->json('translations')->nullable();
                $table->integer('sort_order')->default(0);
                $table->timestamps();
            });
        }

        if (Schema::hasTable('platform_languages') && DB::table('platform_languages')->count() === 0) {
            $now = now();
            DB::table('platform_languages')->insert([
                [
                    'id' => (string) Str::uuid7(),
                    'code' => 'en',
                    'name' => 'English',
                    'native_name' => 'English',
                    'flag' => 'US',
                    'direction' => 'ltr',
                    'is_default' => true,
                    'is_active' => true,
                    'translations' => null,
                    'sort_order' => 1,
                    'created_at' => $now,
                    'updated_at' => $now,
                ],
                [
                    'id' => (string) Str::uuid7(),
                    'code' => 'hi',
                    'name' => 'Hindi',
                    'native_name' => 'हिन्दी',
                    'flag' => 'IN',
                    'direction' => 'ltr',
                    'is_default' => false,
                    'is_active' => true,
                    'translations' => null,
                    'sort_order' => 2,
                    'created_at' => $now,
                    'updated_at' => $now,
                ],
                [
                    'id' => (string) Str::uuid7(),
                    'code' => 'kn',
                    'name' => 'Kannada',
                    'native_name' => 'ಕನ್ನಡ',
                    'flag' => 'IN',
                    'direction' => 'ltr',
                    'is_default' => false,
                    'is_active' => true,
                    'translations' => null,
                    'sort_order' => 3,
                    'created_at' => $now,
                    'updated_at' => $now,
                ],
                [
                    'id' => (string) Str::uuid7(),
                    'code' => 'ta',
                    'name' => 'Tamil',
                    'native_name' => 'தமிழ்',
                    'flag' => 'IN',
                    'direction' => 'ltr',
                    'is_default' => false,
                    'is_active' => true,
                    'translations' => null,
                    'sort_order' => 4,
                    'created_at' => $now,
                    'updated_at' => $now,
                ],
                [
                    'id' => (string) Str::uuid7(),
                    'code' => 'te',
                    'name' => 'Telugu',
                    'native_name' => 'తెలుగు',
                    'flag' => 'IN',
                    'direction' => 'ltr',
                    'is_default' => false,
                    'is_active' => true,
                    'translations' => null,
                    'sort_order' => 5,
                    'created_at' => $now,
                    'updated_at' => $now,
                ],
                [
                    'id' => (string) Str::uuid7(),
                    'code' => 'ar',
                    'name' => 'Arabic',
                    'native_name' => 'العربية',
                    'flag' => 'SA',
                    'direction' => 'rtl',
                    'is_default' => false,
                    'is_active' => true,
                    'translations' => null,
                    'sort_order' => 6,
                    'created_at' => $now,
                    'updated_at' => $now,
                ],
            ]);
        }
    }

    public function down(): void
    {
        Schema::dropIfExists('platform_languages');
        Schema::dropIfExists('platform_currencies');
        Schema::dropIfExists('billing_payment_links');

        if (Schema::hasTable('billing_invoices')) {
            try {
                Schema::table('billing_invoices', function (Blueprint $table) {
                    $table->dropIndex('billing_invoices_payment_link_id_index');
                });
            } catch (Throwable) {
            }

            Schema::table('billing_invoices', function (Blueprint $table) {
                $drop = array_values(array_filter(
                    ['payment_link_id', 'title', 'currency'],
                    fn (string $col): bool => Schema::hasColumn('billing_invoices', $col)
                ));
                if ($drop !== []) {
                    $table->dropColumn($drop);
                }
            });
        }
    }
};
