<?php

namespace Tests\Feature;

use App\Modules\Tenancy\Models\Store;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Tests\TestCase;

class Phase2ReportsV2ReconciliationTest extends TestCase
{
    use RefreshDatabase;

    private string $tenantId;

    private string $storeId;

    private string $categoryId;

    private string $unitId;

    private string $itemId;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed();

        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk();

        $this->postJson('/api/v1/platform/tenants', [
            'owner_name' => 'Beta Owner',
            'email' => 'owner@beta.test',
            'password' => 'first-pass-1',
            'business_name' => 'Beta Retail',
            'slug' => 'beta',
            'kind' => 'single_store',
            'plan_code' => 'starter',
        ])->assertCreated();

        $store = Store::query()->firstOrFail();
        $this->storeId = (string) $store->id;
        $this->tenantId = (string) $store->tenant_id;

        $this->postJson('/api/v1/auth/platform/logout')->assertOk();
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'owner@beta.test',
            'password' => 'first-pass-1',
            'slug' => 'beta',
        ])->assertOk();
        $this->changeRequiredPassword();

        $staffUserId = (string) DB::table('users')->where('email', 'owner@beta.test')->value('id');

        $this->categoryId = (string) Str::uuid();
        DB::table('tenant_categories')->insert([
            'id' => $this->categoryId,
            'tenant_id' => $this->tenantId,
            'code' => 'BEV',
            'name' => 'Beverages',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $this->unitId = (string) Str::uuid();
        DB::table('tenant_units')->insert([
            'id' => $this->unitId,
            'tenant_id' => $this->tenantId,
            'name' => 'Bottle',
            'short_name' => 'btl',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $this->itemId = (string) Str::uuid();
        DB::table('store_items')->insert([
            'id' => $this->itemId,
            'tenant_id' => $this->tenantId,
            'store_id' => $this->storeId,
            'sku' => 'BEV-001',
            'name_override' => 'Cold Brew Coffee',
            'category_id' => $this->categoryId,
            'unit_id' => $this->unitId,
            'cost_paise' => 6000, // ₹60 cost
            'reorder_point' => 10,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        DB::table('stock_balances')->insert([
            'id' => (string) Str::uuid(),
            'store_item_id' => $this->itemId,
            'store_id' => $this->storeId,
            'on_hand' => 25,
            'reserved' => 0,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        DB::table('stock_batches')->insert([
            'id' => (string) Str::uuid(),
            'tenant_id' => $this->tenantId,
            'store_item_id' => $this->itemId,
            'batch_number' => 'BATCH-CB-01',
            'expiry_date' => now()->addDays(5)->toDateString(),
            'qty_purchased' => 30,
            'qty_remaining' => 10,
            'cost_paise' => 6000,
            'status' => 'active',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $counterId = (string) DB::table('counters')->where('store_id', $this->storeId)->value('id');
        // Seed 1 completed POS sale: 2 units × ₹100 taxable + ₹18 GST = ₹218 total; COGS = 2 × ₹60 = ₹120
        $saleId = (string) Str::uuid();
        DB::table('sales')->insert([
            'id' => $saleId,
            'tenant_id' => $this->tenantId,
            'store_id' => $this->storeId,
            'counter_id' => $counterId,
            'number' => 'INV-2026-0001',
            'client_uuid' => (string) Str::uuid(),
            'status' => 'completed',
            'gst_pricing_mode' => 'exclusive',
            'channel' => 'pos',
            'cashier_id' => $staffUserId,
            'subtotal_paise' => 20000,
            'discount_paise' => 0,
            'cgst_paise' => 900,
            'sgst_paise' => 900,
            'igst_paise' => 0,
            'total_paise' => 21800,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        DB::table('sale_lines')->insert([
            'id' => (string) Str::uuid(),
            'sale_id' => $saleId,
            'store_item_id' => $this->itemId,
            'description_snapshot' => 'Cold Brew Coffee',
            'qty' => 2,
            'unit_price_paise' => 10000,
            'unit_cost_paise' => 6000,
            'discount_paise' => 0,
            'taxable_paise' => 20000,
            'gst_bps' => 900,
            'cess_bps' => 0,
            'cgst_paise' => 900,
            'sgst_paise' => 900,
            'igst_paise' => 0,
            'cess_paise' => 0,
            'line_total_paise' => 21800,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        DB::table('sale_payments')->insert([
            'id' => (string) Str::uuid(),
            'sale_id' => $saleId,
            'method' => 'upi',
            'amount_paise' => 21800,
            'change_paise' => 0,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
    }

    private function actAsTenant(): self
    {
        return $this;
    }

    public function test_all_reports_v2_reconcile_mathematically_with_source_transactions(): void
    {
        // 1. Seed default expense categories & add ₹30 operating expense
        $cats = $this->actAsTenant()->getJson('/api/v1/expense-categories')->assertOk();
        $rentCatId = collect($cats->json('data'))->first()['id'];

        $this->actAsTenant()->postJson('/api/v1/expenses', [
            'expense_category_id' => $rentCatId,
            'store_id' => $this->storeId,
            'amount_paise' => 3000, // ₹30
            'payment_mode' => 'cash',
            'expense_date' => now('Asia/Kolkata')->toDateString(),
            'notes' => 'Store utilities',
        ])->assertCreated();

        // 2. Profit & Loss Reconciliation:
        // Gross Sales (ex-tax) = ₹200 (20000), COGS = ₹120 (12000), Gross Profit = ₹80 (8000),
        // Expenses = ₹30 (3000), Net Profit = ₹50 (5000)
        $pnl = $this->actAsTenant()->getJson('/api/v1/reports/v2/profit-loss?preset=today')->assertOk();
        $pnl->assertJsonPath('data.summary.gross_sales_paise', 20000);
        $pnl->assertJsonPath('data.summary.net_revenue_paise', 20000);
        $pnl->assertJsonPath('data.summary.cogs_avg_paise', 12000);
        $pnl->assertJsonPath('data.summary.gross_profit_avg_paise', 8000);
        $pnl->assertJsonPath('data.summary.expenses_paise', 3000);
        $pnl->assertJsonPath('data.summary.net_profit_avg_paise', 5000);

        // 3. Profit by Category / Product / Unit must ALL reconcile to Gross Profit = 8000
        foreach (['category', 'product', 'unit'] as $dim) {
            $prof = $this->actAsTenant()->getJson("/api/v1/reports/v2/profit/{$dim}?preset=today")->assertOk();
            $prof->assertJsonPath('data.kpis.revenue_paise', 20000);
            $prof->assertJsonPath('data.kpis.cost_paise', 12000);
            $prof->assertJsonPath('data.kpis.profit_paise', 8000);
        }

        // 4. Payments -> Sales reconciles to ₹218 (21800) UPI
        $paySales = $this->actAsTenant()->getJson('/api/v1/reports/v2/payments/sales?preset=today')->assertOk();
        $paySales->assertJsonPath('data.kpis.payments_count', 1);
        $paySales->assertJsonPath('data.kpis.total_amount_paise', 21800);
        $paySales->assertJsonPath('data.kpis.top_paid_by', 'upi');

        // 5. Cash Flow reconciles: Inflow ₹218 (21800) - Outflow ₹30 (3000) = Net ₹188 (18800)
        $cf = $this->actAsTenant()->getJson('/api/v1/reports/v2/cash-flow?preset=today')->assertOk();
        $cf->assertJsonPath('data.kpis.total_inflows_paise', 21800);
        $cf->assertJsonPath('data.kpis.total_outflows_paise', 3000);
        $cf->assertJsonPath('data.kpis.net_cash_flow_paise', 18800);

        // 6. Stock Report reconciles: 25 units × ₹60 = ₹1,500 (150000)
        $stock = $this->actAsTenant()->getJson('/api/v1/reports/v2/stock')->assertOk();
        $stock->assertJsonPath('data.kpis.total_units', 25);
        $stock->assertJsonPath('data.kpis.cost_valuation_paise', 150000);
        $stock->assertJsonPath('data.kpis.healthy_count', 1);

        // 7. Products Report reconciles: 2 units sold, ₹200 revenue
        $prod = $this->actAsTenant()->getJson('/api/v1/reports/v2/products?preset=today')->assertOk();
        $prod->assertJsonPath('data.kpis.units_sold', 2);
        $prod->assertJsonPath('data.kpis.revenue_paise', 20000);

        // 8. Expiry Report reconciles: 1 batch expiring in 5 days (0_7 bucket), value at risk 10 × 6000 = 60000
        $exp = $this->actAsTenant()->getJson('/api/v1/reports/v2/expiry')->assertOk();
        $exp->assertJsonPath('data.kpis.expiring_30d_count', 1);
        $exp->assertJsonPath('data.kpis.value_at_risk_paise', 60000);

        // 9. POS Sales & Complete Sales reconcile to 1 sale, ₹218 (21800)
        $pos = $this->actAsTenant()->getJson('/api/v1/reports/v2/pos-sales?preset=today')->assertOk();
        $pos->assertJsonPath('data.kpis.sales_count', 1);
        $pos->assertJsonPath('data.kpis.total_sales_paise', 21800);

        $sales = $this->actAsTenant()->getJson('/api/v1/reports/v2/sales?preset=today')->assertOk();
        $sales->assertJsonPath('data.kpis.bills', 1);
        $sales->assertJsonPath('data.kpis.total_billed_paise', 21800);

        // 10. Attendance Summary endpoint responds cleanly
        $this->actAsTenant()->getJson('/api/v1/reports/v2/attendance?preset=today')->assertOk();
    }
}
