<?php

declare(strict_types=1);

use App\Support\Tenancy\RlsHelper;
use Illuminate\Database\Migrations\Migration;

/**
 * Permanently disable PostgreSQL Row-Level Security on pre-authentication tables
 * (`sessions`, `phone_otps`, `portal_otp_codes`).
 *
 * Laravel's `StartSession` middleware reads from `sessions` BEFORE authentication
 * or tenant context exists (and platform Super Admins have no tenant_id). Keeping
 * FORCE RLS on `sessions` causes `DatabaseSessionHandler::read()` under a
 * non-superuser role (`NOSUPERUSER NOBYPASSRLS`) to return 0 rows on every request,
 * resulting in immediate 401 logouts after login.
 */
return new class extends Migration
{
    public function up(): void
    {
        foreach (['sessions', 'phone_otps', 'portal_otp_codes'] as $table) {
            RlsHelper::disableRls($table);
        }
    }

    public function down(): void
    {
        // Intentionally left non-destructive: re-enabling strict tenant RLS on `sessions`
        // breaks cookie-based authentication under PostgreSQL non-superuser roles.
    }
};
