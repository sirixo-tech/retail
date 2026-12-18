<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (Schema::hasTable('revoked_portal_tokens')) {
            return;
        }

        Schema::create('revoked_portal_tokens', function (Blueprint $table): void {
            $table->string('token_hash', 64)->primary();
            $table->string('portal_type', 32)->index();
            $table->timestamp('revoked_at');
            $table->timestamp('expires_at')->nullable()->index();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('revoked_portal_tokens');
    }
};
