<?php

namespace Tests\Feature;

use App\Modules\Documents\Services\DocumentPdfService;
use App\Modules\Printing\Data\BlockTemplate;
use App\Modules\Printing\Drivers\EscposDriver;
use App\Modules\Printing\Drivers\TsplDriver;
use App\Modules\Printing\Drivers\ZplDriver;
use App\Support\BrandConfig;
use App\Support\ErrorTelemetry;
use App\Support\PortalTokenRevocation;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Tests\TestCase;

class Batch2HardeningTest extends TestCase
{
    use RefreshDatabase;

    public function test_pr2d_zpl_tspl_indic_escpos_and_gst_invoice_challan_pdfs(): void
    {
        // 1. ZPL emits ^PW and ^LL and sanitizes ₹ -> Rs.
        $zpl = (new ZplDriver)->compileProductLabel([
            'store_name' => 'Annapurna Mart',
            'name' => 'Ghee ₹550 Pack',
            'barcode' => '8901234567890',
            'mrp_paise' => 55000,
            'width_mm' => 50,
            'height_mm' => 30,
        ]);
        $this->assertStringContainsString('^PW400', $zpl);
        $this->assertStringContainsString('^LL240', $zpl);
        $this->assertStringNotContainsString('₹', $zpl);

        // 2. TSPL dynamically scales Y coordinates for compact 18mm labels & sanitizes ₹
        $tspl = (new TsplDriver)->compileProductLabel([
            'store_name' => 'Mart',
            'name' => 'Salt ₹20',
            'barcode' => '8901234567890',
            'selling_price_paise' => 2000,
            'width_mm' => 40,
            'height_mm' => 18,
            'net_weight' => '500g',
        ]);
        $this->assertStringContainsString('SIZE 40 mm, 18 mm', $tspl);
        $this->assertStringNotContainsString('TEXT 16,174', $tspl);
        $this->assertStringNotContainsString('₹', $tspl);

        // 3. EscposDriver detects all Indic scripts (Tamil, Kannada, Malayalam, Telugu, Hindi)
        $tpl = new BlockTemplate(
            blocks: [
                (object) ['type' => 'text', 'content' => 'नमस्ते வணக்கம் నమస్కారం ಕನ್ನಡ മലയാളം', 'align' => 'center'],
            ],
            paperWidth: 80,
        );
        $plan = (new EscposDriver)->compile($tpl, []);
        $this->assertTrue((bool) ($plan->metadata['requires_rasterization'] ?? false));
        $locales = (array) ($plan->metadata['raster_locales'] ?? []);
        foreach (['hi', 'ta', 'te', 'kn', 'ml'] as $code) {
            $this->assertContains($code, $locales);
        }

        // 4. DocumentPdfService A4 GST Invoice includes Gross, Less Discount, Taxable Value & HSN Summary
        $docSvc = new DocumentPdfService;
        $invPdf = $docSvc->renderInvoicePdf([
            'business_name' => 'Annapurna Mart',
            'invoice_number' => 'INV-2026-001',
            'subtotal_paise' => 9000,
            'discount_paise' => 1000,
            'cgst_paise' => 450,
            'sgst_paise' => 450,
            'total_paise' => 9900,
            'lines' => [
                ['name' => 'Organic Rice', 'hsn' => '1006', 'qty' => 2, 'unit_price_paise' => 5000, 'gst_bps' => 1000, 'total_paise' => 9900],
            ],
        ]);
        $invText = str_replace("\x00", '', $invPdf);
        $this->assertStringStartsWith('%PDF', $invPdf);
        $this->assertStringContainsString('Taxable Value', $invText);
        $this->assertStringContainsString('Pre-Tax Applied', $invText);
        $this->assertStringContainsStringIgnoringCase('GST / HSN Tax Breakup Summary', $invText);

        // 5. Transfer Delivery Challan PDF renders cleanly
        $challanPdf = $docSvc->renderTransferChallanPdf([
            'transfer_number' => 'TR-2026-009',
            'from_store_name' => 'Central Warehouse',
            'to_store_name' => 'Indiranagar Store',
            'vehicle_number' => 'KA-01-AB-1234',
            'lines' => [
                ['name' => 'Coffee Beans', 'sku' => 'COF-1', 'hsn' => '0901', 'qty' => 10, 'unit_cost_paise' => 40000, 'value_paise' => 400000],
            ],
        ]);
        $challanText = str_replace("\x00", '', $challanPdf);
        $this->assertStringStartsWith('%PDF', $challanPdf);
        $this->assertStringContainsString('STOCK TRANSFER DELIVERY CHALLAN', $challanText);
        $this->assertStringContainsString('TR-2026-009', $challanText);
    }

    public function test_pr2f_persistent_portal_revocation_survives_cache_flush_and_telemetry_scrubs_secrets(): void
    {
        $rawToken = 'portal.secret.token.'.Str::random(24);
        PortalTokenRevocation::revoke('customer', $rawToken, now()->addDay());
        $this->assertTrue(PortalTokenRevocation::isRevoked('customer', $rawToken));

        // Even after a complete Redis/Cache flush, PostgreSQL/SQLite persistence still rejects the token
        Cache::flush();
        $this->assertTrue(PortalTokenRevocation::isRevoked('customer', $rawToken));
        $this->assertFalse(PortalTokenRevocation::isRevoked('driver', $rawToken));

        // ErrorTelemetry PII/secret scrubbing
        $scrubbed = ErrorTelemetry::scrubArray([
            'email' => 'owner@test.com',
            'password' => 'SuperSecret123',
            'key_secret' => 'rzp_live_secret999',
            'nested' => ['portal_token' => 'abc.def'],
        ]);
        $this->assertSame('[REDACTED]', $scrubbed['password']);
        $this->assertSame('[REDACTED]', $scrubbed['key_secret']);
        $this->assertSame('[REDACTED]', $scrubbed['nested']['portal_token']);
        $this->assertSame('owner@test.com', $scrubbed['email']);

        $scrubbedMsg = ErrorTelemetry::scrubText('Upstream error with Bearer eyJhbGciOiJIUzI1NiJ9.abc.def and rzp_live_123456789');
        $this->assertStringNotContainsString('eyJhbGciOiJIUzI1NiJ9', $scrubbedMsg);
        $this->assertStringNotContainsString('rzp_live_123456789', $scrubbedMsg);
    }

    public function test_pr2b_reserved_subdomains_block_critical_app_routes(): void
    {
        foreach (['superadmin', 'login', 'pay', 'store', 'org', 'pos', 'kiosk', 'impersonate', 'reset-password'] as $reserved) {
            $this->assertTrue(BrandConfig::isReservedSubdomain($reserved), "Expected {$reserved} to be reserved");
        }
        $this->assertFalse(BrandConfig::isReservedSubdomain('annapurna-fresh-mart'));
    }

    public function test_pr2f_impersonation_ticket_is_single_use_and_blocks_suspended_admin_restore(): void
    {
        $this->seed();
        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk();

        $tenantRes = $this->postJson('/api/v1/platform/tenants', [
            'business_name' => 'Impersonate Test Mart',
            'owner_name' => 'Meera',
            'email' => 'meera@imp-test.store',
            'password' => 'StrongPass123!',
            'slug' => 'imp-test-mart',
            'kind' => 'single_store',
            'plan_code' => 'professional',
        ])->assertCreated();
        $tenantId = (string) $tenantRes->json('data.id');

        $startRes = $this->postJson("/api/v1/platform/tenants/{$tenantId}/impersonate")->assertOk();
        $ticket = (string) $startRes->json('data.ticket');
        $this->assertNotEmpty($ticket);

        // First accept succeeds
        $this->postJson('/api/v1/auth/impersonation/accept', ['ticket' => $ticket])->assertOk();

        // Replay of the exact same ticket fails with 401
        $this->postJson('/api/v1/auth/impersonation/accept', ['ticket' => $ticket])->assertStatus(401);

        // Suspend original platform admin mid-impersonation -> stop() MUST refuse restoring session (403)
        DB::table('users')->where('email', 'admin@selfx.test')->update(['status' => 'suspended']);
        $this->postJson('/api/v1/auth/impersonation/stop')
            ->assertStatus(403)
            ->assertJsonPath('error.code', 'auth.suspended');
    }
}
