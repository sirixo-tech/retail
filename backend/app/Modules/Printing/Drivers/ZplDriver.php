<?php

namespace App\Modules\Printing\Drivers;

/**
 * W5.4 (D13): Zebra ZPL-II thermal label compiler for product price stickers,
 * EAN-13 / Code 128 barcodes, variable-weight scale labels, and warehouse bin labels.
 */
class ZplDriver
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
     *     copies?: int
     * }  $label
     */
    public function compileProductLabel(array $label): string
    {
        $store = $this->esc((string) ($label['store_name'] ?? ''));
        $name = $this->esc(mb_substr((string) ($label['name'] ?? 'Item'), 0, 32));
        $barcode = preg_replace('/[^A-Za-z0-9\-]/', '', (string) ($label['barcode'] ?? '0000000000000')) ?: '000000';
        $sym = strtoupper((string) ($label['symbology'] ?? (preg_match('/^\d{13}$/', $barcode) ? 'EAN13' : 'CODE128')));
        $copies = max(1, min(100, (int) ($label['copies'] ?? 1)));

        $mrp = isset($label['mrp_paise']) && $label['mrp_paise'] !== null
            ? 'MRP Rs.'.number_format(((int) $label['mrp_paise']) / 100, 2)
            : '';
        $sell = isset($label['selling_price_paise']) && $label['selling_price_paise'] !== null
            ? 'Price Rs.'.number_format(((int) $label['selling_price_paise']) / 100, 2)
            : '';
        $priceLine = trim($mrp.'  '.$sell);

        $metaParts = array_filter([
            ! empty($label['net_weight']) ? 'WT:'.$this->esc((string) $label['net_weight']) : null,
            ! empty($label['packed_date']) ? 'PKD:'.$this->esc((string) $label['packed_date']) : null,
            ! empty($label['expiry_date']) ? 'EXP:'.$this->esc((string) $label['expiry_date']) : null,
            ! empty($label['fssai']) ? 'FSSAI:'.$this->esc((string) $label['fssai']) : null,
        ]);
        $metaLine = implode('  ', $metaParts);

        $wMm = max(25, min(110, (int) ($label['width_mm'] ?? 50)));
        $hMm = max(15, min(100, (int) ($label['height_mm'] ?? 30)));
        $rawDpi = (int) ($label['dpi'] ?? 203);
        $dpi = in_array($rawDpi, [203, 300], true) ? $rawDpi : 203;
        $dpm = $dpi === 300 ? 12 : 8;
        $pw = $wMm * $dpm;
        $ll = $hMm * $dpm;

        $barcodeCmd = ($sym === 'EAN13' && preg_match('/^\d{13}$/', $barcode))
            ? "^FO24,84^BY2,2,58^BEN,58,Y,N^FD{$barcode}^FS"
            : "^FO24,84^BY2,2,58^BCN,58,Y,N,N^FD{$barcode}^FS";

        $lines = [
            '^XA',
            '^CI28',
            "^PW{$pw}",
            "^LL{$ll}",
            $store !== '' ? "^FO24,14^A0N,20,20^FD{$store}^FS" : '',
            "^FO24,38^A0N,24,24^FD{$name}^FS",
            $priceLine !== '' ? "^FO24,62^A0N,20,20^FD{$priceLine}^FS" : '',
            $barcodeCmd,
            $metaLine !== '' ? "^FO24,166^A0N,16,16^FD{$metaLine}^FS" : '',
            "^PQ{$copies}",
            '^XZ',
        ];

        return implode("\n", array_filter($lines));
    }

    private function esc(string $text): string
    {
        $text = str_replace('₹', 'Rs.', $text);

        return str_replace(['^', '~', "\r", "\n"], ' ', trim($text));
    }
}
