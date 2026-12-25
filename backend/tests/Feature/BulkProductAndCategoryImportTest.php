<?php

declare(strict_types=1);

namespace Tests\Feature;

use App\Jobs\ProcessTenantCatalogImportJob;
use App\Modules\Inventory\Http\Controllers\TenantCatalogController;
use App\Modules\Tenancy\Models\Store;
use App\Support\SimpleXlsx;
use App\Support\Tenancy\TenantContext;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Queue;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Tests\TestCase;
use ZipArchive;

class BulkProductAndCategoryImportTest extends TestCase
{
    use RefreshDatabase;

    private string $tenantId = '';

    private string $storeId = '';

    private function bootTenant(
        string $business = 'Bulk Import Mart',
        string $email = 'owner@bulkimport.in',
        string $planCode = 'professional',
    ): void {
        $this->seed();

        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk();

        $slug = Str::slug($business).'-'.Str::lower(Str::random(5));
        $created = $this->postJson('/api/v1/platform/tenants', [
            'owner_name' => 'Aarav Patel',
            'email' => $email,
            'password' => 'first-pass-1',
            'business_name' => $business,
            'slug' => $slug,
            'kind' => 'single_store',
            'plan_code' => $planCode,
        ])->assertCreated();

        $this->tenantId = (string) ($created->json('data.id') ?: DB::table('tenants')->where('slug', $slug)->value('id'));
        $this->storeId = (string) Store::query()->where('tenant_id', $this->tenantId)->value('id');

        $this->postJson('/api/v1/auth/platform/logout')->assertOk();

        $this->postJson('/api/v1/auth/staff/login', [
            'email' => $email,
            'password' => 'first-pass-1',
            'slug' => $slug,
        ])->assertOk();

        $this->changeRequiredPassword();
    }

    public function test_csv_edge_cases_utf8_bom_semicolon_quoted_commas_empty_and_sub_category_hierarchy(): void
    {
        $this->bootTenant();

        // 1. Excel UTF-8 BOM + quoted commas + leading-zero barcode + parent/sub-category hierarchy (via multipart file upload)
        $bomCsv = "\xEF\xBB\xBFname,sku,selling_price,mrp,cost,category,sub_category,brand,unit,gst_rate,hsn,opening_stock,reorder_level,description\n"
            ."\"Amul Butter, Salted 500g\",0089012345678,285,295,250,Dairy,Butter & Cheese,Amul,pc,12,0405,20,5,\"Pasteurised, salted butter\"\n";

        $file = UploadedFile::fake()->createWithContent('excel-utf8-bom.csv', $bomCsv);
        $res = $this->post("/api/v1/catalog/own/products/import?store_id={$this->storeId}", [
            'file' => $file,
            'duplicate_mode' => 'skip_existing',
        ], ['Accept' => 'application/json'])->assertOk();

        $res->assertJsonPath('data.added', 1)
            ->assertJsonPath('data.updated', 0)
            ->assertJsonPath('data.skipped_count', 0)
            ->assertJsonPath('data.async', false);

        $item = DB::table('store_items')->where('store_id', $this->storeId)->where('sku', '0089012345678')->first();
        $this->assertNotNull($item, 'Leading-zero SKU/barcode must be preserved verbatim.');
        $this->assertSame('Amul Butter, Salted 500g', $item->name_override);
        $this->assertSame(1200, (int) $item->gst_bps);
        $this->assertNotNull($item->category_id);
        $this->assertNotNull($item->sub_category_id);
        $this->assertNotSame($item->category_id, $item->sub_category_id);

        $parentCat = DB::table('tenant_categories')->where('id', $item->category_id)->first();
        $childCat = DB::table('tenant_categories')->where('id', $item->sub_category_id)->first();
        $this->assertSame('Dairy', $parentCat?->name);
        $this->assertNull($parentCat?->parent_id);
        $this->assertSame('Butter & Cheese', $childCat?->name);
        $this->assertSame((string) $parentCat?->id, (string) $childCat?->parent_id);

        $onHand = (float) DB::table('stock_balances')->where('store_item_id', $item->id)->value('on_hand');
        $this->assertEquals(20.0, $onHand);

        // 2. Semicolon-delimited CSV (European / Excel regional export) + extra unknown columns ignored cleanly
        $semiCsv = "name;sku;selling_price;category;sub_category;weird_extra_col\n"
            ."\"Tata Tea, Gold 500g\";TATA-TEA-500;240;Beverages;Tea;ignored_val\n";
        $this->postJson('/api/v1/catalog/own/products/import', [
            'csv' => $semiCsv,
        ])->assertOk()
            ->assertJsonPath('data.added', 1)
            ->assertJsonPath('data.skipped_count', 0);

        $tea = DB::table('store_items')->where('store_id', $this->storeId)->where('sku', 'TATA-TEA-500')->first();
        $this->assertSame('Tata Tea, Gold 500g', $tea?->name_override);
        $this->assertNotNull($tea?->sub_category_id);

        // 3. Empty CSV returns honest 0 added with warning
        $this->postJson('/api/v1/catalog/own/products/import', [
            'csv' => '',
        ])->assertOk()
            ->assertJsonPath('data.added', 0)
            ->assertJsonPath('data.total', 0);

        // 4. Wrong headers cleanly rejected in skipped[]
        $wrongRes = $this->postJson('/api/v1/catalog/own/products/import', [
            'csv' => "foo,bar,baz\n1,2,3\n",
        ])->assertOk();
        $wrongRes->assertJsonPath('data.added', 0)
            ->assertJsonPath('data.skipped_count', 1)
            ->assertJsonPath('data.skipped.0.row', 2);
    }

    public function test_xlsx_template_download_and_sparse_blank_cell_column_alignment(): void
    {
        $this->bootTenant();

        // 1. Download real multi-sheet .xlsx template
        $tpl = $this->get('/api/v1/catalog/own/products/import-template')->assertOk();
        $this->assertStringContainsString('spreadsheetml.sheet', (string) $tpl->headers->get('Content-Type'));
        $bytes = (string) $tpl->getContent();
        $this->assertNotEmpty($bytes);

        $tmpPath = tempnam(sys_get_temp_dir(), 'tpl_test_');
        $this->assertNotFalse($tmpPath);
        file_put_contents($tmpPath, $bytes);

        $zip = new ZipArchive;
        $this->assertTrue($zip->open($tmpPath) === true);
        $workbookXml = (string) $zip->getFromName('xl/workbook.xml');
        $stylesXml = (string) $zip->getFromName('xl/styles.xml');
        $sheet1Xml = (string) $zip->getFromName('xl/worksheets/sheet1.xml');
        $sheet2Xml = (string) $zip->getFromName('xl/worksheets/sheet2.xml');
        $zip->close();
        @unlink($tmpPath);

        $this->assertStringContainsString('name="Products"', $workbookXml);
        $this->assertStringContainsString('name="Instructions"', $workbookXml);
        $this->assertStringContainsString('numFmtId="49"', $stylesXml); // Excel '@' Text format
        $this->assertStringContainsString('s="2"', $sheet1Xml); // Text style on SKU / Barcode columns
        $this->assertStringContainsString('8.90E+12', $sheet2Xml);

        // 2. Re-uploading the downloaded template imports all 4 sample products cleanly
        $tplFile = UploadedFile::fake()->createWithContent('template.xlsx', $bytes);
        $importTpl = $this->post('/api/v1/catalog/own/products/import', [
            'file' => $tplFile,
            'store_id' => $this->storeId,
        ], ['Accept' => 'application/json'])->assertOk();
        $importTpl->assertJsonPath('data.added', 4)
            ->assertJsonPath('data.skipped_count', 0);

        $maggi = DB::table('store_items')->where('store_id', $this->storeId)->where('sku', 'MAG-NOO-280')->first();
        $this->assertNotNull($maggi);
        $this->assertNotNull($maggi->category_id);
        $this->assertNotNull($maggi->sub_category_id);

        // 3. Hand-crafted XLSX with SPARSE blank cells (B2 and C2 omitted; D2, E2, F2 populated via sharedStrings + inlineStr rich text)
        $sparsePath = tempnam(sys_get_temp_dir(), 'sparse_xlsx_');
        $this->assertNotFalse($sparsePath);
        $szip = new ZipArchive;
        $this->assertTrue($szip->open($sparsePath, ZipArchive::CREATE | ZipArchive::OVERWRITE) === true);
        $szip->addFromString('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8"?>'
            .'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
            .'<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
            .'<Default Extension="xml" ContentType="application/xml"/>'
            .'<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
            .'<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
            .'<Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>'
            .'</Types>');
        $szip->addFromString('_rels/.rels', '<?xml version="1.0" encoding="UTF-8"?>'
            .'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
            .'<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>'
            .'</Relationships>');
        $szip->addFromString('xl/_rels/workbook.xml.rels', '<?xml version="1.0" encoding="UTF-8"?>'
            .'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
            .'<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>'
            .'</Relationships>');
        $szip->addFromString('xl/workbook.xml', '<?xml version="1.0" encoding="UTF-8"?>'
            .'<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
            .'<sheets><sheet name="Products" sheetId="1" r:id="rId1"/></sheets></workbook>');
        $szip->addFromString('xl/sharedStrings.xml', '<?xml version="1.0" encoding="UTF-8"?>'
            .'<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="7" uniqueCount="7">'
            .'<si><t>name</t></si>'
            .'<si><t>brand</t></si>'
            .'<si><t>description</t></si>'
            .'<si><t>sku</t></si>'
            .'<si><t>selling_price</t></si>'
            .'<si><t>gst_rate</t></si>'
            .'<si><r><t>Sparse </t></r><r><t>Product 500g</t></r></si>'
            .'</sst>');
        // Notice B2 (brand) and C2 (description) are completely omitted — D2 MUST stay in col 3 (sku), E2 in col 4 (selling_price)!
        $szip->addFromString('xl/worksheets/sheet1.xml', '<?xml version="1.0" encoding="UTF-8"?>'
            .'<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>'
            .'<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c><c r="D1" t="s"><v>3</v></c><c r="E1" t="s"><v>4</v></c><c r="F1" t="s"><v>5</v></c></row>'
            .'<row r="2"><c r="A2" t="s"><v>6</v></c><c r="D2" t="inlineStr"><is><r><t>SPARSE-</t></r><r><t>001</t></r></is></c><c r="E2"><v>145.5</v></c><c r="F2"><v>5</v></c></row>'
            .'</sheetData></worksheet>');
        $szip->close();

        $sparseBytes = (string) file_get_contents($sparsePath);
        @unlink($sparsePath);

        $sparseFile = UploadedFile::fake()->createWithContent('sparse.xlsx', $sparseBytes);
        $this->post('/api/v1/catalog/own/products/import', [
            'file' => $sparseFile,
            'store_id' => $this->storeId,
        ], ['Accept' => 'application/json'])->assertOk()
            ->assertJsonPath('data.added', 1)
            ->assertJsonPath('data.skipped_count', 0);

        $sparseItem = DB::table('store_items')->where('store_id', $this->storeId)->where('sku', 'SPARSE-001')->first();
        $this->assertNotNull($sparseItem, 'Sparse XLSX cell D2 must NOT shift left when B2/C2 are blank.');
        $this->assertSame('Sparse Product 500g', $sparseItem->name_override);
        $this->assertSame(500, (int) $sparseItem->gst_bps);
        $this->assertNull($sparseItem->brand_id);
        $sparsePrice = DB::table('store_item_prices')->where('store_item_id', $sparseItem->id)->whereNull('ends_at')->first();
        $this->assertSame(14550, (int) $sparsePrice?->selling_price_paise);
    }

    public function test_strict_validation_missing_fields_negatives_gst_999_sci_notation_and_formula_injection(): void
    {
        $this->bootTenant();

        $csv = implode("\n", [
            'name,sku,selling_price,mrp,cost,gst_rate,opening_stock,description,barcode',
            ',MISS-NAME,100,110,80,5,10,,',
            'Missing SKU Product,,100,110,80,5,10,,',
            'Negative Price,NEG-PRC,-50,100,40,5,10,,',
            'Zero Price,ZERO-PRC,0,100,40,5,10,,',
            'Negative MRP,NEG-MRP,100,-10,40,5,10,,',
            'Negative Cost,NEG-COST,100,110,-5,5,10,,',
            'Negative Opening Stock,NEG-STK,100,110,80,5,-10,,',
            'Absurd GST 999,GST-999,100,110,80,999,10,,',
            'Negative GST,GST-NEG,100,110,80,-5,10,,',
            'Sci Notation SKU,8.90123E+12,100,110,80,5,10,,',
            'Sci Notation Barcode,VALID-SKU-BC,100,110,80,5,10,,8.90E+12',
            '"=CMD|\' /C calc\'!A0",FORM-01,150,160,100,12,5,"=HYPERLINK(""http://evil.test"",""Click"")",',
        ]);

        $res = $this->postJson('/api/v1/catalog/own/products/import', [
            'csv' => $csv,
        ])->assertOk();

        $res->assertJsonPath('data.added', 1)
            ->assertJsonPath('data.updated', 0)
            ->assertJsonPath('data.skipped_count', 11);

        $skippedByRow = collect($res->json('data.skipped'))->keyBy('row');
        $this->assertStringContainsString('name', strtolower((string) $skippedByRow[2]['reason']));
        $this->assertStringContainsString('sku', strtolower((string) $skippedByRow[3]['reason']));
        $this->assertStringContainsString('negative', strtolower((string) $skippedByRow[4]['reason']));
        $this->assertStringContainsString('greater than 0', strtolower((string) $skippedByRow[5]['reason']));
        $this->assertStringContainsString('mrp', strtolower((string) $skippedByRow[6]['reason']));
        $this->assertStringContainsString('cost', strtolower((string) $skippedByRow[7]['reason']));
        $this->assertStringContainsString('opening stock', strtolower((string) $skippedByRow[8]['reason']));
        $this->assertStringContainsString('0% and 40%', (string) $skippedByRow[9]['reason']);
        $this->assertStringContainsString('0% and 40%', (string) $skippedByRow[10]['reason']);
        $this->assertSame(
            'SKU/Barcode looks like Excel scientific notation (e.g. 8.90E+12). Format column as Text in Excel.',
            $skippedByRow[11]['reason']
        );
        $this->assertSame(
            'SKU/Barcode looks like Excel scientific notation (e.g. 8.90E+12). Format column as Text in Excel.',
            $skippedByRow[12]['reason']
        );

        // Formula injection row is neutralized with leading single quote and emits warning
        $formulaItem = DB::table('store_items')->where('store_id', $this->storeId)->where('sku', 'FORM-01')->first();
        $this->assertNotNull($formulaItem);
        $this->assertStringStartsWith("'=", (string) $formulaItem->name_override);
        $details = json_decode((string) $formulaItem->details, true);
        $this->assertStringStartsWith("'=", (string) ($details['description'] ?? ''));
        $this->assertNotEmpty($res->json('data.warnings'));
    }

    public function test_duplicate_modes_skip_existing_update_all_and_update_price_stock(): void
    {
        $this->bootTenant();

        // 1. Seed SKU-DUP-1 + verify duplicate within same CSV skips 2nd occurrence
        $initialCsv = implode("\n", [
            'name,sku,selling_price,mrp,cost,category,sub_category,brand,unit,gst_rate,hsn,opening_stock,reorder_level',
            'Old Milk 1L,SKU-DUP-1,60,65,50,Dairy,Milk,BrandA,pc,5,0401,10,4',
            'Duplicate In Same File,SKU-DUP-1,62,65,50,Dairy,Milk,BrandA,pc,5,0401,10,4',
        ]);

        $this->postJson('/api/v1/catalog/own/products/import', [
            'csv' => $initialCsv,
            'duplicate_mode' => 'skip_existing',
        ])->assertOk()
            ->assertJsonPath('data.added', 1)
            ->assertJsonPath('data.updated', 0)
            ->assertJsonPath('data.skipped_count', 1);

        // 2. Re-import with skip_existing -> skipped cleanly
        $this->postJson('/api/v1/catalog/own/products/import', [
            'csv' => "name,sku,selling_price\nChanged Name,SKU-DUP-1,99\n",
            'duplicate_mode' => 'skip_existing',
        ])->assertOk()
            ->assertJsonPath('data.added', 0)
            ->assertJsonPath('data.updated', 0)
            ->assertJsonPath('data.skipped_count', 1);

        // 3. Re-import with update_all -> updates all catalog, taxonomy, GST, HSN, price, MRP, cost, reorder_level, barcode
        $updateAllCsv = implode("\n", [
            'name,sku,barcode,selling_price,mrp,cost,category,sub_category,brand,unit,gst_rate,hsn,reorder_level',
            'Fresh Cold Coffee 500ml,SKU-DUP-1,8901234567893,85,90,70,Beverages,Cold Drinks,BrandB,ltr,18,2202,12',
        ]);

        $this->postJson('/api/v1/catalog/own/products/import', [
            'csv' => $updateAllCsv,
            'duplicate_mode' => 'update_all',
        ])->assertOk()
            ->assertJsonPath('data.added', 0)
            ->assertJsonPath('data.updated', 1)
            ->assertJsonPath('data.skipped_count', 0);

        $item = DB::table('store_items')->where('store_id', $this->storeId)->where('sku', 'SKU-DUP-1')->first();
        $this->assertSame('Fresh Cold Coffee 500ml', $item->name_override);
        $this->assertSame(1800, (int) $item->gst_bps);
        $this->assertSame(7000, (int) $item->cost_paise);
        $this->assertEquals(12.0, (float) $item->reorder_point);

        $cat = DB::table('tenant_categories')->where('id', $item->category_id)->first();
        $sub = DB::table('tenant_categories')->where('id', $item->sub_category_id)->first();
        $this->assertSame('Beverages', $cat?->name);
        $this->assertSame('Cold Drinks', $sub?->name);
        $this->assertSame((string) $cat?->id, (string) $sub?->parent_id);

        $activePrice = DB::table('store_item_prices')->where('store_item_id', $item->id)->whereNull('ends_at')->first();
        $this->assertSame(8500, (int) $activePrice?->selling_price_paise);
        $this->assertSame(9000, (int) $activePrice?->mrp_paise);

        $this->assertTrue(
            DB::table('store_item_barcodes')
                ->where('store_item_id', $item->id)
                ->where('value_normalised', '8901234567893')
                ->exists()
        );

        // 4. Re-import with update_price_stock -> updates active price/MRP & posts exact stock adjustment delta (+15) without overwriting name
        $priceStockCsv = implode("\n", [
            'name,sku,selling_price,mrp,opening_stock',
            'Should Not Overwrite Name,SKU-DUP-1,95,100,25',
        ]);

        $this->postJson('/api/v1/catalog/own/products/import', [
            'csv' => $priceStockCsv,
            'duplicate_mode' => 'update_price_stock',
        ])->assertOk()
            ->assertJsonPath('data.added', 0)
            ->assertJsonPath('data.updated', 1)
            ->assertJsonPath('data.skipped_count', 0);

        $reloaded = DB::table('store_items')->where('id', $item->id)->first();
        $this->assertSame('Fresh Cold Coffee 500ml', $reloaded->name_override);

        $newPrice = DB::table('store_item_prices')->where('store_item_id', $item->id)->whereNull('ends_at')->first();
        $this->assertSame(9500, (int) $newPrice?->selling_price_paise);
        $this->assertSame(10000, (int) $newPrice?->mrp_paise);

        $onHand = (float) DB::table('stock_balances')->where('store_item_id', $item->id)->value('on_hand');
        $this->assertEquals(25.0, $onHand);

        $adjLedger = DB::table('stock_ledger_entries')
            ->where('store_item_id', $item->id)
            ->where('reason', 'adjustment')
            ->latest('created_at')
            ->first();
        $this->assertNotNull($adjLedger);
        $this->assertEquals(15.0, (float) $adjLedger->qty_delta);
    }

    public function test_async_queue_over_500_rows_job_execution_and_tenant_scoped_status(): void
    {
        $this->bootTenant('Async Mart', 'async@bulkimport.in', 'enterprise');
        Queue::fake();

        // Build 510 rows (> 500 threshold, plus verify > 500KB strings are not rejected by old max:500000 cap)
        $lines = ['name,sku,selling_price,category,gst_rate'];
        for ($i = 1; $i <= 508; $i++) {
            $lines[] = "Async Product {$i},ASYNC-SKU-{$i},99,Grocery,5";
        }
        // Add 2 invalid rows to confirm errors_json persists cleanly
        $lines[] = 'Bad GST Row,ASYNC-BAD-1,99,Grocery,999';
        $lines[] = 'Sci Notation Row,8.90E+12,99,Grocery,5';
        $csv = implode("\n", $lines);

        $queued = $this->postJson('/api/v1/catalog/own/products/import', [
            'csv' => $csv,
            'store_id' => $this->storeId,
        ])->assertStatus(202);

        $queued->assertJsonPath('data.async', true)
            ->assertJsonPath('data.status', 'queued')
            ->assertJsonPath('data.total_rows', 510);

        $jobId = (string) $queued->json('data.job_id');
        $this->assertNotEmpty($jobId);

        Queue::assertPushed(ProcessTenantCatalogImportJob::class, function (ProcessTenantCatalogImportJob $job) use ($jobId): bool {
            return $job->jobId === $jobId && $job->tenantId === $this->tenantId;
        });

        $jobRow = DB::table('tenant_import_jobs')->where('id', $jobId)->first();
        $this->assertNotNull($jobRow);
        $this->assertTrue(Storage::disk('local')->exists((string) $jobRow->storage_path));

        // Execute the queued job directly
        $jobInstance = new ProcessTenantCatalogImportJob($jobId, $this->tenantId);
        $jobInstance->handle(app(TenantCatalogController::class), app(TenantContext::class));

        // Poll importStatus endpoint as owner
        $statusRes = $this->getJson("/api/v1/catalog/own/imports/{$jobId}/status")->assertOk();
        $statusRes->assertJsonPath('data.status', 'completed')
            ->assertJsonPath('data.progress_pct', 100)
            ->assertJsonPath('data.total_rows', 510)
            ->assertJsonPath('data.processed_rows', 510)
            ->assertJsonPath('data.added', 508)
            ->assertJsonPath('data.skipped_count', 2);

        $this->assertCount(2, (array) $statusRes->json('data.skipped'));
        $this->assertFalse(Storage::disk('local')->exists((string) $jobRow->storage_path));

        // Cross-tenant isolation: another tenant MUST get 404 for this jobId
        $this->bootTenant('Other Tenant Mart', 'other@bulkimport.in', 'professional');
        $this->getJson("/api/v1/catalog/own/imports/{$jobId}/status")->assertStatus(404);

        // Verify > 500 KB CSV payload (previously rejected with 422 max:500000) queues cleanly with HTTP 202
        $bigLines = ['name,sku,selling_price,category,description'];
        $descPad = str_repeat('Fresh Indian Retail Staples ', 25); // ~700 bytes per row
        for ($i = 1; $i <= 800; $i++) {
            $bigLines[] = "Large Payload Item {$i},BIG-SKU-{$i},125,Grocery,\"{$descPad}\"";
        }
        $bigCsv = implode("\n", $bigLines);
        $this->assertGreaterThan(550_000, strlen($bigCsv));

        $this->postJson('/api/v1/catalog/own/products/import', [
            'csv' => $bigCsv,
            'store_id' => $this->storeId,
        ])->assertStatus(202)
            ->assertJsonPath('data.async', true)
            ->assertJsonPath('data.total_rows', 800);
    }

    public function test_bulk_category_import_parent_child_duplicates_formula_safety_and_xlsx(): void
    {
        $this->bootTenant();

        // Child row ("Milk") intentionally appears BEFORE its parent row ("Dairy"), plus auto-created parent ("Beverages")
        $catCsv = implode("\n", [
            'name,parent_category,description,sort_order,is_active',
            'Milk,Dairy,Fresh toned milk,1,true',
            'Dairy,,Chilled dairy essentials,1,true',
            'Juices,Beverages,"=HYPERLINK(""http://evil.test"",""Fresh"")",2,true',
            ',,Missing name row,1,true',
            'Bad Sort,,Negative sort order,-3,true',
            'SelfLoop,SelfLoop,Invalid self parent,1,true',
        ]);

        $res = $this->postJson('/api/v1/catalog/own/categories/import', [
            'csv' => $catCsv,
            'duplicate_mode' => 'skip_existing',
        ])->assertOk();

        // Dairy + Milk + Juices added (Beverages auto-created as parent for Juices)
        $res->assertJsonPath('data.added', 3)
            ->assertJsonPath('data.updated', 0)
            ->assertJsonPath('data.skipped_count', 3);

        $dairy = DB::table('tenant_categories')->where('tenant_id', $this->tenantId)->where('name', 'Dairy')->first();
        $milk = DB::table('tenant_categories')->where('tenant_id', $this->tenantId)->where('name', 'Milk')->first();
        $beverages = DB::table('tenant_categories')->where('tenant_id', $this->tenantId)->where('name', 'Beverages')->first();
        $juices = DB::table('tenant_categories')->where('tenant_id', $this->tenantId)->where('name', 'Juices')->first();

        $this->assertNotNull($dairy);
        $this->assertNull($dairy->parent_id);
        $this->assertNotNull($milk);
        $this->assertSame((string) $dairy->id, (string) $milk->parent_id);
        $this->assertNotNull($beverages);
        $this->assertSame((string) $beverages->id, (string) $juices?->parent_id);
        $this->assertStringStartsWith("'=", (string) $juices?->description);
        $this->assertNotEmpty($res->json('data.warnings'));

        // Re-import via XLSX with skip_existing -> skipped
        $xlsxBytes = SimpleXlsx::buildXlsx(
            'Categories',
            ['name', 'parent_category', 'description', 'sort_order', 'is_active'],
            [
                ['Dairy', '', 'Updated Dairy Desc', 9, 'false'],
                ['Paneer', 'Dairy', 'Fresh cottage cheese', 3, 'true'],
            ]
        );
        $fileSkip = UploadedFile::fake()->createWithContent('cats.xlsx', $xlsxBytes);
        $this->post('/api/v1/catalog/own/categories/import', [
            'file' => $fileSkip,
            'duplicate_mode' => 'skip_existing',
        ], ['Accept' => 'application/json'])->assertOk()
            ->assertJsonPath('data.added', 1)
            ->assertJsonPath('data.updated', 0)
            ->assertJsonPath('data.skipped_count', 1);

        // Re-import via XLSX with update_all -> updates Dairy description, sort_order=9, status=inactive
        $fileUpdate = UploadedFile::fake()->createWithContent('cats-update.xlsx', $xlsxBytes);
        $this->post('/api/v1/catalog/own/categories/import', [
            'file' => $fileUpdate,
            'duplicate_mode' => 'update_all',
        ], ['Accept' => 'application/json'])->assertOk()
            ->assertJsonPath('data.added', 0)
            ->assertJsonPath('data.updated', 2)
            ->assertJsonPath('data.skipped_count', 0);

        $updatedDairy = DB::table('tenant_categories')->where('id', $dairy->id)->first();
        $this->assertSame('Updated Dairy Desc', $updatedDairy?->description);
        $this->assertSame(9, (int) $updatedDairy?->sort_order);
        $this->assertSame('inactive', $updatedDairy?->status);
    }

    public function test_r2_c03_destroy_product_blocks_open_transfer_with_409_and_deletes_cleanly_once_closed(): void
    {
        $this->bootTenant();

        $prod = $this->postJson('/api/v1/catalog/own/products', [
            'name' => 'Transfer Guard Item',
            'sku' => 'XFER-GUARD-01',
            'selling_price_paise' => 12000,
            'opening_qty' => 0,
        ])->assertCreated();
        $itemId = (string) $prod->json('data.id');

        $secondStoreId = (string) Str::uuid7();
        DB::table('stores')->insert([
            'id' => $secondStoreId,
            'tenant_id' => $this->tenantId,
            'name' => 'Branch B',
            'code' => 'BR-B',
            'public_slug' => 'branch-b-'.Str::lower(Str::random(5)),
            'status' => 'active',
            'is_default' => false,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $transferId = (string) Str::uuid7();
        DB::table('stock_transfers')->insert([
            'id' => $transferId,
            'tenant_id' => $this->tenantId,
            'from_store_id' => $this->storeId,
            'to_store_id' => $secondStoreId,
            'status' => 'in_transit',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        DB::table('stock_transfer_lines')->insert([
            'id' => (string) Str::uuid7(),
            'transfer_id' => $transferId,
            'store_item_id' => $itemId,
            'qty' => 5,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // Must return 409 conflict.in_use (NOT 500 SQL error on stl.stock_transfer_id!)
        $this->deleteJson("/api/v1/catalog/own/products/{$itemId}")
            ->assertStatus(409)
            ->assertJsonPath('error.code', 'conflict.in_use');

        // Once transfer is received/closed, delete succeeds cleanly with HTTP 200
        DB::table('stock_transfers')->where('id', $transferId)->update(['status' => 'received']);

        $this->deleteJson("/api/v1/catalog/own/products/{$itemId}")
            ->assertOk()
            ->assertJsonPath('data.id', $itemId);

        $this->assertNotNull(DB::table('store_items')->where('id', $itemId)->value('deleted_at'));
    }

    public function test_starter_plan_product_limit_enforced_with_friendly_reason(): void
    {
        $this->bootTenant('Starter Cap Shop', 'startercap@bulkimport.in', 'starter');

        // Set Starter plan product cap explicitly to 1 for deterministic verification
        $planId = DB::table('plans')->where('code', 'starter')->value('id');
        $featureId = DB::table('features')->where('key', 'limit.products')->value('id');
        if ($planId && $featureId) {
            DB::table('plan_features')
                ->where('plan_id', $planId)
                ->where('feature_id', $featureId)
                ->update(['value' => 1]);
        }

        $res = $this->postJson('/api/v1/catalog/own/products/import', [
            'csv' => "name,sku,selling_price\nItem One,CAP-1,50\nItem Two,CAP-2,60\n",
        ])->assertOk();

        $res->assertJsonPath('data.added', 1)
            ->assertJsonPath('data.skipped_count', 1);
        $this->assertStringContainsString('limit', strtolower((string) $res->json('data.skipped.0.reason')));
    }
}
