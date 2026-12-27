<?php

namespace App\Modules\Printing\Drivers;

use App\Modules\Printing\Contracts\PrintDriver;
use App\Modules\Printing\Data\BlockTemplate;
use App\Modules\Printing\Data\CommandPlan;
use App\Modules\Printing\Enums\PrinterType;
use App\Modules\Printing\Exceptions\TemplateCompilationException;
use Exception;
use Illuminate\Support\Facades\Log;
use InvalidArgumentException;
use Mike42\Escpos\PrintConnectors\DummyPrintConnector;
use Mike42\Escpos\Printer as EscposPrinter;

class EscposDriver implements PrintDriver
{
    /**
     * Map human-readable codepage settings to default ESC/POS capability profile table numbers.
     *
     * @var array<string, int>
     */
    private const CODEPAGE_TABLES = [
        'CP437' => 0,
        'PC437' => 0,
        'CP850' => 2,
        'PC850' => 2,
        'WPC1252' => 16,
        'CP1252' => 16,
        'WINDOWS-1252' => 16,
        'CP858' => 19,
        'PC858' => 19,
    ];

    /**
     * Return character column count for a given thermal paper width (mm) and font mode.
     *  - 56mm / 58mm (384 dots): Font A = 32, Font B = 42, Double-width A = 16
     *  - 80mm        (576 dots): Font A = 48, Font B = 64, Double-width A = 24
     *  - 112mm       (768 dots): Font A = 64, Font B = 85, Double-width A = 32
     */
    public static function lineColumns(int $paperWidthMm, string $font = 'A'): int
    {
        $mode = strtoupper($font);

        if ($paperWidthMm <= 60) {
            return match ($mode) {
                'B', 'SM' => 42,
                'LG', '2X' => 16,
                default => 32,
            };
        }

        if ($paperWidthMm >= 100) {
            return match ($mode) {
                'B', 'SM' => 85,
                'LG', '2X' => 32,
                default => 64,
            };
        }

        return match ($mode) {
            'B', 'SM' => 64,
            'LG', '2X' => 24,
            default => 48,
        };
    }

    public const THERMAL_LOGO_MODES = ['gs_v_0_compact', 'esc_star_24', 'nv_logo', 'off'];

    public const DEFAULT_THERMAL_LOGO_MODE = 'gs_v_0_compact';

    public const MAX_THERMAL_LOGO_BYTES = 1536;

    public static function normalizeThermalLogoMode(mixed $raw): string
    {
        if (! is_string($raw)) {
            return self::DEFAULT_THERMAL_LOGO_MODE;
        }
        $normalized = strtolower(trim($raw));

        return in_array($normalized, self::THERMAL_LOGO_MODES, true)
            ? $normalized
            : self::DEFAULT_THERMAL_LOGO_MODE;
    }

    public function compile(BlockTemplate $template, array $context): CommandPlan
    {
        $connector = new DummyPrintConnector;
        $printer = new EscposPrinter($connector);

        try {
            $paperWidthMm = (int) ($template->paperWidth ?? 80);
            $thermalLogoMode = self::normalizeThermalLogoMode(
                $context['_thermal_logo_mode']
                    ?? $context['thermal_logo_mode']
                    ?? (isset($template->thermal_logo_mode) ? $template->thermal_logo_mode : null)
                    ?? (isset($template->thermalLogoMode) ? $template->thermalLogoMode : null)
            );

            $codepage = trim((string) ($context['_escpos_codepage'] ?? ''));
            if ($codepage !== '') {
                $this->applyCodepage($printer, $codepage);
            }

            foreach ($template->blocks as $block) {
                $blockObj = is_array($block) ? (object) $block : $block;
                $this->compileBlock($blockObj, $printer, $context, $paperWidthMm, $thermalLogoMode);
            }

            $bytes = $connector->getData();

            // Validate generated sequence size does not exceed 1MB
            if (strlen($bytes) > 1048576) {
                throw new TemplateCompilationException('Generated ESC/POS command sequence exceeds 1MB limit.');
            }

            $requiresRasterization = $this->detectNonLatinText($template, $context);

            return new CommandPlan(
                format: 'escpos',
                data: base64_encode($bytes),
                metadata: [
                    'paper_width_mm' => $paperWidthMm,
                    'thermal_logo_mode' => $thermalLogoMode,
                    'requires_rasterization' => $requiresRasterization,
                    'raster_locales' => $this->extractNonLatinLocales($template, $context),
                    'command_count' => count($template->blocks),
                ]
            );
        } catch (TemplateCompilationException $e) {
            throw $e;
        } catch (Exception $e) {
            throw new TemplateCompilationException(
                'ESC/POS compilation failed: '.$e->getMessage(),
                previous: $e
            );
        } finally {
            try {
                $printer->close();
            } catch (\Throwable) {
            }
        }
    }

    private function applyCodepage(EscposPrinter $printer, string $codepage): void
    {
        $key = strtoupper(trim($codepage));
        $table = self::CODEPAGE_TABLES[$key] ?? null;
        if ($table === null) {
            return;
        }

        try {
            $supported = $printer->getPrinterCapabilityProfile()->getCodePages();
            $cp = $supported[$table] ?? null;
            if ($cp !== null && $cp->isEncodable()) {
                $printer->selectCharacterTable($table);
            } else {
                // Non-encodable hardware codepages like CP858 (table 19): emit raw ESC t n
                // without setting printer->characterTable to a key missing from EscposPrintBuffer::$encode.
                $printer->getPrintConnector()->write("\x1B\x74".chr($table));
            }
        } catch (\Throwable $e) {
            Log::warning('EscposDriver: Failed to apply codepage', [
                'codepage' => $codepage,
                'table' => $table,
                'error' => $e->getMessage(),
            ]);
        }
    }

    private function compileBlock(
        object $block,
        EscposPrinter $printer,
        array $context,
        int $paperWidthMm = 80,
        string $thermalLogoMode = self::DEFAULT_THERMAL_LOGO_MODE
    ): void {
        $type = $block->type ?? 'text';

        match ($type) {
            'codepage' => $this->applyCodepage($printer, (string) ($block->codepage ?? '')),
            'text' => $this->compileText($block, $printer, $context, $paperWidthMm),
            'spacer' => $this->compileSpacer($block, $printer),
            'rule' => $this->compileRule($block, $printer, $paperWidthMm),
            'columns' => $this->compileColumns($block, $printer, $context, $paperWidthMm),
            'barcode' => $this->compileBarcode($block, $printer, $context, $paperWidthMm),
            'qr' => $this->compileQr($block, $printer, $context, $paperWidthMm),
            'feed' => $this->compileFeed($block, $printer),
            'cut' => $this->compileCut($block, $printer),
            'drawer' => $this->compileDrawer($block, $printer),
            'image' => $this->compileImage($block, $printer, $context, $paperWidthMm, $thermalLogoMode),
            default => throw new InvalidArgumentException("Unknown block type: {$type}")
        };
    }

    private function compileText(object $block, EscposPrinter $printer, array $context, int $paperWidthMm = 80): void
    {
        $rawTemplate = (string) ($block->content ?? '');
        $text = $this->substituteVariables($rawTemplate, $context);
        if (trim($text) === '' && str_contains($rawTemplate, '{{')) {
            return;
        }

        $align = match ($block->align ?? 'left') {
            'center' => EscposPrinter::JUSTIFY_CENTER,
            'right' => EscposPrinter::JUSTIFY_RIGHT,
            default => EscposPrinter::JUSTIFY_LEFT,
        };
        $printer->setJustification($align);

        $weight = strtolower((string) ($block->weight ?? 'regular'));
        $printer->setEmphasis($weight === 'bold');

        $sizeKey = strtolower((string) ($block->size ?? 'md'));
        if ($sizeKey === 'sm') {
            $printer->setFont(EscposPrinter::FONT_B);
            $printer->setTextSize(1, 1);
            $maxCols = self::lineColumns($paperWidthMm, 'B');
        } elseif ($sizeKey === 'lg') {
            $printer->setFont(EscposPrinter::FONT_A);
            $printer->setTextSize(2, 2);
            $maxCols = self::lineColumns($paperWidthMm, 'LG');
        } else {
            $printer->setFont(EscposPrinter::FONT_A);
            $printer->setTextSize(1, 1);
            $maxCols = self::lineColumns($paperWidthMm, 'A');
        }

        if ($block->uppercase ?? false) {
            $text = mb_strtoupper($text, 'UTF-8');
        }

        // FLOW-22: Rasterize Indic/regional non-Latin Unicode lines into 24-row GS v 0 bands
        // so CP437/CP850 thermal printers print crisp regional text instead of mojibake.
        $rasterized = false;
        if (preg_match('/[\x{0900}-\x{0D7F}]/u', $text) && function_exists('imagettftext')) {
            $rasterized = $this->tryEmitUnicodeRasterLine($printer, $text, $paperWidthMm, $align, $sizeKey, $weight === 'bold');
        }

        if (! $rasterized) {
            $sanitized = $this->sanitizeEscposText($text);
            $wrapped = $this->wrapTextToColumns($sanitized, $maxCols);
            $printer->text($wrapped."\n");
        }

        // Reset state
        $printer->setEmphasis(false);
        $printer->setFont(EscposPrinter::FONT_A);
        $printer->setTextSize(1, 1);
        $printer->setJustification(EscposPrinter::JUSTIFY_LEFT);
    }

    /**
     * Wrap every newline-separated line at word boundaries so thermal printers never
     * split words mid-word across physical paper edges (e.g., "bill." -> "bil" / "l.").
     * Lines that already fit within $maxCols are preserved verbatim (keeping tabular alignment intact).
     */
    private function wrapTextToColumns(string $text, int $maxCols): string
    {
        if ($maxCols <= 4) {
            return $text;
        }

        $inputLines = preg_split("/\r\n|\r|\n/", $text) ?: [$text];
        $outLines = [];

        foreach ($inputLines as $line) {
            if (mb_strlen($line, 'UTF-8') <= $maxCols) {
                $outLines[] = $line;

                continue;
            }

            // Preserve leading indentation on continuation if line starts with spaces
            $indent = '';
            if (preg_match('/^( +)/', $line, $m)) {
                $indent = substr($m[1], 0, min(4, strlen($m[1])));
            }

            $wrapped = $this->wordWrapUtf8(ltrim($line), $maxCols, $indent);
            foreach ($wrapped as $wLine) {
                $outLines[] = $wLine;
            }
        }

        return implode("\n", $outLines);
    }

    /**
     * @return list<string>
     */
    private function wordWrapUtf8(string $text, int $maxCols, string $indent = ''): array
    {
        $words = preg_split('/\s+/u', trim($text)) ?: [];
        if ($words === []) {
            return [''];
        }

        $indentLen = mb_strlen($indent, 'UTF-8');
        $effectiveMax = max(8, $maxCols - $indentLen);
        $lines = [];
        $current = $indent;
        $currentLen = $indentLen;

        foreach ($words as $word) {
            $wordLen = mb_strlen($word, 'UTF-8');

            // Single word longer than a full line: flush current and hard-split the token
            if ($wordLen > $effectiveMax) {
                if (trim($current) !== '') {
                    $lines[] = $current;
                    $current = $indent;
                    $currentLen = $indentLen;
                }
                $offset = 0;
                while ($offset < $wordLen) {
                    $chunk = mb_substr($word, $offset, $effectiveMax, 'UTF-8');
                    $offset += $effectiveMax;
                    if ($offset < $wordLen) {
                        $lines[] = $indent.$chunk;
                    } else {
                        $current = $indent.$chunk;
                        $currentLen = $indentLen + mb_strlen($chunk, 'UTF-8');
                    }
                }

                continue;
            }

            if ($currentLen === $indentLen) {
                $current .= $word;
                $currentLen += $wordLen;
            } elseif ($currentLen + 1 + $wordLen <= $maxCols) {
                $current .= ' '.$word;
                $currentLen += 1 + $wordLen;
            } else {
                $lines[] = $current;
                $current = $indent.$word;
                $currentLen = $indentLen + $wordLen;
            }
        }

        if ($current !== '' || $lines === []) {
            $lines[] = $current;
        }

        return $lines;
    }

    private function compileSpacer(object $block, EscposPrinter $printer): void
    {
        $lines = max(0, min(8, (int) ($block->lines ?? 1)));
        if ($lines > 0) {
            $printer->feed($lines);
        }
    }

    private function compileRule(object $block, EscposPrinter $printer, int $paperWidthMm = 80): void
    {
        $char = substr((string) ($block->char ?? '-'), 0, 1) ?: '-';
        $defaultCols = self::lineColumns($paperWidthMm, 'A');
        $width = (int) ($block->width ?? $defaultCols);
        $printer->setJustification(EscposPrinter::JUSTIFY_CENTER);
        $printer->text(str_repeat($char, max(1, min($width, $defaultCols)))."\n");
        $printer->setJustification(EscposPrinter::JUSTIFY_LEFT);
    }

    private function compileColumns(object $block, EscposPrinter $printer, array $context, int $paperWidthMm = 80): void
    {
        $columns = (array) ($block->columns ?? []);
        if (empty($columns)) {
            return;
        }

        $totalWidth = self::lineColumns($paperWidthMm, 'A');
        $colCount = count($columns);
        $colWidth = (int) floor($totalWidth / $colCount);

        $line = '';
        foreach ($columns as $col) {
            $colObj = is_array($col) ? (object) $col : $col;
            $text = $this->sanitizeEscposText($this->substituteVariables((string) ($colObj->content ?? ''), $context));
            $align = (string) ($colObj->align ?? 'left');

            $width = mb_strwidth($text, 'UTF-8');
            if ($width > $colWidth) {
                $text = mb_strimwidth($text, 0, $colWidth, '', 'UTF-8');
                $width = mb_strwidth($text, 'UTF-8');
            }

            $pad = max(0, $colWidth - $width);
            $formatted = match ($align) {
                'center' => str_repeat(' ', (int) floor($pad / 2)).$text.str_repeat(' ', $pad - (int) floor($pad / 2)),
                'right' => str_repeat(' ', $pad).$text,
                default => $text.str_repeat(' ', $pad),
            };

            $line .= $formatted;
        }

        $printer->text($line."\n");
    }

    private function compileBarcode(object $block, EscposPrinter $printer, array $context, int $paperWidthMm = 80): void
    {
        $data = trim($this->substituteVariables((string) ($block->data ?? ''), $context));
        if ($data === '') {
            return;
        }
        $type = strtoupper((string) ($block->barcodeType ?? $block->symbology ?? 'CODE128'));

        $this->validateBarcodeData($data, $type);

        $escposType = match ($type) {
            'EAN13' => EscposPrinter::BARCODE_JAN13,
            'CODE39' => EscposPrinter::BARCODE_CODE39,
            'UPCA' => EscposPrinter::BARCODE_UPCA,
            default => EscposPrinter::BARCODE_CODE128,
        };

        $payload = $data;
        $cleanLength = strlen($data);
        if ($escposType === EscposPrinter::BARCODE_CODE128) {
            $clean = preg_replace('/[^\x20-\x7E]/', '', $data) ?? '';
            if ($clean === '') {
                return;
            }
            $cleanLength = strlen($clean);
            if (! preg_match('/^\{[A-C]/', $clean)) {
                $payload = '{B'.$clean;
            } else {
                $payload = $clean;
            }
        }

        // Fit guaranteed inside thermal dot head:
        // 56/58mm (384 dots) -> module width 1 (18-char Code128 = 233 dots <= 384)
        // 80mm (576 dots)    -> module width 2 (18-char Code128 = 466 dots <= 576), fallback 1 if >22 chars
        // 112mm (768 dots)   -> module width 2
        $moduleWidth = ($paperWidthMm <= 60 || ($paperWidthMm < 100 && $cleanLength > 22)) ? 1 : 2;
        $height = max(1, min(255, (int) ($block->height ?? 50)));

        $printer->setBarcodeWidth($moduleWidth);
        $printer->setBarcodeHeight($height);
        $printer->setBarcodeTextPosition(EscposPrinter::BARCODE_TEXT_BELOW);
        $printer->setJustification(EscposPrinter::JUSTIFY_CENTER);
        $printer->barcode($payload, $escposType);
        $printer->feed(1);
        $printer->setJustification(EscposPrinter::JUSTIFY_LEFT);
    }

    private function compileQr(object $block, EscposPrinter $printer, array $context, int $paperWidthMm = 80): void
    {
        $data = trim($this->substituteVariables((string) ($block->data ?? ''), $context));
        if ($data === '') {
            return;
        }
        if (strlen($data) > 2953) {
            throw new TemplateCompilationException('QR code data exceeds maximum limit of 2953 bytes.');
        }

        $size = self::normalizeQrModuleSize($block->size ?? 6);
        $ec = match (strtoupper((string) ($block->errorCorrection ?? 'M'))) {
            'L' => EscposPrinter::QR_ECLEVEL_L,
            'Q' => EscposPrinter::QR_ECLEVEL_Q,
            'H' => EscposPrinter::QR_ECLEVEL_H,
            default => EscposPrinter::QR_ECLEVEL_M,
        };

        $printer->setJustification(EscposPrinter::JUSTIFY_CENTER);
        $printer->qrCode($data, $ec, $size);
        $printer->feed(1);

        $rawCaption = (string) ($block->instruction ?? $block->caption ?? '');
        if ($rawCaption !== '') {
            $caption = trim($this->substituteVariables($rawCaption, $context));
            if ($caption !== '') {
                $printer->setFont(EscposPrinter::FONT_B);
                $printer->setTextSize(1, 1);
                $wrapped = $this->wrapTextToColumns(
                    $this->sanitizeEscposText($caption),
                    self::lineColumns($paperWidthMm, 'B')
                );
                $printer->text($wrapped."\n");
                $printer->setFont(EscposPrinter::FONT_A);
            }
        }

        $printer->setJustification(EscposPrinter::JUSTIFY_LEFT);
    }

    public static function normalizeQrModuleSize(mixed $raw): int
    {
        if (is_string($raw)) {
            $upper = strtoupper(trim($raw));
            if ($upper === 'S') {
                return 4;
            }
            if ($upper === 'M') {
                return 6;
            }
            if ($upper === 'L') {
                return 8;
            }
        }

        $num = is_numeric($raw) ? (int) $raw : 6;

        return max(3, min(8, $num));
    }

    private function compileFeed(object $block, EscposPrinter $printer): void
    {
        $lines = max(0, min(8, (int) ($block->lines ?? 1)));
        if ($lines > 0) {
            $printer->feed($lines);
        }
    }

    private function compileCut(object $block, EscposPrinter $printer): void
    {
        $mode = (string) ($block->mode ?? 'partial');
        if ($mode === 'full') {
            $printer->cut(EscposPrinter::CUT_FULL);
        } elseif ($mode === 'partial') {
            $printer->cut(EscposPrinter::CUT_PARTIAL);
        }
    }

    private function compileDrawer(object $block, EscposPrinter $printer): void
    {
        $pin = ((int) ($block->pin ?? 0) === 1) ? 1 : 0;
        $pulseOn = max(50, min(500, (int) ($block->pulseOn ?? 120)));
        $pulseOff = max(50, min(500, (int) ($block->pulseOff ?? 240)));

        $printer->pulse($pin, $pulseOn, $pulseOff);
    }

    private function compileImage(
        object $block,
        EscposPrinter $printer,
        array $context,
        int $paperWidthMm = 80,
        string $defaultLogoMode = self::DEFAULT_THERMAL_LOGO_MODE
    ): void {
        $blockMode = $block->thermal_logo_mode ?? $block->thermalLogoMode ?? $block->logoMode ?? null;
        $logoMode = $blockMode !== null
            ? self::normalizeThermalLogoMode($blockMode)
            : self::normalizeThermalLogoMode($defaultLogoMode);

        if ($logoMode === 'off') {
            return;
        }

        $align = match ($block->align ?? 'center') {
            'left' => EscposPrinter::JUSTIFY_LEFT,
            'right' => EscposPrinter::JUSTIFY_RIGHT,
            default => EscposPrinter::JUSTIFY_CENTER,
        };

        if ($logoMode === 'nv_logo') {
            // Print logo stored in printer NV flash memory (slot 1, normal mode): FS p 1 0 (4 bytes total).
            $printer->setJustification($align);
            $printer->getPrintConnector()->write("\x1C\x70\x01\x00");
            $printer->feed(1);
            $printer->setJustification(EscposPrinter::JUSTIFY_LEFT);

            return;
        }

        $rawSrc = (string) ($block->src ?? $block->url ?? $block->data ?? '');
        $src = trim($this->substituteVariables($rawSrc, $context));
        if ($src === '') {
            return;
        }

        if (! extension_loaded('gd')) {
            Log::warning('EscposDriver: PHP GD extension is not loaded; skipping thermal logo image.', [
                'src' => $src,
            ]);

            return;
        }

        try {
            $bytes = $this->loadSafeImageBytes($src);
            if ($bytes === null || $bytes === '') {
                return;
            }

            if ($this->looksLikeSvg($bytes)) {
                Log::warning('EscposDriver: SVG logos cannot be rasterized by GD; upload PNG/JPG for thermal printing.', [
                    'src' => $src,
                ]);

                return;
            }

            $srcImg = @imagecreatefromstring($bytes);
            if ($srcImg === false) {
                Log::warning('EscposDriver: Unsupported or unreadable logo image bytes.', [
                    'src' => $src,
                    'byte_length' => strlen($bytes),
                ]);

                return;
            }

            try {
                if (function_exists('imagepalettetotruecolor') && ! imageistruecolor($srcImg)) {
                    @imagepalettetotruecolor($srcImg);
                }

                $srcW = imagesx($srcImg);
                $srcH = imagesy($srcImg);
                if ($srcW <= 0 || $srcH <= 0) {
                    return;
                }

                // Auto-crop transparent and pure-white empty border margins before scaling
                // so blank padding never wastes precious 4 KB thermal printer RAM budget.
                $bounds = $this->findNonEmptyBoundingBox($srcImg, $srcW, $srcH);
                if ($bounds['empty']) {
                    return;
                }
                $cropX = $bounds['x'];
                $cropY = $bounds['y'];
                $cropW = $bounds['w'];
                $cropH = $bounds['h'];

                // Strictly cap thermal logo dimensions so total raster payload stays <= 1,536 bytes
                // and NEVER overflows 4 KB USB receive buffers (e.g., TVS RP 3200/3220/3230):
                // 56/58mm -> <= 192x48px, 80mm+ -> <= 224x48px.
                $maxDotsWidth = $paperWidthMm <= 60 ? 192 : 224;
                $maxDotsHeight = 48;
                $requestedMaxW = isset($block->maxWidth) ? (int) $block->maxWidth : $maxDotsWidth;
                $requestedMaxH = isset($block->maxHeight) ? (int) $block->maxHeight : $maxDotsHeight;
                $targetMaxW = max(16, min($maxDotsWidth, $requestedMaxW));
                $targetMaxH = max(16, min($maxDotsHeight, $requestedMaxH));

                $scale = min(1.0, $targetMaxW / $cropW, $targetMaxH / $cropH);
                $dstW = max(8, min($targetMaxW, (int) round($cropW * $scale)));
                $dstH = max(8, min($targetMaxH, (int) round($cropH * $scale)));

                // Align GS v 0 raster width cleanly to a multiple of 8 dots so widthBytes = $dstW / 8
                // has zero partial-byte trailing pad ambiguity on TVS RP-3200/3220/3230 firmwares.
                if ($logoMode === 'gs_v_0_compact') {
                    $dstW = max(8, (int) (floor($dstW / 8) * 8));
                }

                // Enforce hard <= 1,536-byte wire ceiling (including ESC/POS framing headers) across all aspect ratios.
                while (
                    $this->estimateThermalLogoWireBytes($dstW, $dstH, $logoMode) > self::MAX_THERMAL_LOGO_BYTES
                    && ($dstW > 16 || $dstH > 16)
                ) {
                    $scale *= 0.94;
                    $nextW = max(8, min($targetMaxW, (int) floor($cropW * $scale)));
                    $nextH = max(8, min($targetMaxH, (int) floor($cropH * $scale)));
                    if ($logoMode === 'gs_v_0_compact') {
                        $nextW = max(8, (int) (floor($nextW / 8) * 8));
                    }
                    if ($nextW === $dstW && $nextH === $dstH) {
                        if ($logoMode === 'gs_v_0_compact') {
                            if ($dstW >= $dstH && $dstW >= 16) {
                                $nextW = $dstW - 8;
                            } elseif ($dstH > 8) {
                                $nextH = $dstH - 1;
                            } else {
                                break;
                            }
                        } elseif ($dstW >= $dstH && $dstW > 8) {
                            $nextW = $dstW - 1;
                        } elseif ($dstH > 8) {
                            $nextH = $dstH - 1;
                        } else {
                            break;
                        }
                    }
                    $dstW = $nextW;
                    $dstH = $nextH;
                }

                $canvas = imagecreatetruecolor($dstW, $dstH);
                if ($canvas === false) {
                    return;
                }

                try {
                    $white = imagecolorallocate($canvas, 255, 255, 255);
                    imagefilledrectangle($canvas, 0, 0, $dstW, $dstH, $white);
                    imagealphablending($canvas, true);
                    imagecopyresampled($canvas, $srcImg, 0, 0, $cropX, $cropY, $dstW, $dstH, $cropW, $cropH);

                    // Build luminance grid and apply Floyd-Steinberg error-diffusion dithering
                    $lumaGrid = [];
                    for ($y = 0; $y < $dstH; $y++) {
                        $row = [];
                        for ($x = 0; $x < $dstW; $x++) {
                            $rgb = imagecolorat($canvas, $x, $y);
                            $r = ($rgb >> 16) & 0xFF;
                            $g = ($rgb >> 8) & 0xFF;
                            $b = $rgb & 0xFF;
                            $row[$x] = (0.299 * $r) + (0.587 * $g) + (0.114 * $b);
                        }
                        $lumaGrid[$y] = $row;
                    }

                    $bitmap = [];
                    for ($y = 0; $y < $dstH; $y++) {
                        $rowBits = [];
                        for ($x = 0; $x < $dstW; $x++) {
                            $old = $lumaGrid[$y][$x];
                            $new = $old < 140.0 ? 0.0 : 255.0;
                            $rowBits[$x] = $new === 0.0;
                            $err = $old - $new;

                            if ($err !== 0.0) {
                                if ($x + 1 < $dstW) {
                                    $lumaGrid[$y][$x + 1] += $err * (7.0 / 16.0);
                                }
                                if ($y + 1 < $dstH) {
                                    if ($x - 1 >= 0) {
                                        $lumaGrid[$y + 1][$x - 1] += $err * (3.0 / 16.0);
                                    }
                                    $lumaGrid[$y + 1][$x] += $err * (5.0 / 16.0);
                                    if ($x + 1 < $dstW) {
                                        $lumaGrid[$y + 1][$x + 1] += $err * (1.0 / 16.0);
                                    }
                                }
                            }
                        }
                        $bitmap[$y] = $rowBits;
                    }

                    if ($logoMode === 'gs_v_0_compact') {
                        $this->emitGsV0CompactBitmap($printer, $bitmap, $dstW, $dstH, $align);
                    } else {
                        $this->emitEscStar24Bitmap($printer, $bitmap, $dstW, $dstH, $align);
                    }
                } finally {
                    imagedestroy($canvas);
                }
            } finally {
                imagedestroy($srcImg);
            }
        } catch (\Throwable $e) {
            Log::warning('EscposDriver: Logo image rasterization failed; continuing without logo.', [
                'src' => $src,
                'error' => $e->getMessage(),
            ]);
        }
    }

    /**
     * Locate the tight non-empty bounding box of a GD image, trimming transparent and near-white border padding.
     *
     * @return array{x: int, y: int, w: int, h: int, empty: bool}
     */
    private function findNonEmptyBoundingBox(\GdImage $img, int $width, int $height): array
    {
        $minX = $width;
        $minY = $height;
        $maxX = -1;
        $maxY = -1;
        $isTrueColor = imageistruecolor($img);

        for ($y = 0; $y < $height; $y++) {
            for ($x = 0; $x < $width; $x++) {
                $color = imagecolorat($img, $x, $y);
                if ($isTrueColor) {
                    $alpha = ($color >> 24) & 0x7F;
                    if ($alpha >= 120) {
                        continue;
                    }
                    $r = ($color >> 16) & 0xFF;
                    $g = ($color >> 8) & 0xFF;
                    $b = $color & 0xFF;
                } else {
                    $rgba = imagecolorsforindex($img, $color);
                    $alpha = (int) ($rgba['alpha'] ?? 0);
                    if ($alpha >= 120) {
                        continue;
                    }
                    $r = (int) $rgba['red'];
                    $g = (int) $rgba['green'];
                    $b = (int) $rgba['blue'];
                }

                // Alpha-composite onto white paper (255,255,255) before checking luminance
                if ($alpha > 0) {
                    $opacity = (127 - $alpha) / 127.0;
                    $effR = ($r * $opacity) + (255.0 * (1.0 - $opacity));
                    $effG = ($g * $opacity) + (255.0 * (1.0 - $opacity));
                    $effB = ($b * $opacity) + (255.0 * (1.0 - $opacity));
                } else {
                    $effR = (float) $r;
                    $effG = (float) $g;
                    $effB = (float) $b;
                }

                $luma = (0.299 * $effR) + (0.587 * $effG) + (0.114 * $effB);
                if ($luma < 245.0) {
                    if ($x < $minX) {
                        $minX = $x;
                    }
                    if ($x > $maxX) {
                        $maxX = $x;
                    }
                    if ($y < $minY) {
                        $minY = $y;
                    }
                    if ($y > $maxY) {
                        $maxY = $y;
                    }
                }
            }
        }

        if ($maxX < $minX || $maxY < $minY) {
            return ['x' => 0, 'y' => 0, 'w' => 0, 'h' => 0, 'empty' => true];
        }

        return [
            'x' => $minX,
            'y' => $minY,
            'w' => ($maxX - $minX) + 1,
            'h' => ($maxY - $minY) + 1,
            'empty' => false,
        ];
    }

    private function estimateThermalLogoWireBytes(int $width, int $height, string $mode): int
    {
        if ($mode === 'gs_v_0_compact') {
            $widthBytes = (int) ceil($width / 8);
            $bands = (int) ceil($height / 16);

            return ($bands * 8) + ($widthBytes * $height);
        }

        // esc_star_24: ESC 3 24 (3B) + per-24-dot band [ESC * 33 nL nH (5B) + width*3 + LF (1B)] + ESC 2 (2B)
        $bands = (int) ceil($height / 24);

        return 3 + ($bands * (6 + ($width * 3))) + 2;
    }

    /**
     * Emit 24-dot double-density bit-image bands using ESC * 33 (\x1B\x2A\x21) with ESC 3 24 line spacing
     * and ESC 2 reset. Universally supported on TVS, Epson, Star, Xprinter, and Rongta without overflowing 4 KB RAM.
     *
     * @param  array<int, array<int, bool>>  $bitmap
     */
    private function emitEscStar24Bitmap(
        EscposPrinter $printer,
        array $bitmap,
        int $dstW,
        int $dstH,
        int $align
    ): void {
        $printer->setJustification($align);
        $connector = $printer->getPrintConnector();
        $nL = $dstW & 0xFF;
        $nH = ($dstW >> 8) & 0xFF;

        // Set line spacing to 24 dots (ESC 3 24) so 24-dot bands print seamlessly with zero vertical gaps
        $connector->write("\x1B\x33\x18");
        for ($bandY = 0; $bandY < $dstH; $bandY += 24) {
            $bandBytes = '';
            for ($x = 0; $x < $dstW; $x++) {
                for ($slice = 0; $slice < 3; $slice++) {
                    $byte = 0;
                    for ($bit = 0; $bit < 8; $bit++) {
                        $py = $bandY + ($slice * 8) + $bit;
                        if ($py < $dstH && ! empty($bitmap[$py][$x])) {
                            $byte |= (0x80 >> $bit);
                        }
                    }
                    $bandBytes .= chr($byte);
                }
            }
            $connector->write("\x1B\x2A\x21".chr($nL).chr($nH).$bandBytes."\x0A");
        }
        // Reset line spacing to printer default (ESC 2)
        $connector->write("\x1B\x32");
        $printer->feed(1);
        $printer->setJustification(EscposPrinter::JUSTIFY_LEFT);
    }

    /**
     * Emit compact GS v 0 raster bands (<= 16 rows/band, <= 448 bytes/band, total payload strictly <= 1,536 bytes).
     *
     * @param  array<int, array<int, bool>>  $bitmap
     */
    private function emitGsV0CompactBitmap(
        EscposPrinter $printer,
        array $bitmap,
        int $dstW,
        int $dstH,
        int $align
    ): void {
        $widthBytes = (int) ceil($dstW / 8);
        $raster = '';
        for ($y = 0; $y < $dstH; $y++) {
            for ($xb = 0; $xb < $widthBytes; $xb++) {
                $byte = 0;
                for ($bit = 0; $bit < 8; $bit++) {
                    $x = ($xb * 8) + $bit;
                    if ($x < $dstW && ! empty($bitmap[$y][$x])) {
                        $byte |= (0x80 >> $bit);
                    }
                }
                $raster .= chr($byte);
            }
        }

        $printer->setJustification($align);
        $xL = $widthBytes & 0xFF;
        $xH = ($widthBytes >> 8) & 0xFF;
        $bandMaxRows = 16;
        $connector = $printer->getPrintConnector();
        for ($bandY = 0; $bandY < $dstH; $bandY += $bandMaxRows) {
            $rowsInBand = min($bandMaxRows, $dstH - $bandY);
            $bandData = substr($raster, $bandY * $widthBytes, $rowsInBand * $widthBytes);
            $yL = $rowsInBand & 0xFF;
            $yH = ($rowsInBand >> 8) & 0xFF;
            $connector->write(
                "\x1D\x76\x30\x00".chr($xL).chr($xH).chr($yL).chr($yH).$bandData
            );
        }
        $printer->feed(1);
        $printer->setJustification(EscposPrinter::JUSTIFY_LEFT);
    }

    private function looksLikeSvg(string $bytes): bool
    {
        $head = ltrim(substr($bytes, 0, 256));

        return str_starts_with($head, '<svg')
            || (str_starts_with($head, '<?xml') && stripos($head, '<svg') !== false);
    }

    private function loadSafeImageBytes(string $src): ?string
    {
        if (str_starts_with($src, 'data:image/') && str_contains($src, ';base64,')) {
            if (str_starts_with(strtolower($src), 'data:image/svg')) {
                Log::warning('EscposDriver: SVG data URI logo is unsupported by GD rasterizer.');

                return null;
            }
            $parts = explode(';base64,', $src, 2);
            $decoded = base64_decode($parts[1] ?? '', true);

            return ($decoded !== false && strlen($decoded) <= 2097152) ? $decoded : null;
        }

        // Strip query string (?v=...) and fragment (#...) before resolving path
        $cleanSrc = preg_replace('/[?#].*$/', '', trim($src)) ?? trim($src);

        // If a full http(s) URL points at a local asset route (/storage, /branding, /media, /api/v1/public/asset), extract its path
        $path = $cleanSrc;
        if (preg_match('#^https?://#i', $cleanSrc)) {
            $parsedPath = parse_url($cleanSrc, PHP_URL_PATH);
            if (! is_string($parsedPath) || $parsedPath === '') {
                Log::warning('EscposDriver: Remote logo URL without local asset path skipped.', ['src' => $src]);

                return null;
            }
            $path = $parsedPath;
        }

        $path = rawurldecode($path);
        if (str_contains($path, '..')) {
            Log::warning('EscposDriver: Rejected unsafe logo path traversal.', ['src' => $src]);

            return null;
        }

        if (str_ends_with(strtolower($path), '.svg')) {
            Log::warning('EscposDriver: SVG logo file is unsupported by GD rasterizer.', ['src' => $src]);

            return null;
        }

        $candidates = [];

        if (str_starts_with($path, '/api/v1/public/asset/storage/')) {
            $sub = ltrim(substr($path, strlen('/api/v1/public/asset/storage/')), '/');
            $candidates[] = storage_path('app/public/'.$sub);
            $candidates[] = public_path('storage/'.$sub);
            $candidates[] = public_path($sub);
        } elseif (str_starts_with($path, '/api/v1/public/asset/')) {
            $sub = ltrim(substr($path, strlen('/api/v1/public/asset/')), '/');
            $candidates[] = public_path($sub);
            $candidates[] = storage_path('app/public/'.$sub);
        } elseif (str_starts_with($path, '/storage/')) {
            $sub = ltrim(substr($path, strlen('/storage/')), '/');
            $candidates[] = storage_path('app/public/'.$sub);
            $candidates[] = public_path('storage/'.$sub);
            $candidates[] = public_path($sub);
        } elseif (str_starts_with($path, '/branding/') || str_starts_with($path, '/media/')) {
            $sub = ltrim($path, '/');
            $candidates[] = public_path($sub);
            $candidates[] = storage_path('app/public/'.$sub);
        } elseif (! preg_match('#^https?://#i', $cleanSrc) && is_file($path)) {
            $candidates[] = $path;
        }

        $allowedRoots = array_filter([realpath(storage_path('app/public')), realpath(public_path())]);

        foreach ($candidates as $candidate) {
            if (! is_file($candidate) || ! is_readable($candidate)) {
                continue;
            }
            $real = realpath($candidate);
            if ($real === false) {
                continue;
            }
            $isAllowed = false;
            foreach ($allowedRoots as $root) {
                if (str_starts_with($real, $root.DIRECTORY_SEPARATOR) || $real === $root) {
                    $isAllowed = true;
                    break;
                }
            }
            if (! $isAllowed) {
                continue;
            }
            $size = filesize($real);
            if ($size === false || $size <= 0 || $size > 2097152) {
                continue;
            }
            $raw = @file_get_contents($real);
            if ($raw !== false) {
                return $raw;
            }
        }

        Log::warning('EscposDriver: Logo image file could not be resolved on disk.', [
            'src' => $src,
            'resolved_path' => $path,
        ]);

        return null;
    }

    private function sanitizeEscposText(string $text): string
    {
        return str_replace(
            ['₹', '—', '–', '·', '•', '×'],
            ['Rs.', '-', '-', '-', '*', 'x'],
            $text
        );
    }

    public function substituteVariables(string $text, array $context): string
    {
        // Support simple Mustache loops like {{#line_items}}...{{/line_items}}
        if (preg_match('/\{\{#line_items\}\}(.*?)\{\{\/line_items\}\}/s', $text, $matches)) {
            $itemTemplate = $matches[1];
            $linesOutput = '';
            $items = $context['line_items'] ?? [];
            if (is_iterable($items)) {
                foreach ($items as $item) {
                    $itemArr = (array) $item;
                    $itemStr = $itemTemplate;
                    foreach ($itemArr as $k => $v) {
                        $itemStr = str_replace('{{'.$k.'}}', (string) $v, $itemStr);
                    }
                    $linesOutput .= $itemStr;
                }
            }
            $text = str_replace($matches[0], $linesOutput, $text);
        }

        // Standard variable replacement
        return preg_replace_callback('/\{\{([a-zA-Z0-9_]+)\}\}/', function ($matches) use ($context) {
            $key = $matches[1];
            if (array_key_exists($key, $context)) {
                $val = $context[$key];

                return is_scalar($val) ? (string) $val : json_encode($val);
            }

            return '';
        }, $text);
    }

    private function validateBarcodeData(string $data, string $type): void
    {
        if ($type === 'EAN13') {
            if (! preg_match('/^\d{13}$/', $data)) {
                throw new TemplateCompilationException("EAN-13 barcode must be exactly 13 numeric digits: {$data}");
            }
            // Check digit validation
            $sum = 0;
            for ($i = 0; $i < 12; $i++) {
                $digit = (int) $data[$i];
                $sum += ($i % 2 === 0) ? $digit : ($digit * 3);
            }
            $checkDigit = (10 - ($sum % 10)) % 10;
            if ($checkDigit !== (int) $data[12]) {
                throw new TemplateCompilationException("Invalid check digit for EAN-13 barcode: {$data}");
            }
        }
    }

    private function detectNonLatinText(BlockTemplate $template, array $context): bool
    {
        foreach ($template->blocks as $block) {
            $blockObj = is_array($block) ? (object) $block : $block;
            if (($blockObj->type ?? '') === 'text') {
                $text = $this->substituteVariables($blockObj->content ?? '', $context);
                if (preg_match('/[\x{0900}-\x{0D7F}]/u', $text)) {
                    return true;
                }
            }
        }

        return false;
    }

    private function extractNonLatinLocales(BlockTemplate $template, array $context): array
    {
        $ranges = [
            'hi' => '/[\x{0900}-\x{097F}]/u', // Devanagari (Hindi / Marathi)
            'bn' => '/[\x{0980}-\x{09FF}]/u', // Bengali / Assamese
            'pa' => '/[\x{0A00}-\x{0A7F}]/u', // Gurmukhi (Punjabi)
            'gu' => '/[\x{0A80}-\x{0AFF}]/u', // Gujarati
            'or' => '/[\x{0B00}-\x{0B7F}]/u', // Odia
            'ta' => '/[\x{0B80}-\x{0BFF}]/u', // Tamil
            'te' => '/[\x{0C00}-\x{0C7F}]/u', // Telugu
            'kn' => '/[\x{0C80}-\x{0CFF}]/u', // Kannada
            'ml' => '/[\x{0D00}-\x{0D7F}]/u', // Malayalam
        ];
        $locales = [];
        foreach ($template->blocks as $block) {
            $blockObj = is_array($block) ? (object) $block : $block;
            if (($blockObj->type ?? '') === 'text') {
                $text = $this->substituteVariables($blockObj->content ?? '', $context);
                foreach ($ranges as $code => $regex) {
                    if (preg_match($regex, $text)) {
                        $locales[] = $code;
                    }
                }
            }
        }

        return array_values(array_unique($locales));
    }

    /**
     * Render a non-Latin Indic/Unicode text line into 1-bit monochrome 24-row band-sliced
     * ESC/POS GS v 0 raster bytes using GD + TrueType fonts (`FLOW-22`).
     */
    private function tryEmitUnicodeRasterLine(
        EscposPrinter $printer,
        string $text,
        int $paperWidthMm,
        int $align,
        string $sizeKey,
        bool $bold
    ): bool {
        $fontPath = $this->resolveIndicFontPath($text, $bold);
        if ($fontPath === null) {
            return false;
        }

        $maxDots = $paperWidthMm <= 60 ? 384 : ($paperWidthMm >= 100 ? 576 : 512);
        $fontSize = match ($sizeKey) {
            'sm' => 14,
            'lg' => 24,
            default => 18,
        };

        $lines = preg_split("/\r\n|\r|\n/", trim($text)) ?: [trim($text)];
        $lineHeight = (int) round($fontSize * 1.55);
        $totalHeight = max($lineHeight + 8, count($lines) * $lineHeight + 8);
        $widthPx = (int) (ceil($maxDots / 8) * 8);

        $img = @imagecreatetruecolor($widthPx, $totalHeight);
        if (! $img) {
            return false;
        }
        $white = imagecolorallocate($img, 255, 255, 255);
        $black = imagecolorallocate($img, 0, 0, 0);
        imagefilledrectangle($img, 0, 0, $widthPx - 1, $totalHeight - 1, $white);

        $y = $fontSize + 4;
        foreach ($lines as $line) {
            $bbox = @imagettfbbox($fontSize, 0, $fontPath, $line);
            $textW = is_array($bbox) ? abs($bbox[2] - $bbox[0]) : 0;
            $x = match ($align) {
                EscposPrinter::JUSTIFY_CENTER => max(0, (int) floor(($widthPx - $textW) / 2)),
                EscposPrinter::JUSTIFY_RIGHT => max(0, $widthPx - $textW - 4),
                default => 2,
            };
            @imagettftext($img, $fontSize, 0, $x, $y, $black, $fontPath, $line);
            if ($bold) {
                @imagettftext($img, $fontSize, 0, $x + 1, $y, $black, $fontPath, $line);
            }
            $y += $lineHeight;
        }

        $bytesPerRow = (int) ($widthPx / 8);
        $bandHeight = 24;
        $connector = $printer->getPrintConnector();
        for ($bandY = 0; $bandY < $totalHeight; $bandY += $bandHeight) {
            $sliceH = min($bandHeight, $totalHeight - $bandY);
            $raster = '';
            for ($py = 0; $py < $sliceH; $py++) {
                $rowY = $bandY + $py;
                for ($bx = 0; $bx < $bytesPerRow; $bx++) {
                    $byte = 0;
                    for ($bit = 0; $bit < 8; $bit++) {
                        $px = ($bx * 8) + $bit;
                        $rgb = imagecolorat($img, $px, $rowY);
                        $r = ($rgb >> 16) & 0xFF;
                        $g = ($rgb >> 8) & 0xFF;
                        $b = $rgb & 0xFF;
                        if ((($r * 299 + $g * 587 + $b * 114) / 1000) < 160) {
                            $byte |= (0x80 >> $bit);
                        }
                    }
                    $raster .= chr($byte);
                }
            }
            $xL = $bytesPerRow & 0xFF;
            $xH = ($bytesPerRow >> 8) & 0xFF;
            $yL = $sliceH & 0xFF;
            $yH = ($sliceH >> 8) & 0xFF;
            $connector->write("\x1D\x76\x30\x00".chr($xL).chr($xH).chr($yL).chr($yH).$raster);
        }

        imagedestroy($img);

        return true;
    }

    private function resolveIndicFontPath(string $text, bool $bold): ?string
    {
        $scriptFonts = [
            '/[\x{0900}-\x{097F}]/u' => ['NotoSansDevanagari-Regular.ttf', 'KohinoorDevanagari-Regular.ttf'],
            '/[\x{0C00}-\x{0C7F}]/u' => ['NotoSansTelugu-Regular.ttf', 'KohinoorTelugu-Regular.ttf'],
            '/[\x{0B80}-\x{0BFF}]/u' => ['NotoSansTamil-Regular.ttf', 'TamilMN.ttc'],
            '/[\x{0C80}-\x{0CFF}]/u' => ['NotoSansKannada-Regular.ttf', 'KannadaMN.ttc'],
            '/[\x{0D00}-\x{0D7F}]/u' => ['NotoSansMalayalam-Regular.ttf', 'MalayalamMN.ttc'],
            '/[\x{0980}-\x{09FF}]/u' => ['NotoSansBengali-Regular.ttf', 'BanglaMN.ttc'],
            '/[\x{0A80}-\x{0AFF}]/u' => ['NotoSansGujarati-Regular.ttf', 'GujaratiMT.ttf'],
        ];
        $searchDirs = [
            resource_path('fonts'),
            '/usr/share/fonts/truetype/noto',
            '/usr/share/fonts/google-noto',
            '/usr/share/fonts/truetype/dejavu',
            '/System/Library/Fonts/Supplemental',
            '/Library/Fonts',
        ];
        foreach ($scriptFonts as $regex => $names) {
            if (! preg_match($regex, $text)) {
                continue;
            }
            foreach ($searchDirs as $dir) {
                foreach ($names as $name) {
                    $path = $dir.'/'.$name;
                    if (is_file($path)) {
                        return $path;
                    }
                }
            }
        }
        $fallback = $bold
            ? base_path('vendor/dompdf/dompdf/lib/fonts/DejaVuSans-Bold.ttf')
            : base_path('vendor/dompdf/dompdf/lib/fonts/DejaVuSans.ttf');

        return is_file($fallback) ? $fallback : null;
    }

    public function supports(PrinterType $type): bool
    {
        return in_array($type, [
            PrinterType::THERMAL_58MM,
            PrinterType::THERMAL_80MM,
            PrinterType::LABEL,
        ]);
    }

    public function getName(): string
    {
        return 'escpos';
    }

    public function validateTemplate(BlockTemplate $template): array
    {
        $errors = [];

        foreach ($template->blocks as $index => $block) {
            $blockObj = is_array($block) ? (object) $block : $block;
            $type = $blockObj->type ?? 'text';

            if (isset($blockObj->content)) {
                if (str_contains($blockObj->content, "\x1b")) {
                    $errors[] = "Block '{$type}' contains raw ESC/POS escape sequences";
                }
                if (str_contains(strtolower($blockObj->content), '<script')) {
                    $errors[] = "Block '{$type}' contains forbidden script tag";
                }
            }

            if ($type === 'spacer' || $type === 'feed') {
                $lines = $blockObj->lines ?? 1;
                if (! is_int($lines) || $lines < 0 || $lines > 8) {
                    $errors[] = "Block '{$type}' at index {$index} must specify an integer line count between 0 and 8";
                }
            }

            if ($type === 'cut') {
                $mode = $blockObj->mode ?? 'partial';
                if (! in_array($mode, ['none', 'partial', 'full'])) {
                    $errors[] = "Cut block specifies invalid mode '{$mode}'";
                }
            }
        }

        $cutIndices = [];
        foreach ($template->blocks as $index => $block) {
            $blockObj = is_array($block) ? (object) $block : $block;
            if (($blockObj->type ?? '') === 'cut') {
                $cutIndices[] = $index;
            }
        }

        if (count($cutIndices) > 1) {
            $errors[] = 'Template contains multiple cut blocks (only one allowed at end)';
        }

        if (! empty($cutIndices) && end($cutIndices) !== count($template->blocks) - 1) {
            $errors[] = 'Cut block must be the last block in template';
        }

        return $errors;
    }
}
