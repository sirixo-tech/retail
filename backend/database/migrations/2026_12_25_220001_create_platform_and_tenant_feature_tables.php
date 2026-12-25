<?php

declare(strict_types=1);

use App\Support\Tenancy\RlsHelper;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (! Schema::hasTable('platform_feature_states')) {
            Schema::create('platform_feature_states', function (Blueprint $table): void {
                $table->string('feature_key', 80)->primary();
                $table->boolean('global_enabled')->default(true);
                $table->uuid('updated_by')->nullable();
                $table->timestamps();
            });
        }

        if (! Schema::hasTable('tenant_business_feature_overrides')) {
            Schema::create('tenant_business_feature_overrides', function (Blueprint $table): void {
                $table->uuid('id')->primary();
                $table->uuid('tenant_id')->index();
                $table->string('feature_key', 80);
                $table->boolean('enabled')->default(true);
                $table->uuid('updated_by')->nullable();
                $table->timestamps();

                $table->unique(['tenant_id', 'feature_key']);
            });
        }

        RlsHelper::enableRls('tenant_business_feature_overrides');
    }

    public function down(): void
    {
        RlsHelper::disableRls('tenant_business_feature_overrides');
        Schema::dropIfExists('tenant_business_feature_overrides');
        Schema::dropIfExists('platform_feature_states');
    }
};
