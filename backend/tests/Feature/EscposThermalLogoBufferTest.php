<?php

namespace Tests\Feature;

use App\Modules\Printing\Data\BlockTemplate;
use App\Modules\Printing\Drivers\EscposDriver;
use App\Modules\Printing\Models\Printer;
use App\Modules\Printing\Services\ReceiptDispatch;
use App\Modules\Tenancy\Models\Store;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Tests\TestCase;

class EscposThermalLogoBufferTest extends TestCase
{
    use RefreshDatabase;

    private function makeTransparentPaddedLogoDataUri(int $width = 600, int $height = 200): string
    {
        $img = imagecreatetruecolor($width, $height);
        imagesavealpha($img, true);
        imagealphablending($img, false);

        // Fill entire 600x200 canvas with fully transparent pixels
        $transparent = imagecolorallocatealpha($img, 255, 255, 255, 127);
        imagefilledrectangle($img, 0, 0, $width - 1, $height - 1, $transparent);

        // Draw crisp dark brand logo in the center with generous transparent margins all around
        $black = imagecolorallocatealpha($img, 10, 10, 10, 0);
        $padX = (int) round($width * 0.2);
        $padY = (int) round($height * 0.22);
        imagefilledrectangle($img, $padX, $padY, $width - $padX - 1, $height - $padY - 1, $black);

        // Carve an inner white stripe so dithering / bit-packing has rich transitions
        $white = imagecolorallocatealpha($img, 255, 255, 255, 0);
        imagefilledrectangle(
            $img,
            $padX + 20,
            (int) round($height * 0.45),
            $width - $padX - 21,
            (int) round($height * 0.55),
            $white
        );

        ob_start();
        imagepng($img);
        $pngBytes = (string) ob_get_clean();
        imagedestroy($img);

        return 'data:image/png;base64,'.base64_encode($pngBytes);
    }

    /**
     * Parse ESC * 33 (\x1B\x2A\x21 nL nH <width*3 bytes>) bands from a raw ESC/POS stream.
     *
     * @return array{bands: int, max_width: int, data_bytes: int, wire_bytes: int, non_zero_bytes: int}
     */
    private function parseEscStar24Stats(string $raw): array
    {
        $offset = 0;
        $len = strlen($raw);
        $bands = 0;
        $maxWidth = 0;
        $dataBytes = 0;
        $nonZero = 0;

        while (($pos = strpos($raw, "\x1B\x2A\x21", $offset)) !== false) {
            if ($pos + 5 > $len) {
                break;
            }
            $nL = ord($raw[$pos + 3]);
            $nH = ord($raw[$pos + 4]);
            $width = $nL + ($nH << 8);
            $bandLen = $width * 3;
            $bandSlice = substr($raw, $pos + 5, $bandLen);
            $this->assertSame($bandLen, strlen($bandSlice), 'Truncated ESC * 33 band data');

            $bands++;
            $maxWidth = max($maxWidth, $width);
            $dataBytes += $bandLen;
            for ($i = 0; $i < $bandLen; $i++) {
                if ($bandSlice[$i] !== "\x00") {
                    $nonZero++;
                }
            }

            $offset = $pos + 5 + $bandLen;
        }

        // Include ESC 3 24 (3B) + per-band header/LF (6B) + ESC 2 (2B)
        $wireBytes = $bands > 0 ? (3 + ($bands * 6) + $dataBytes + 2) : 0;

        return [
            'bands' => $bands,
            'max_width' => $maxWidth,
            'data_bytes' => $dataBytes,
            'wire_bytes' => $wireBytes,
            'non_zero_bytes' => $nonZero,
        ];
    }

    /**
     * Parse GS v 0 (\x1D\x76\x30\x00 xL xH yL yH <xBytes*yRows bytes>) bands from a raw ESC/POS stream.
     *
     * @return array{bands: int, max_width_px: int, total_height_px: int, max_band_rows: int, data_bytes: int, wire_bytes: int, non_zero_bytes: int}
     */
    private function parseGsV0Stats(string $raw): array
    {
        $offset = 0;
        $len = strlen($raw);
        $bands = 0;
        $maxWidthPx = 0;
        $totalHeight = 0;
        $maxBandRows = 0;
        $dataBytes = 0;
        $nonZero = 0;

        while (($pos = strpos($raw, "\x1D\x76\x30\x00", $offset)) !== false) {
            if ($pos + 8 > $len) {
                break;
            }
            $xBytes = ord($raw[$pos + 4]) + (ord($raw[$pos + 5]) << 8);
            $yRows = ord($raw[$pos + 6]) + (ord($raw[$pos + 7]) << 8);
            $bandLen = $xBytes * $yRows;
            $bandSlice = substr($raw, $pos + 8, $bandLen);
            $this->assertSame($bandLen, strlen($bandSlice), 'Truncated GS v 0 band data');

            $bands++;
            $maxWidthPx = max($maxWidthPx, $xBytes * 8);
            $totalHeight += $yRows;
            $maxBandRows = max($maxBandRows, $yRows);
            $dataBytes += $bandLen;
            for ($i = 0; $i < $bandLen; $i++) {
                if ($bandSlice[$i] !== "\x00") {
                    $nonZero++;
                }
            }

            $offset = $pos + 8 + $bandLen;
        }

        return [
            'bands' => $bands,
            'max_width_px' => $maxWidthPx,
            'total_height_px' => $totalHeight,
            'max_band_rows' => $maxBandRows,
            'data_bytes' => $dataBytes,
            'wire_bytes' => ($bands * 8) + $dataBytes,
            'non_zero_bytes' => $nonZero,
        ];
    }

    public function test_esc_star_24_default_mode_caps_80mm_and_56mm_raster_under_2048_bytes(): void
    {
        if (! extension_loaded('gd')) {
            $this->markTestSkipped('PHP GD extension required for thermal logo raster test.');
        }

        $driver = new EscposDriver;
        $logoUri = $this->makeTransparentPaddedLogoDataUri(600, 200);

        foreach ([80 => [256, 3], 56 => [192, 2]] as $paperWidthMm => [$maxDotsW, $maxBands]) {
            $template = BlockTemplate::fromArray([
                'paper_width_mm' => $paperWidthMm,
                'blocks' => [
                    ['type' => 'image', 'src' => '{{store_logo_url}}', 'align' => 'center'],
                    ['type' => 'text', 'content' => 'SELFX RETAIL MART', 'align' => 'center', 'weight' => 'bold', 'size' => 'lg'],
                    ['type' => 'text', 'content' => 'TOTAL ₹450.00', 'align' => 'right'],
                    ['type' => 'cut', 'mode' => 'partial'],
                ],
            ]);

            $plan = $driver->compile($template, [
                '_escpos_codepage' => 'PC437',
                'store_logo_url' => $logoUri,
            ]);

            $this->assertSame('escpos', $plan->format);
            $this->assertSame('esc_star_24', $plan->metadata['thermal_logo_mode'] ?? null);

            $raw = base64_decode($plan->data, true);
            $this->assertIsString($raw);
            $this->assertStringStartsWith("\x1B\x40", $raw, "Must start cleanly with ESC @ on {$paperWidthMm}mm");
            $this->assertStringContainsString("\x1B\x33\x18", $raw, 'Must set ESC 3 24 line spacing before 24-dot bands');
            $this->assertStringContainsString("\x1B\x2A\x21", $raw, 'Default mode must emit ESC * 33 (1B 2A 21)');
            $this->assertStringContainsString("\x1B\x32", $raw, 'Must reset default line spacing with ESC 2 after bands');
            $this->assertStringNotContainsString("\x1D\x76\x30", $raw, 'Default esc_star_24 mode must not emit GS v 0');
            $normalizedText = preg_replace('/\s+/', ' ', $raw) ?? $raw;
            $this->assertStringContainsString('SELFX RETAIL MART', $normalizedText);
            $this->assertStringContainsString('Rs.450.00', $raw);
            $this->assertStringNotContainsString("\xE2\x82\xB9", $raw, 'Raw UTF-8 rupee byte must be sanitized in CP437');

            $stats = $this->parseEscStar24Stats($raw);
            $this->assertGreaterThan(0, $stats['bands']);
            $this->assertLessThanOrEqual($maxBands, $stats['bands'], "Band count exceeded on {$paperWidthMm}mm");
            $this->assertLessThanOrEqual($maxDotsW, $stats['max_width'], "Dot width exceeded on {$paperWidthMm}mm");
            $this->assertLessThanOrEqual(
                EscposDriver::MAX_THERMAL_LOGO_BYTES,
                $stats['wire_bytes'],
                "Total ESC * 33 wire bytes must be <= 2,048B on {$paperWidthMm}mm (got {$stats['wire_bytes']}B)"
            );
            $this->assertGreaterThan(0, $stats['non_zero_bytes'], 'Auto-cropped logo bitmap must contain ink pixels');
        }
    }

    public function test_gs_v_0_compact_mode_caps_80mm_and_56mm_raster_under_2048_bytes(): void
    {
        if (! extension_loaded('gd')) {
            $this->markTestSkipped('PHP GD extension required for thermal logo raster test.');
        }

        $driver = new EscposDriver;
        $logoUri = $this->makeTransparentPaddedLogoDataUri(600, 200);

        foreach ([80 => [256, 64], 56 => [192, 48]] as $paperWidthMm => [$maxW, $maxH]) {
            $template = BlockTemplate::fromArray([
                'paper_width_mm' => $paperWidthMm,
                'blocks' => [
                    ['type' => 'image', 'src' => '{{store_logo_url}}', 'align' => 'center'],
                    ['type' => 'text', 'content' => 'COMPACT RASTER CHECK', 'align' => 'center'],
                ],
            ]);

            $plan = $driver->compile($template, [
                '_thermal_logo_mode' => 'gs_v_0_compact',
                'store_logo_url' => $logoUri,
            ]);

            $this->assertSame('gs_v_0_compact', $plan->metadata['thermal_logo_mode'] ?? null);
            $raw = base64_decode($plan->data, true);
            $this->assertIsString($raw);
            $this->assertStringContainsString("\x1D\x76\x30\x00", $raw);
            $this->assertStringNotContainsString("\x1B\x2A\x21", $raw);

            $stats = $this->parseGsV0Stats($raw);
            $this->assertGreaterThan(0, $stats['bands']);
            $this->assertLessThanOrEqual(24, $stats['max_band_rows']);
            $this->assertLessThanOrEqual($maxW, $stats['max_width_px']);
            $this->assertLessThanOrEqual($maxH, $stats['total_height_px']);
            $this->assertLessThanOrEqual(
                EscposDriver::MAX_THERMAL_LOGO_BYTES,
                $stats['wire_bytes'],
                "Total GS v 0 compact wire bytes must be <= 2,048B on {$paperWidthMm}mm (got {$stats['wire_bytes']}B)"
            );
            $this->assertGreaterThan(0, $stats['non_zero_bytes']);
        }
    }

    public function test_nv_logo_mode_emits_exact_fs_p_1_0_and_zero_raster(): void
    {
        $driver = new EscposDriver;
        $logoUri = extension_loaded('gd') ? $this->makeTransparentPaddedLogoDataUri(600, 200) : '';

        foreach ([80, 56] as $paperWidthMm) {
            $template = BlockTemplate::fromArray([
                'paper_width_mm' => $paperWidthMm,
                'blocks' => [
                    ['type' => 'image', 'src' => '{{store_logo_url}}', 'align' => 'center'],
                    ['type' => 'text', 'content' => 'NV LOGO HEADER', 'align' => 'center'],
                ],
            ]);

            $plan = $driver->compile($template, [
                '_thermal_logo_mode' => 'nv_logo',
                'store_logo_url' => $logoUri,
            ]);

            $raw = base64_decode($plan->data, true);
            $this->assertIsString($raw);
            $this->assertStringContainsString("\x1C\x70\x01\x00", $raw, "nv_logo must emit FS p 1 0 on {$paperWidthMm}mm");
            $this->assertStringNotContainsString("\x1B\x2A\x21", $raw);
            $this->assertStringNotContainsString("\x1D\x76\x30", $raw);
            $this->assertStringContainsString('NV LOGO HEADER', $raw);
        }
    }

    public function test_off_mode_emits_zero_raster_and_zero_nv_logo(): void
    {
        $driver = new EscposDriver;
        $logoUri = extension_loaded('gd') ? $this->makeTransparentPaddedLogoDataUri(600, 200) : 'data:image/png;base64,iVBORw0KGgo=';

        foreach ([80, 56] as $paperWidthMm) {
            $template = BlockTemplate::fromArray([
                'paper_width_mm' => $paperWidthMm,
                'blocks' => [
                    ['type' => 'image', 'src' => '{{store_logo_url}}', 'align' => 'center'],
                    ['type' => 'text', 'content' => 'TEXT ONLY HEADER', 'align' => 'center'],
                ],
            ]);

            $plan = $driver->compile($template, [
                '_thermal_logo_mode' => 'off',
                'store_logo_url' => $logoUri,
            ]);

            $raw = base64_decode($plan->data, true);
            $this->assertIsString($raw);
            $this->assertStringNotContainsString("\x1B\x2A\x21", $raw);
            $this->assertStringNotContainsString("\x1D\x76\x30", $raw);
            $this->assertStringNotContainsString("\x1C\x70\x01\x00", $raw);
            $this->assertStringContainsString('TEXT ONLY HEADER', $raw);
        }
    }

    public function test_auto_crop_strips_excessive_transparent_border_padding(): void
    {
        if (! extension_loaded('gd')) {
            $this->markTestSkipped('PHP GD extension required.');
        }

        // Create a 600x200 transparent PNG containing only a tight 64x32 dark mark in the middle
        $img = imagecreatetruecolor(600, 200);
        imagesavealpha($img, true);
        imagealphablending($img, false);
        $clear = imagecolorallocatealpha($img, 255, 255, 255, 127);
        imagefilledrectangle($img, 0, 0, 599, 199, $clear);
        $dark = imagecolorallocatealpha($img, 0, 0, 0, 0);
        imagefilledrectangle($img, 268, 84, 331, 115, $dark); // exact 64x32 box

        ob_start();
        imagepng($img);
        $png = (string) ob_get_clean();
        imagedestroy($img);

        $driver = new EscposDriver;
        $template = BlockTemplate::fromArray([
            'paper_width_mm' => 80,
            'blocks' => [
                ['type' => 'image', 'src' => 'data:image/png;base64,'.base64_encode($png)],
            ],
        ]);

        $plan = $driver->compile($template, ['_thermal_logo_mode' => 'esc_star_24']);
        $raw = base64_decode($plan->data, true);
        $this->assertIsString($raw);

        $stats = $this->parseEscStar24Stats($raw);
        // After auto-crop of 600x200 down to 64x32, emitted width must be 64 dots (NOT 256!) and 2 bands (ceil(32/24))
        $this->assertSame(64, $stats['max_width']);
        $this->assertSame(2, $stats['bands']);
    }

    public function test_receipt_dispatch_splits_over_3800_byte_raster_batches_and_batches_text_only(): void
    {
        if (! extension_loaded('gd')) {
            $this->markTestSkipped('PHP GD extension required.');
        }

        $logoUri = $this->makeTransparentPaddedLogoDataUri(600, 200);

        $tenantId = (string) Str::uuid7();
        DB::table('tenants')->insert([
            'id' => $tenantId,
            'name' => 'TVS Buffer Test Retail',
            'slug' => 'tvs-buffer-test-'.Str::lower(Str::random(6)),
            'email' => 'tvs-test@selfx.test',
            'kind' => 'single_store',
            'status' => 'active',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $storeId = (string) Str::uuid7();
        DB::table('stores')->insert([
            'id' => $storeId,
            'tenant_id' => $tenantId,
            'code' => 'BLR-01',
            'name' => 'Bengaluru Flagship',
            'public_slug' => 'blr-flagship-'.Str::lower(Str::random(6)),
            'state_code' => 'KA',
            'location_role' => 'store',
            'is_default' => true,
            'status' => 'active',
            'gst_pricing_mode' => 'inclusive',
            'round_to_rupee' => true,
            'settings' => json_encode([
                'printer' => [
                    'default_paper_width_mm' => 80,
                    'codepage' => 'PC437',
                    'thermal_logo_mode' => 'esc_star_24',
                    'storeLogoUrl' => $logoUri,
                    'headerStoreName' => 'SELFX SUPERMARKET BENGALURU',
                    'headerAddress' => '100 MG Road, Indiranagar, Bengaluru 560038',
                    'headerPhone' => '+91 98450 11223',
                    'headerGstin' => '29AABCS1234F1Z5',
                    'returnPolicyText' => 'Goods once sold can be exchanged within 7 days with original bill and intact packaging.',
                    'footerThankYou' => 'Thank you for shopping with SelfX Supermarket! Visit again soon.',
                    'channels' => [
                        'pos' => [
                            'enabled' => true,
                            'auto_print' => true,
                            'customer_receipt' => true,
                            'store_copy' => true,
                            'copies' => 1,
                            'counter_copies' => 1,
                            'cut_between' => true,
                            'cut_style' => 'partial_then_full',
                        ],
                    ],
                ],
            ]),
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $printerId = (string) Str::uuid7();
        Printer::withoutGlobalScopes()->create([
            'id' => $printerId,
            'tenant_id' => $tenantId,
            'store_id' => $storeId,
            'name' => 'TVS RP 3200 LITE',
            'transport' => 'spooler',
            'driver' => 'escpos',
            'connection_params' => [
                'spooler_name' => 'TVS_RP3200',
                'paper_width' => '80mm',
            ],
            'status' => 'online',
            'is_active' => true,
            'is_default' => true,
            'is_pos_receipt' => true,
            'last_heartbeat_at' => now(),
        ]);

        // Create a realistic multi-item POS sale so Customer Copy (with ~1.9KB raster) + Store Copy exceeds 3,800 bytes
        $counterId = (string) Str::uuid7();
        $shiftId = (string) Str::uuid7();
        $storeItemId = (string) Str::uuid7();
        $createSale = function (string $saleNumber) use ($tenantId, $storeId, $counterId, $shiftId, $storeItemId): string {
            $saleId = (string) Str::uuid7();
            DB::table('sales')->insert([
                'id' => $saleId,
                'tenant_id' => $tenantId,
                'store_id' => $storeId,
                'counter_id' => $counterId,
                'shift_id' => $shiftId,
                'number' => $saleNumber,
                'client_uuid' => (string) Str::uuid7(),
                'status' => 'completed',
                'gst_pricing_mode' => 'inclusive',
                'subtotal_paise' => 180000,
                'discount_paise' => 10000,
                'cgst_paise' => 4048,
                'sgst_paise' => 4047,
                'igst_paise' => 0,
                'cess_paise' => 0,
                'round_off_paise' => 0,
                'total_paise' => 170000,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
            for ($i = 1; $i <= 18; $i++) {
                DB::table('sale_lines')->insert([
                    'id' => (string) Str::uuid7(),
                    'sale_id' => $saleId,
                    'store_item_id' => $storeItemId,
                    'description_snapshot' => "Organic Artisan Grocery Pack Item #{$i} Premium 500g",
                    'hsn_snapshot' => '19059090',
                    'qty' => 2,
                    'unit_price_paise' => 5000,
                    'discount_paise' => 0,
                    'taxable_paise' => 9524,
                    'gst_bps' => 500,
                    'cess_bps' => 0,
                    'cgst_paise' => 238,
                    'sgst_paise' => 238,
                    'igst_paise' => 0,
                    'cess_paise' => 0,
                    'line_total_paise' => 10000,
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);
            }
            DB::table('sale_payments')->insert([
                'id' => (string) Str::uuid7(),
                'sale_id' => $saleId,
                'method' => 'upi',
                'amount_paise' => 170000,
                'change_paise' => 0,
                'created_at' => now(),
                'updated_at' => now(),
            ]);

            return $saleId;
        };

        $dispatch = app(ReceiptDispatch::class);

        // 1. Raster logo ON (esc_star_24) + >3,800B combined => MUST split into 2 separate back-to-back jobs!
        $sale1 = $createSale('POS-20261217-0001');
        $jobs1 = $dispatch->forSaleCopy($sale1, $storeId, 'all');

        $this->assertCount(2, $jobs1, 'Combined raster job >3,800B must split into 2 separate jobs');
        $this->assertSame('customer_receipt', $jobs1[0]->purpose);
        $this->assertSame('store_copy', $jobs1[1]->purpose);
        $this->assertSame(1, $jobs1[0]->sequence);
        $this->assertSame(2, $jobs1[1]->sequence);
        $this->assertTrue((bool) ($jobs1[0]->command_plan['metadata']['split_raster_batch'] ?? false));
        $this->assertTrue((bool) ($jobs1[1]->command_plan['metadata']['split_raster_batch'] ?? false));

        $custRaw = base64_decode((string) $jobs1[0]->command_plan['data'], true);
        $storeRaw = base64_decode((string) $jobs1[1]->command_plan['data'], true);
        $this->assertIsString($custRaw);
        $this->assertIsString($storeRaw);
        $this->assertGreaterThan(
            ReceiptDispatch::MAX_COMBINED_RASTER_BATCH_BYTES,
            strlen($custRaw) + strlen($storeRaw),
            'Combined length of test sale must exceed 3,800B to exercise split guard'
        );
        $this->assertStringContainsString("\x1B\x2A\x21", $custRaw);
        $custLogoStats = $this->parseEscStar24Stats($custRaw);
        $this->assertLessThanOrEqual(EscposDriver::MAX_THERMAL_LOGO_BYTES, $custLogoStats['wire_bytes']);

        // 2. Same multi-item bill with thermal_logo_mode = 'off' (text-only, 0 raster) => keeps fast 1-job batch!
        $store = Store::withoutGlobalScopes()->findOrFail($storeId);
        $settings = $store->settings;
        $settings['printer']['thermal_logo_mode'] = 'off';
        $store->settings = $settings;
        $store->save();

        $sale2 = $createSale('POS-20261217-0002');
        $jobs2 = $dispatch->forSaleCopy($sale2, $storeId, 'all');
        $this->assertCount(1, $jobs2, 'Text-only combined job should stay in 1 fast receipt_batch');
        $this->assertSame('receipt_batch', $jobs2[0]->purpose);
        $raw2 = base64_decode((string) $jobs2[0]->command_plan['data'], true);
        $this->assertIsString($raw2);
        $this->assertStringNotContainsString("\x1B\x2A\x21", $raw2);
        $this->assertStringNotContainsString("\x1D\x76\x30", $raw2);

        // 3. Same multi-item bill with thermal_logo_mode = 'nv_logo' (4B FS p 1 0, 0 raster) => keeps fast 1-job batch!
        $settings['printer']['thermal_logo_mode'] = 'nv_logo';
        $store->settings = $settings;
        $store->save();

        $sale3 = $createSale('POS-20261217-0003');
        $jobs3 = $dispatch->forSaleCopy($sale3, $storeId, 'all');
        $this->assertCount(1, $jobs3, 'NV logo job has zero raster bytes and should stay in 1 fast receipt_batch');
        $this->assertSame('receipt_batch', $jobs3[0]->purpose);
        $raw3 = base64_decode((string) $jobs3[0]->command_plan['data'], true);
        $this->assertIsString($raw3);
        $this->assertStringContainsString("\x1C\x70\x01\x00", $raw3);
        $this->assertStringNotContainsString("\x1B\x2A\x21", $raw3);
        $this->assertStringNotContainsString("\x1D\x76\x30", $raw3);
    }
}
