<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (! Schema::hasTable('deliveries')) {
            return;
        }

        $addOtpEncrypted = ! Schema::hasColumn('deliveries', 'otp_encrypted');
        $addProofPhotoUrl = ! Schema::hasColumn('deliveries', 'proof_photo_url');

        if ($addOtpEncrypted || $addProofPhotoUrl) {
            Schema::table('deliveries', function (Blueprint $table) use ($addOtpEncrypted, $addProofPhotoUrl): void {
                if ($addOtpEncrypted) {
                    $table->text('otp_encrypted')->nullable();
                }
                if ($addProofPhotoUrl) {
                    $table->string('proof_photo_url', 512)->nullable();
                }
            });
        }
    }

    public function down(): void
    {
        if (! Schema::hasTable('deliveries')) {
            return;
        }

        Schema::table('deliveries', function (Blueprint $table): void {
            if (Schema::hasColumn('deliveries', 'otp_encrypted')) {
                $table->dropColumn('otp_encrypted');
            }
            if (Schema::hasColumn('deliveries', 'proof_photo_url')) {
                $table->dropColumn('proof_photo_url');
            }
        });
    }
};
