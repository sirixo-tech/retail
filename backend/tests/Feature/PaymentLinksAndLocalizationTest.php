<?php

namespace Tests\Feature;

use App\Modules\Tenancy\Models\Store;
use App\Modules\Tenancy\Models\Tenant;
use App\Support\PlatformConfig;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Mail;
use Illuminate\Support\Str;
use Tests\TestCase;

class PaymentLinksAndLocalizationTest extends TestCase
{
    use RefreshDatabase;

    private function loginSuperAdmin(): void
    {
        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk();
    }

    /**
     * @return array{tenant_id: string, store_id: string, slug: string}
     */
    private function createTenantWorkspace(string $slug = 'bharat-mart', string $planCode = 'professional'): array
    {
        $email = "owner@{$slug}.store";
        $res = $this->postJson('/api/v1/platform/tenants', [
            'owner_name' => 'Store Owner',
            'email' => $email,
            'password' => 'first-pass-1',
            'business_name' => ucwords(str_replace('-', ' ', $slug)),
            'slug' => $slug,
            'kind' => 'single_store',
            'plan_code' => $planCode,
        ])->assertCreated();

        $tenantId = (string) ($res->json('data.id') ?: Tenant::query()->where('slug', $slug)->value('id'));
        $storeId = (string) Store::query()->where('tenant_id', $tenantId)->value('id');
        $publicSlug = (string) Store::query()->where('id', $storeId)->value('public_slug');

        return [
            'tenant_id' => $tenantId,
            'store_id' => $storeId,
            'slug' => $publicSlug ?: $slug,
            'email' => $email,
        ];
    }

    public function test_platform_reminders_routes_are_removed(): void
    {
        $this->seed();
        $this->loginSuperAdmin();

        $this->getJson('/api/v1/platform/reminders')->assertStatus(404);
        $this->postJson('/api/v1/platform/reminders/send', [
            'tenant_id' => (string) Str::uuid7(),
        ])->assertStatus(404);
    }

    public function test_payment_links_full_lifecycle_email_cancel_mark_paid_and_utr_approval(): void
    {
        $this->seed();
        $this->loginSuperAdmin();

        $ws = $this->createTenantWorkspace('alpha-retail', 'professional');
        $subBefore = DB::table('subscriptions')->where('tenant_id', $ws['tenant_id'])->first();
        $this->assertNotNull($subBefore);

        // 0. Graceful mail failure when SMTP is not configured: link still creates cleanly with 201
        PlatformConfig::put([]);
        $noSmtpLink = $this->postJson('/api/v1/platform/payment-links', [
            'tenant_id' => $ws['tenant_id'],
            'title' => 'Graceful Mail Fallback Check',
            'amount_paise' => 150000,
            'send_email' => true,
        ])->assertCreated();
        $this->assertFalse((bool) $noSmtpLink->json('data.email_sent'));
        $this->assertNotEmpty($noSmtpLink->json('data.email_error'));
        $this->assertSame(0, (int) $noSmtpLink->json('data.email_send_count'));
        // Cancel this helper link so stats checks below stay clean
        $this->postJson('/api/v1/platform/payment-links/'.$noSmtpLink->json('data.id').'/cancel')->assertOk();

        $capturedEmails = [];
        Mail::shouldReceive('html')
            ->andReturnUsing(function (string $html, \Closure $callback) use (&$capturedEmails) {
                $capturedEmails[] = $html;
            });

        PlatformConfig::put([
            'mail' => [
                'host' => 'smtp.example.test',
                'port' => 587,
                'from_address' => 'billing@selfx.test',
                'from_name' => 'SelfX Billing',
                'encryption' => 'tls',
            ],
            'gateways' => [
                // Disabled gateway with leftover keys MUST NEVER be exposed
                'razorpay' => [
                    'enabled' => false,
                    'key_id' => 'rzp_test_stale_disabled',
                    'key_secret' => 'rzp_secret_stale_disabled',
                ],
                'bank_transfer' => [
                    'enabled' => true,
                    'bank_name' => 'HDFC Bank',
                    'account_name' => 'SelfX Retail Technologies',
                    'account_number' => '50200012345678',
                    'ifsc' => 'HDFC0001234',
                    'upi_id' => 'selfx@hdfcbank',
                    'instructions' => 'Include payment link code in remarks.',
                ],
            ],
        ]);

        // 1. Create Payment Link #1 with email dispatch
        $created = $this->postJson('/api/v1/platform/payment-links', [
            'tenant_id' => $ws['tenant_id'],
            'title' => 'POS Hardware Onboarding & Setup Fee',
            'description' => 'One-time terminal configuration and barcode printer onboarding.',
            'amount_paise' => 590000,
            'expires_at' => now()->addDays(5)->toIso8601String(),
            'send_email' => true,
            'recipient_email' => 'accounts@alpha-retail.store',
        ])->assertCreated();

        $link1Id = (string) $created->json('data.id');
        $link1Token = (string) $created->json('data.token');
        $link1Code = (string) $created->json('data.code');

        $this->assertMatchesRegularExpression('/^PL-\d{6}-0002$/', $link1Code);
        $this->assertSame('/pay/'.$link1Token, $created->json('data.public_url'));
        $this->assertSame('active', $created->json('data.status'));
        $this->assertSame('INR', $created->json('data.currency'));
        $this->assertTrue((bool) $created->json('data.email_sent'));
        $this->assertNull($created->json('data.email_error'));
        $this->assertSame(1, (int) $created->json('data.email_send_count'));
        $this->assertNotNull($created->json('data.email_sent_at'));
        $this->assertNotEmpty($capturedEmails);
        $this->assertStringContainsString('/pay/'.$link1Token, $capturedEmails[0]);
        $this->assertStringContainsString('POS Hardware Onboarding &amp; Setup Fee', $capturedEmails[0]);
        $this->assertStringContainsString('₹5,900.00', $capturedEmails[0]);

        // 2. List & stats
        $listed = $this->getJson('/api/v1/platform/payment-links?status=active')->assertOk();
        $this->assertSame(1, $listed->json('data.stats.active_count'));
        $this->assertSame(590000, $listed->json('data.stats.outstanding_paise'));
        $this->assertSame(0, $listed->json('data.stats.paid_count'));
        $this->assertSame(0, $listed->json('data.stats.collected_paise'));
        $this->assertSame(2, $listed->json('data.stats.total_count'));
        $this->assertSame('INR', $listed->json('data.currency.code'));
        $this->assertSame('Alpha Retail', $listed->json('data.links.0.tenant_name'));

        // 3. Resend email increments email_send_count
        $resent = $this->postJson("/api/v1/platform/payment-links/{$link1Id}/send-email", [
            'recipient_email' => 'finance@alpha-retail.store',
        ])->assertOk();
        $this->assertSame(2, (int) $resent->json('data.email_send_count'));
        $this->assertSame('finance@alpha-retail.store', $resent->json('data.recipient_email'));

        // 4. Public hosted link fetch (verifies disabled Razorpay is NOT exposed, bank_transfer IS exposed)
        $pubShow = $this->getJson("/api/v1/public/payment-links/{$link1Token}")->assertOk();
        $this->assertSame('POS Hardware Onboarding & Setup Fee', $pubShow->json('data.link.title'));
        $this->assertSame('INR', $pubShow->json('data.currency.code'));
        $this->assertSame('Alpha Retail', $pubShow->json('data.tenant.name'));
        $this->assertNotEmpty($pubShow->json('data.branding.app_name'));
        $this->assertSame(['bank_transfer'], $pubShow->json('data.available_gateways'));
        $this->assertSame('selfx@hdfcbank', $pubShow->json('data.bank_transfer.upi_id'));

        // 5. Mark Link #1 as paid -> real standalone invoice created, subscription UNTOUCHED
        $marked = $this->postJson("/api/v1/platform/payment-links/{$link1Id}/mark-paid", [
            'gateway' => 'manual_bank',
            'reference' => 'NEFT202612150001',
            'notes' => 'Settled via NEFT transfer',
        ])->assertOk();

        $this->assertSame('paid', $marked->json('data.status'));
        $invoiceId = (string) $marked->json('data.invoice_id');
        $this->assertNotEmpty($invoiceId);

        $invRow = DB::table('billing_invoices')->where('id', $invoiceId)->first();
        $this->assertNotNull($invRow);
        $this->assertNull($invRow->subscription_id);
        $this->assertSame($link1Id, $invRow->payment_link_id);
        $this->assertSame('POS Hardware Onboarding & Setup Fee', $invRow->title);
        $this->assertSame('INR', $invRow->currency);
        $this->assertSame('paid', $invRow->status);
        $this->assertSame(590000, (int) $invRow->total_paise);
        $this->assertSame((int) $invRow->total_paise, (int) $invRow->subtotal_paise + (int) $invRow->tax_paise);

        // Tenant subscription MUST remain untouched!
        $subAfter = DB::table('subscriptions')->where('tenant_id', $ws['tenant_id'])->first();
        $this->assertSame($subBefore->plan_id, $subAfter->plan_id);
        $this->assertSame($subBefore->status, $subAfter->status);
        $this->assertSame($subBefore->current_period_start, $subAfter->current_period_start);
        $this->assertSame($subBefore->current_period_end, $subAfter->current_period_end);

        // Cannot cancel an already paid link
        $this->postJson("/api/v1/platform/payment-links/{$link1Id}/cancel")->assertStatus(422);

        // Invoice appears in payments-overview & invoice detail endpoint
        $overview = $this->getJson('/api/v1/platform/payments-overview')->assertOk();
        $ovInvoice = collect($overview->json('data.invoices'))->firstWhere('id', $invoiceId);
        $this->assertNotNull($ovInvoice);
        $this->assertSame($link1Code, $ovInvoice['payment_link_code']);
        $this->assertSame('manual_bank', $ovInvoice['gateway']);

        $invDetail = $this->getJson("/api/v1/platform/invoices/{$invoiceId}")->assertOk();
        $this->assertSame($invoiceId, $invDetail->json('data.id'));
        $this->assertSame('Alpha Retail', $invDetail->json('data.tenant.name'));
        $this->assertNull($invDetail->json('data.subscription'));
        $this->assertNull($invDetail->json('data.plan'));
        $this->assertSame($link1Code, $invDetail->json('data.payment_link.code'));
        $this->assertSame('INR', $invDetail->json('data.currency_meta.code'));

        // 6. Create Payment Link #2 & Cancel it
        $link2 = $this->postJson('/api/v1/platform/payment-links', [
            'tenant_id' => $ws['tenant_id'],
            'title' => 'Cancelled Custom Integration',
            'amount_paise' => 250000,
        ])->assertCreated();
        $link2Id = (string) $link2->json('data.id');
        $this->postJson("/api/v1/platform/payment-links/{$link2Id}/cancel")
            ->assertOk()
            ->assertJsonPath('data.status', 'cancelled');

        // 7. Create Payment Link #3 -> Public Bank Transfer UTR submission -> Super Admin approves UTR -> Link auto-marks paid
        $link3 = $this->postJson('/api/v1/platform/payment-links', [
            'tenant_id' => $ws['tenant_id'],
            'title' => 'Custom Data Migration Fee',
            'amount_paise' => 354000,
        ])->assertCreated();
        $link3Id = (string) $link3->json('data.id');
        $link3Token = (string) $link3->json('data.token');

        $utrRes = $this->postJson("/api/v1/public/payment-links/{$link3Token}/submit-utr", [
            'utr' => 'UTR402991827364',
            'notes' => 'Paid via IMPS from corporate account',
        ])->assertCreated();

        $utrId = (string) $utrRes->json('data.utr_id');
        $link3InvoiceId = (string) $utrRes->json('data.invoice_id');
        $this->assertSame('pending', $utrRes->json('data.status'));
        $this->assertSame('open', DB::table('billing_invoices')->where('id', $link3InvoiceId)->value('status'));
        $this->assertNull(DB::table('billing_invoices')->where('id', $link3InvoiceId)->value('subscription_id'));

        // Approve UTR -> payment link #3 automatically becomes paid!
        $this->postJson("/api/v1/platform/utrs/{$utrId}/approve", [
            'note' => 'Verified on bank statement',
        ])->assertOk();

        $link3Row = DB::table('billing_payment_links')->where('id', $link3Id)->first();
        $this->assertSame('paid', $link3Row->status);
        $this->assertSame('bank_transfer', $link3Row->payment_gateway);
        $this->assertSame('UTR402991827364', $link3Row->payment_reference);
        $this->assertSame($link3InvoiceId, $link3Row->invoice_id);
        $this->assertSame('paid', DB::table('billing_invoices')->where('id', $link3InvoiceId)->value('status'));

        // Tenant subscription STILL untouched after payment-link UTR approval
        $subFinal = DB::table('subscriptions')->where('tenant_id', $ws['tenant_id'])->first();
        $this->assertSame($subBefore->current_period_end, $subFinal->current_period_end);

        // 8. Auto-expiry check on link with past expires_at
        $expiredLink = $this->postJson('/api/v1/platform/payment-links', [
            'tenant_id' => $ws['tenant_id'],
            'title' => 'Expired Deposit Link',
            'amount_paise' => 100000,
            'expires_at' => now()->subHours(2)->toIso8601String(),
        ])->assertCreated();
        $expToken = (string) $expiredLink->json('data.token');
        $this->getJson("/api/v1/public/payment-links/{$expToken}")
            ->assertOk()
            ->assertJsonPath('data.link.status', 'expired');
    }

    public function test_public_payment_link_online_razorpay_checkout_initiate_and_confirm(): void
    {
        $this->seed();
        $this->loginSuperAdmin();

        PlatformConfig::put([
            'gateways' => [
                'razorpay' => [
                    'enabled' => true,
                    'mode' => 'test',
                    'key_id' => 'rzp_test_livekey1',
                    'key_secret' => 'rzp_secret_verify123',
                ],
                'stripe' => [
                    'enabled' => false,
                    'publishable_key' => 'pk_test_disabled',
                    'secret_key' => 'sk_test_disabled',
                ],
            ],
        ]);

        $ws = $this->createTenantWorkspace('online-pay-store', 'starter');

        $created = $this->postJson('/api/v1/platform/payment-links', [
            'tenant_id' => $ws['tenant_id'],
            'title' => 'Priority Support Retainer',
            'amount_paise' => 236000,
        ])->assertCreated();
        $token = (string) $created->json('data.token');
        $linkId = (string) $created->json('data.id');

        // Disabled Stripe must not appear; enabled Razorpay must appear
        $show = $this->getJson("/api/v1/public/payment-links/{$token}")->assertOk();
        $this->assertSame(['razorpay'], $show->json('data.available_gateways'));

        // Initiating disabled gateway fails with 422
        $this->postJson("/api/v1/public/payment-links/{$token}/initiate", [
            'gateway' => 'stripe',
        ])->assertStatus(422);

        Http::fake([
            'https://api.razorpay.com/v1/orders' => Http::response([
                'id' => 'order_RzpLink001',
                'amount' => 236000,
                'currency' => 'INR',
            ], 200),
            'https://api.razorpay.com/v1/payments/pay_RzpLink999' => Http::response([
                'id' => 'pay_RzpLink999',
                'status' => 'captured',
                'amount' => 236000,
                'order_id' => 'order_RzpLink001',
            ], 200),
        ]);

        $init = $this->postJson("/api/v1/public/payment-links/{$token}/initiate", [
            'gateway' => 'razorpay',
        ])->assertOk();

        $referenceId = (string) $init->json('data.reference_id');
        $this->assertSame('order_RzpLink001', $init->json('data.gateway_order_id'));
        $this->assertSame('rzp_test_livekey1', $init->json('data.key_id'));

        // Forged signature rejected
        $this->postJson("/api/v1/public/payment-links/{$token}/confirm", [
            'reference_id' => $referenceId,
            'payment_id' => 'pay_RzpLink999',
            'signature' => 'bad_signature_1234567890',
        ])->assertStatus(422);

        // Valid signature succeeds and creates standalone paid invoice
        $validSig = hash_hmac('sha256', 'order_RzpLink001|pay_RzpLink999', 'rzp_secret_verify123');
        $confirmed = $this->postJson("/api/v1/public/payment-links/{$token}/confirm", [
            'reference_id' => $referenceId,
            'payment_id' => 'pay_RzpLink999',
            'signature' => $validSig,
        ])->assertOk();

        $this->assertSame('paid', $confirmed->json('data.link.status'));
        $this->assertSame('paid', $confirmed->json('data.invoice.status'));
        $this->assertNull($confirmed->json('data.invoice.subscription_id'));
        $this->assertSame($linkId, $confirmed->json('data.invoice.payment_link_id'));
        $this->assertSame('razorpay', $confirmed->json('data.invoice.payment_gateway'));
        $this->assertSame('pay_RzpLink999', $confirmed->json('data.invoice.payment_reference'));
    }

    public function test_payments_overview_analytics_invoice_detail_record_payment_and_utr_period_advance(): void
    {
        $this->seed();
        $this->loginSuperAdmin();

        $ws = $this->createTenantWorkspace('analytics-mart', 'professional');

        // 1. Record offline payment via TenantController@recordPayment with a UTR
        $this->postJson("/api/v1/platform/tenants/{$ws['tenant_id']}/record-payment", [
            'utr' => 'UTRREC20260001',
            'notes' => 'Annual bank transfer verified',
        ])->assertOk();

        $subInvoice = DB::table('billing_invoices')
            ->where('tenant_id', $ws['tenant_id'])
            ->whereNotNull('subscription_id')
            ->first();
        $this->assertNotNull($subInvoice);
        $this->assertSame('paid', $subInvoice->status);
        $this->assertSame('bank_transfer', $subInvoice->payment_gateway);
        $this->assertSame('UTRREC20260001', $subInvoice->utr);
        $this->assertGreaterThan(0, (int) $subInvoice->tax_paise);
        $this->assertNotNull($subInvoice->paid_at);
        $this->assertSame('INR', $subInvoice->currency);

        // UTR recorded via recordPayment MUST be 'approved' (NOT 'pending')
        $recordedUtr = DB::table('billing_utrs')->where('utr', 'UTRREC20260001')->first();
        $this->assertNotNull($recordedUtr);
        $this->assertSame('approved', $recordedUtr->status);

        // 2. Also create a paid payment link settled via razorpay
        $pl = $this->postJson('/api/v1/platform/payment-links', [
            'tenant_id' => $ws['tenant_id'],
            'title' => 'Enterprise Add-on Setup',
            'amount_paise' => 400000,
        ])->assertCreated();
        $this->postJson('/api/v1/platform/payment-links/'.$pl->json('data.id').'/mark-paid', [
            'gateway' => 'razorpay',
            'reference' => 'pay_addon_001',
        ])->assertOk();

        // 3. Verify GET /api/v1/platform/payments-overview analytics
        $overview = $this->getJson('/api/v1/platform/payments-overview')->assertOk();
        $expectedTotalRev = (int) $subInvoice->total_paise + 400000;

        $this->assertSame($expectedTotalRev, (int) $overview->json('data.analytics.total_revenue_paise'));
        $this->assertSame($expectedTotalRev, (int) $overview->json('data.analytics.monthly_revenue_paise'));
        $this->assertSame(2, (int) $overview->json('data.analytics.total_transactions'));
        $this->assertGreaterThan(0, (int) $overview->json('data.analytics.total_tax_paise'));
        $this->assertSame(2, (int) $overview->json('data.analytics.status_counts.paid'));
        $this->assertSame(0, (int) $overview->json('data.analytics.status_counts.pending'));
        $this->assertSame('INR', $overview->json('data.currency.code'));

        $months = $overview->json('data.analytics.revenue_last_12_months');
        $this->assertCount(12, $months);
        $this->assertSame(now()->format('Y-m'), $months[11]['key']);
        $this->assertSame($expectedTotalRev, (int) $months[11]['revenue_paise']);
        $this->assertSame(2, (int) $months[11]['count']);

        $byGw = $overview->json('data.analytics.by_gateway');
        $this->assertCount(2, $byGw);
        // Ordered descending by amount_paise
        $this->assertGreaterThanOrEqual($byGw[1]['amount_paise'], $byGw[0]['amount_paise']);
        $gwKeys = array_column($byGw, 'gateway');
        $this->assertContains('razorpay', $gwKeys);
        $this->assertContains('bank_transfer', $gwKeys);

        // 4. Verify GET /api/v1/platform/invoices/{id} returns full nested tenant, subscription, plan, utrs
        $detail = $this->getJson("/api/v1/platform/invoices/{$subInvoice->id}")->assertOk();
        $this->assertSame($subInvoice->number, $detail->json('data.number'));
        $this->assertSame('Analytics Mart', $detail->json('data.tenant.name'));
        $this->assertSame($ws['email'], $detail->json('data.tenant.email'));
        $this->assertNotNull($detail->json('data.subscription.id'));
        $this->assertSame('professional', $detail->json('data.plan.code'));
        $this->assertNotEmpty($detail->json('data.plan.limits'));
        $this->assertNotEmpty($detail->json('data.plan.features'));
        $this->assertNull($detail->json('data.payment_link'));
        $this->assertCount(1, $detail->json('data.utrs'));

        // 5. Subscription UTR approval advances expired subscription period
        $sub = DB::table('subscriptions')->where('tenant_id', $ws['tenant_id'])->first();
        DB::table('subscriptions')->where('id', $sub->id)->update([
            'status' => 'past_due',
            'current_period_start' => now()->subDays(45),
            'current_period_end' => now()->subDays(15),
        ]);
        $utrId = (string) Str::uuid7();
        DB::table('billing_utrs')->insert([
            'id' => $utrId,
            'tenant_id' => $ws['tenant_id'],
            'invoice_id' => null,
            'utr' => 'UTRRENEWAL2026',
            'amount_paise' => 176882,
            'status' => 'pending',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $this->postJson("/api/v1/platform/utrs/{$utrId}/approve")->assertOk();
        $refreshedSub = DB::table('subscriptions')->where('id', $sub->id)->first();
        $this->assertSame('active', $refreshedSub->status);
        $this->assertTrue(Carbon::parse((string) $refreshedSub->current_period_end)->isFuture());
    }

    public function test_currencies_and_languages_crud_with_guardrails_and_platform_config_sync(): void
    {
        $this->seed();
        $this->loginSuperAdmin();

        // 1. Seeded Currencies
        $currList = $this->getJson('/api/v1/platform/currencies')->assertOk();
        $codes = collect($currList->json('data.currencies'))->pluck('code')->all();
        $this->assertContains('INR', $codes);
        $this->assertContains('USD', $codes);
        $this->assertContains('EUR', $codes);
        $this->assertSame('INR', $currList->json('data.default_currency.code'));

        $inrId = (string) collect($currList->json('data.currencies'))->firstWhere('code', 'INR')['id'];

        // 2. Create GBP
        $gbp = $this->postJson('/api/v1/platform/currencies', [
            'code' => 'GBP',
            'name' => 'British Pound',
            'symbol' => '£',
            'position' => 'left',
            'decimals' => 2,
            'locale' => 'en-GB',
        ])->assertCreated();
        $gbpId = (string) $gbp->json('data.id');
        $this->assertSame('GBP', $gbp->json('data.code'));

        // 3. Promote GBP to default -> syncs PlatformConfig['general']['default_currency']
        $this->putJson("/api/v1/platform/currencies/{$gbpId}", [
            'is_default' => true,
        ])->assertOk()->assertJsonPath('data.is_default', true);
        $this->assertSame('GBP', PlatformConfig::all()['general']['default_currency'] ?? null);

        // 4. Cannot delete default currency
        $this->deleteJson("/api/v1/platform/currencies/{$gbpId}")->assertStatus(422);

        // 5. Restore INR default and delete GBP
        $this->putJson("/api/v1/platform/currencies/{$inrId}", ['is_default' => true])->assertOk();
        $this->assertSame('INR', PlatformConfig::all()['general']['default_currency'] ?? null);
        $this->deleteJson("/api/v1/platform/currencies/{$gbpId}")
            ->assertOk()
            ->assertJsonPath('data.deleted', true);

        // 6. Seeded Languages + Available Catalog
        $langList = $this->getJson('/api/v1/platform/languages')->assertOk();
        $langCodes = collect($langList->json('data.languages'))->pluck('code')->all();
        foreach (['en', 'hi', 'kn', 'ta', 'te', 'ar'] as $expectedCode) {
            $this->assertContains($expectedCode, $langCodes);
        }
        $this->assertSame(6, $langList->json('data.stats.total'));
        $this->assertSame(1, $langList->json('data.stats.rtl_count'));
        $this->assertSame('en', $langList->json('data.stats.default_code'));
        $catalogCodes = collect($langList->json('data.available_catalog'))->pluck('code')->all();
        $this->assertContains('ml', $catalogCodes);
        $this->assertContains('fr', $catalogCodes);
        $this->assertNotContains('en', $catalogCodes);

        $enId = (string) collect($langList->json('data.languages'))->firstWhere('code', 'en')['id'];

        // 7. Create French with translations
        $fr = $this->postJson('/api/v1/platform/languages', [
            'code' => 'fr',
            'name' => 'French',
            'native_name' => 'Français',
            'flag' => 'FR',
            'direction' => 'ltr',
            'translations' => ['cart' => 'Panier', 'checkout' => 'Commander'],
        ])->assertCreated();
        $frId = (string) $fr->json('data.id');
        $this->assertSame('Panier', $fr->json('data.translations.cart'));

        // 8. Edit French translations & set default
        $this->putJson("/api/v1/platform/languages/{$frId}", [
            'is_default' => true,
            'translations' => ['cart' => 'Mon Panier', 'checkout' => 'Passer la commande'],
        ])->assertOk()
            ->assertJsonPath('data.is_default', true)
            ->assertJsonPath('data.translations.cart', 'Mon Panier');
        $this->assertSame('fr', PlatformConfig::all()['languages']['default_language'] ?? null);

        // 9. Cannot delete default language
        $this->deleteJson("/api/v1/platform/languages/{$frId}")->assertStatus(422);

        // 10. Restore English default and delete French
        $this->putJson("/api/v1/platform/languages/{$enId}", ['is_default' => true])->assertOk();
        $this->deleteJson("/api/v1/platform/languages/{$frId}")
            ->assertOk()
            ->assertJsonPath('data.deleted', true);
    }

    public function test_public_localization_and_store_settings_sync_and_active_filtering(): void
    {
        $this->seed();

        // 1. Public localization catalog without auth
        $pubLoc = $this->getJson('/api/v1/public/localization')->assertOk();
        $this->assertSame('INR', $pubLoc->json('data.default_currency.code'));
        $this->assertSame('en', $pubLoc->json('data.default_language.code'));
        $this->assertCount(3, $pubLoc->json('data.currencies'));
        $this->assertCount(6, $pubLoc->json('data.languages'));

        // 2. Create store tenant as Super Admin, then log in as Store Owner
        $this->loginSuperAdmin();
        $ws = $this->createTenantWorkspace('global-bazaar', 'professional');
        $this->postJson('/api/v1/auth/platform/logout')->assertOk();

        $this->postJson('/api/v1/auth/staff/login', [
            'email' => $ws['email'],
            'password' => 'first-pass-1',
            'slug' => 'global-bazaar',
        ])->assertOk();
        $this->changeRequiredPassword();

        // 3. GET receipt settings includes localization
        $receiptGet = $this->getJson("/api/v1/stores/{$ws['store_id']}/receipt")->assertOk();
        $this->assertSame('INR', $receiptGet->json('data.localization.currency_code'));
        $this->assertSame('en', $receiptGet->json('data.localization.default_language'));

        // 4. PUT receipt settings updates localization & syncs tenants.currency + tenant_settings.currency
        $receiptPut = $this->putJson("/api/v1/stores/{$ws['store_id']}/receipt", [
            'localization' => [
                'currency_code' => 'USD',
                'default_language' => 'hi',
                'enabled_languages' => ['en', 'hi', 'ta'],
                'show_language_switcher' => true,
            ],
        ])->assertOk();

        $this->assertSame('USD', $receiptPut->json('data.localization.currency_code'));
        $this->assertSame('hi', $receiptPut->json('data.localization.default_language'));
        $this->assertSame(['en', 'hi', 'ta'], $receiptPut->json('data.localization.enabled_languages'));
        $this->assertSame('USD', DB::table('tenants')->where('id', $ws['tenant_id'])->value('currency'));
        $this->assertSame('USD', Store::query()->findOrFail($ws['store_id'])->settings['tenant']['currency'] ?? null);

        // 5. Public storefront reflects synced currency & enabled languages
        $storefront1 = $this->getJson("/api/v1/public/stores/{$ws['slug']}")->assertOk();
        $this->assertSame('USD', $storefront1->json('data.currency.code'));
        $this->assertSame('$', $storefront1->json('data.currency.symbol'));
        $this->assertSame('USD', $storefront1->json('data.localization.currency.code'));
        $this->assertSame('hi', $storefront1->json('data.localization.default_language'));
        $this->assertSame(['en', 'hi', 'ta'], $storefront1->json('data.localization.enabled_language_codes'));
        $this->assertTrue((bool) $storefront1->json('data.localization.show_language_switcher'));

        // 6. Updating tenant_settings.currency ("EUR (€)") also syncs tenants.currency & localization
        $this->putJson("/api/v1/stores/{$ws['store_id']}/receipt", [
            'tenant_settings' => [
                'currency' => 'EUR (€)',
            ],
        ])->assertOk()->assertJsonPath('data.localization.currency_code', 'EUR');
        $this->assertSame('EUR', DB::table('tenants')->where('id', $ws['tenant_id'])->value('currency'));

        // 7. Super Admin deactivates 'ta' language and 'EUR' currency -> storefront strictly filters them out!
        $this->postJson('/api/v1/auth/staff/logout')->assertOk();
        $this->loginSuperAdmin();

        $taId = (string) DB::table('platform_languages')->where('code', 'ta')->value('id');
        $eurId = (string) DB::table('platform_currencies')->where('code', 'EUR')->value('id');

        $this->putJson("/api/v1/platform/languages/{$taId}", ['is_active' => false])->assertOk();
        $this->putJson("/api/v1/platform/currencies/{$eurId}", ['is_active' => false])->assertOk();

        // Public catalog excludes deactivated EUR & ta
        $pubLocAfter = $this->getJson('/api/v1/public/localization')->assertOk();
        $this->assertNotContains('EUR', collect($pubLocAfter->json('data.currencies'))->pluck('code')->all());
        $this->assertNotContains('ta', collect($pubLocAfter->json('data.languages'))->pluck('code')->all());

        // Public storefront filters out deactivated 'ta' and falls back from deactivated 'EUR' to default 'INR'
        $storefront2 = $this->getJson("/api/v1/public/stores/{$ws['slug']}")->assertOk();
        $this->assertSame('INR', $storefront2->json('data.currency.code'));
        $this->assertSame('INR', $storefront2->json('data.localization.currency.code'));
        $this->assertSame(['en', 'hi'], $storefront2->json('data.localization.enabled_language_codes'));

        // Store staff cannot save deactivated currency or language (422)
        $this->postJson('/api/v1/auth/platform/logout')->assertOk();
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => $ws['email'],
            'password' => 'second-pass-1',
            'slug' => 'global-bazaar',
        ])->assertOk();

        $this->putJson("/api/v1/stores/{$ws['store_id']}/receipt", [
            'localization' => ['currency_code' => 'EUR'],
        ])->assertStatus(422);

        $this->putJson("/api/v1/stores/{$ws['store_id']}/receipt", [
            'localization' => ['enabled_languages' => ['en', 'ta']],
        ])->assertStatus(422);
    }
}
