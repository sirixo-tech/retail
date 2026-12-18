<?php

namespace Tests\Feature;

use App\Modules\Documents\Services\DocumentPdfService;
use App\Modules\Inventory\Jobs\SendDailyStockDigestJob;
use App\Modules\Notifications\Services\TenantNotificationService;
use App\Modules\Tenancy\Models\Store;
use App\Support\PlatformConfig;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Tests\TestCase;

class NotificationEnginePhase2Test extends TestCase
{
    use RefreshDatabase;

    private string $storeId;

    private string $tenantId;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed();

        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk();

        $this->postJson('/api/v1/platform/tenants', [
            'owner_name' => 'Arjun Mehta',
            'email' => 'owner@mehta.store',
            'password' => 'first-pass-1',
            'business_name' => 'Mehta Retail',
            'slug' => 'mehta',
            'kind' => 'single_store',
            'plan_code' => 'starter',
        ])->assertCreated();

        $store = Store::query()->firstOrFail();
        $this->storeId = (string) $store->id;
        $this->tenantId = (string) $store->tenant_id;

        $this->postJson('/api/v1/auth/platform/logout')->assertOk();
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'owner@mehta.store',
            'password' => 'first-pass-1',
            'slug' => 'mehta',
        ])->assertOk();
        $this->changeRequiredPassword();
    }

    public function test_tenant_notification_service_never_falls_back_to_super_admin_credentials(): void
    {
        // Configure Super Admin SMTP & WhatsApp
        PlatformConfig::put([
            'mail' => ['host' => 'smtp.superadmin.test', 'port' => 587, 'from_address' => 'auth@selfx.test'],
            'whatsapp' => ['phone_number_id' => '999999', 'access_token' => 'SA_TOKEN'],
        ]);

        // Tenant has NOT configured its own Email/WhatsApp/SMS integrations
        $svc = app(TenantNotificationService::class);
        $emailRes = $svc->sendEmail($this->tenantId, 'cust@example.com', 'Receipt', '<p>Hi</p>');
        $waRes = $svc->sendWhatsAppText($this->tenantId, '919876543210', 'Hello');
        $smsRes = $svc->sendSms($this->tenantId, '919876543210', 'Hello');

        $this->assertSame('not_configured', $emailRes['status']);
        $this->assertSame('not_configured', $waRes['status']);
        $this->assertSame('not_configured', $smsRes['status']);
    }

    public function test_document_pdf_service_generates_valid_invoice_and_po_pdfs(): void
    {
        $pdf = app(DocumentPdfService::class);

        $invoiceBytes = $pdf->renderInvoicePdf([
            'business_name' => 'Mehta Retail Pvt Ltd',
            'gstin' => '27AABCM1234F1Z5',
            'invoice_number' => 'INV-2026-0001',
            'customer_name' => 'Ravi Kumar',
            'lines' => [
                ['name' => 'Basmati Rice 5kg', 'hsn' => '1006', 'qty' => 2, 'unit_price_paise' => 50000, 'gst_bps' => 500, 'total_paise' => 105000],
            ],
            'subtotal_paise' => 100000,
            'cgst_paise' => 2500,
            'sgst_paise' => 2500,
            'total_paise' => 105000,
        ]);

        $this->assertStringStartsWith('%PDF-', $invoiceBytes);
        $this->assertGreaterThan(1000, strlen($invoiceBytes));

        $poBytes = $pdf->renderProcurementDocPdf('Purchase Order', [
            'number' => 'PO-0001',
            'buyer_name' => 'Mehta Retail',
            'supplier_name' => 'FreshMart Distributors',
            'lines' => [
                ['name' => 'Wheat Flour 10kg', 'sku' => 'WF-10', 'qty' => 10, 'unit_cost_paise' => 32000, 'tax_bps' => 500, 'subtotal_paise' => 336000],
            ],
            'total_paise' => 336000,
        ]);

        $this->assertStringStartsWith('%PDF-', $poBytes);
    }

    public function test_supplier_notification_matrix_crud_and_channel_status(): void
    {
        $get = $this->getJson('/api/v1/tenant/supplier-notifications')->assertOk();
        $this->assertTrue($get->json('data.events.po_created.email'));
        $this->assertFalse($get->json('data.channels.email.configured'));

        $this->patchJson('/api/v1/tenant/supplier-notifications', [
            'events' => [
                'po_created' => ['email' => true, 'sms' => false, 'whatsapp' => true],
                'order_delivered' => ['email' => true, 'sms' => true, 'whatsapp' => false],
            ],
        ])->assertOk()
            ->assertJsonPath('data.events.po_created.sms', false)
            ->assertJsonPath('data.events.order_delivered.whatsapp', false);
    }

    public function test_marketing_test_connection_uses_tenant_integrations_only(): void
    {
        $before = $this->postJson('/api/v1/marketing/settings/test-connection', ['channel' => 'sms'])->assertOk();
        $this->assertFalse($before->json('data.connected'));

        $this->putJson('/api/v1/integrations/sms', [
            'fields' => ['provider' => 'log', 'sender_header' => 'MEHTAR', 'dlt_entity_id' => '1201159876543210001'],
        ])->assertOk();

        $after = $this->postJson('/api/v1/marketing/settings/test-connection', ['channel' => 'sms'])->assertOk();
        $this->assertTrue($after->json('data.connected'));
        $this->assertSame('MEHTAR', $after->json('data.sender'));
    }

    public function test_daily_stock_digest_job_sends_email_via_tenant_integration(): void
    {
        // Configure Tenant Email integration
        $this->putJson('/api/v1/integrations/email', [
            'fields' => [
                'driver' => 'smtp',
                'host' => 'smtp.mehta.store',
                'port' => '587',
                'encryption' => 'tls',
                'from_email' => 'alerts@mehta.store',
                'from_name' => 'Mehta Retail',
            ],
        ])->assertOk();

        // Enable lowStockEmailAlerts on store
        $store = Store::query()->findOrFail($this->storeId);
        $settings = is_array($store->settings) ? $store->settings : [];
        $settings['tenant'] = array_merge($settings['tenant'] ?? [], [
            'lowStockEmailAlerts' => true,
            'supportEmail' => 'owner@mehta.store',
        ]);
        $store->settings = $settings;
        $store->save();

        // Seed a low-stock store_item + stock_balances
        $itemId = (string) Str::uuid();
        DB::table('store_items')->insert([
            'id' => $itemId,
            'tenant_id' => $this->tenantId,
            'store_id' => $this->storeId,
            'name_override' => 'Organic Sugar 1kg',
            'sku' => 'SUG-1KG',
            'cost_paise' => 7000,
            'track_stock' => true,
            'reorder_point' => 10,
            'status' => 'active',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        DB::table('stock_balances')->insert([
            'id' => (string) Str::uuid(),
            'store_id' => $this->storeId,
            'store_item_id' => $itemId,
            'on_hand' => 2,
            'reserved' => 0,
            'updated_at' => now(),
        ]);

        (new SendDailyStockDigestJob)->handle(app(TenantNotificationService::class));

        $this->assertDatabaseHas('notification_logs', [
            'tenant_id' => $this->tenantId,
            'channel' => 'email',
            'template' => 'inventory.daily_digest',
            'status' => 'sent',
        ]);
    }
}
