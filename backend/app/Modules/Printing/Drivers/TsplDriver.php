<?php

namespace App\Modules\Printing\Drivers;

/**
 * W5.4 (D13): TSPL2 thermal label compiler for Indian retail barcode printers
 * (TSC TE244, TVS LP-46, Rugtek BP02) supporting EAN-13, Code 128, and variable-weight scale stickers.
 */
class TsplDriver
{
    /**
     * @param  array{
     *     store_name?: string,
     *     name: string,
     *     barcode: string,
     *     symbology?: string,
     *     mrp_paise?: int|null,
     *     selling_price_paise?: int|null,
     *     net_weight?: string|null,
     *     packed_date?: string|null,
     *     expiry_date?: string|null,
     *     fssai?: string|null,
     *     width_mm?: int,
     *     height_mm?: int,
     *     copies?: int
     * }  $label
     */
    public function compileProductLabel(array $label): string
    {
        $w = max(25, min(110, (int) ($label['width_mm'] ?? 50)));
        $h = max(15, min(100, (int) ($label['height_mm'] ?? 30)));
        $copies = max(1, min(100, (int) ($label['copies'] ?? 1)));

        $store = $this->esc((string) ($label['store_name'] ?? ''));
        $name = $this->esc(mb_substr((string) ($label['name'] ?? 'Item'), 0, 30));
        $barcode = preg_replace('/[^A-Za-z0-9\-]/', '', (string) ($label['barcode'] ?? '0000000000000')) ?: '000000';
        $sym = strtoupper((string) ($label['symbology'] ?? (preg_match('/^\d{13}$/', $barcode) ? 'EAN13' : 'CODE128')));
        $tsplType = ($sym === 'EAN13' && preg_match('/^\d{13}$/', $barcode)) ? 'EAN13' : '128';

        $priceParts = [];
        if (isset($label['mrp_paise']) && $label['mrp_paise'] !== null) {
            $priceParts[] = 'MRP Rs.'.number_format(((int) $label['mrp_paise']) / 100, 2);
        }
        if (isset($label['selling_price_paise']) && $label['selling_price_paise'] !== null) {
            $priceParts[] = 'Rs.'.number_format(((int) $label['selling_price_paise']) / 100, 2);
        }
        $priceLine = $this->esc(implode(' | ', $priceParts));

        $metaParts = array_filter([
            ! empty($label['net_weight']) ? 'WT:'.$this->esc((string) $label['net_weight']) : null,
            ! empty($label['packed_date']) ? 'PKD:'.$this->esc((string) $label['packed_date']) : null,
            ! empty($label['expiry_date']) ? 'EXP:'.$this->esc((string) $label['expiry_date']) : null,
            ! empty($label['fssai']) ? 'FSSAI:'.$this->esc((string) $label['fssai']) : null,
        ]);
        $metaLine = $this->esc(implode(' ', $metaParts));

        // Dynamic vertical layout scaled to label height in dots (203 DPI = 8 dots/mm) so 15–20mm labels never clip (FLOW-25)
        $dotsH = $h * 8;
        $compact = $dotsH < 200;
        $y = $compact ? 6 : 12;
        $cmds = [
            "SIZE {$w} mm, {$h} mm",
            'GAP 2 mm, 0 mm',
            'DIRECTION 1',
            'CLS',
        ];
        if ($store !== '' && ! $compact) {
            $cmds[] = "TEXT 16,{$y},\"1\",0,1,1,\"{$store}\"";
            $y += 20;
        }
        $nameFont = $compact ? '1' : '2';
        $cmds[] = "TEXT 16,{$y},\"{$nameFont}\",0,1,1,\"{$name}\"";
        $y += $compact ? 18 : 26;
        if ($priceLine !== '') {
            $cmds[] = "TEXT 16,{$y},\"{$nameFont}\",0,1,1,\"{$priceLine}\"";
            $y += $compact ? 18 : 28;
        }
        $reserveBottom = ($metaLine !== '' && $dotsH >= 150) ? 24 : 8;
        $barcodeH = max(28, min(64, $dotsH - $y - $reserveBottom - 20));
        $cmds[] = "BARCODE 16,{$y},\"{$tsplType}\",{$barcodeH},1,0,2,2,\"{$barcode}\"";
        $y += $barcodeH + 22;
        if ($metaLine !== '' && $y + 14 <= $dotsH) {
            $cmds[] = "TEXT 16,{$y},\"1\",0,1,1,\"{$metaLine}\"";
        }
        $cmds[] = "PRINT {$copies},1";

        return implode("\n", $cmds)."\n";
    }

    private function esc(string $text): string
    {
        $text = str_replace(['₹', '–', '—', '•'], ['Rs.', '-', '-', '*'], $text);

        return str_replace(['"', "\r", "\n"], ' ', trim($text));
    }
}
