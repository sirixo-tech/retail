<?php

namespace App\Support;

use RuntimeException;
use ZipArchive;

/**
 * Zero-dependency native PHP Office Open XML (.xlsx) & CSV spreadsheet reader/writer (W4.1 / B1-07).
 * Uses PHP's built-in ZipArchive + SimpleXML so XLSX templates, bulk imports, and error reports
 * work reliably in every environment (including streamed ZIP data descriptors & sparse cell refs)
 * without heavy third-party memory overhead.
 */
final class SimpleXlsx
{
    private const MAX_DECOMPRESSED_BYTES = 26_214_400; // 25 MB

    private const MAX_ROWS = 50_000;

    private const MAX_COLUMNS = 256;

    private const MAIN_NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';

    private const REL_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

    /**
     * Parse an uploaded .xlsx or .csv file into normalized header-keyed rows.
     *
     * @return array{headers: list<string>, rows: list<array<string, string>>}
     */
    public static function parseFile(string $filePath, string $extension): array
    {
        $ext = strtolower(ltrim($extension, '.'));
        if ($ext === 'csv' || $ext === 'txt') {
            return self::parseCsv($filePath);
        }

        if ($ext === 'xlsx') {
            return self::parseXlsx($filePath);
        }

        if ($ext === 'xls') {
            // Try XLSX zip first (many exports use .xls extension on OOXML or TSV/CSV text)
            $zip = new ZipArchive;
            if ($zip->open($filePath) === true) {
                $zip->close();

                return self::parseXlsx($filePath);
            }

            $sample = (string) file_get_contents($filePath, false, null, 0, 512);
            if (preg_match('/[\x00-\x08\x0E-\x1F]/', $sample)) {
                throw new RuntimeException('Legacy binary .xls format is not supported. Save the file as .xlsx or .csv and upload again.');
            }

            return self::parseCsv($filePath);
        }

        throw new RuntimeException("Unsupported spreadsheet format: .{$ext}. Upload .xlsx or .csv.");
    }

    /**
     * Parse raw CSV/TSV text (UTF-8 BOM safe, auto-detects ',', ';', or '\t', RFC-4180 quoted fields).
     *
     * @return array{headers: list<string>, rows: list<array<string, string>>}
     */
    public static function parseCsvString(string $content): array
    {
        if (str_starts_with($content, "\xEF\xBB\xBF")) {
            $content = substr($content, 3);
        }

        if (trim($content) === '') {
            return ['headers' => [], 'rows' => []];
        }

        $handle = fopen('php://temp', 'r+b');
        if (! $handle) {
            throw new RuntimeException('Unable to allocate temporary buffer for CSV parsing.');
        }

        try {
            fwrite($handle, $content);
            rewind($handle);

            return self::parseCsvHandle($handle, 0);
        } finally {
            fclose($handle);
        }
    }

    /**
     * @return array{headers: list<string>, rows: list<array<string, string>>}
     */
    private static function parseCsv(string $filePath): array
    {
        $handle = fopen($filePath, 'rb');
        if (! $handle) {
            throw new RuntimeException('Unable to read uploaded spreadsheet file.');
        }

        try {
            // Strip leading UTF-8 BOM (\xEF\xBB\xBF) before fgetcsv so quoted first headers parse cleanly
            $bom = fread($handle, 3);
            $startOffset = ($bom === "\xEF\xBB\xBF") ? 3 : 0;
            fseek($handle, $startOffset);

            return self::parseCsvHandle($handle, $startOffset);
        } finally {
            fclose($handle);
        }
    }

    /**
     * @param  resource  $handle
     * @return array{headers: list<string>, rows: list<array<string, string>>}
     */
    private static function parseCsvHandle($handle, int $startOffset): array
    {
        $firstLine = '';
        while (($line = fgets($handle)) !== false) {
            if (trim($line) !== '') {
                $firstLine = $line;
                break;
            }
        }

        if ($firstLine === '') {
            return ['headers' => [], 'rows' => []];
        }

        $delimiter = self::detectCsvDelimiter($firstLine);
        fseek($handle, $startOffset);

        $headers = [];
        $rows = [];

        while (($raw = fgetcsv($handle, 0, $delimiter, '"', '')) !== false) {
            if ($raw === [null] || $raw === []) {
                continue;
            }
            if (count($raw) > self::MAX_COLUMNS) {
                throw new RuntimeException('Spreadsheet exceeds the maximum allowed limit of '.self::MAX_COLUMNS.' columns.');
            }

            if ($headers === []) {
                $allBlank = true;
                foreach ($raw as $cell) {
                    if (trim((string) $cell) !== '') {
                        $allBlank = false;
                        break;
                    }
                }
                if ($allBlank) {
                    continue;
                }

                $headers = array_map(
                    static fn ($h): string => self::normalizeHeader((string) $h),
                    $raw
                );

                continue;
            }

            $assoc = [];
            $hasAnyValue = false;
            foreach ($headers as $idx => $key) {
                if ($key === '') {
                    continue;
                }
                $val = trim((string) ($raw[$idx] ?? ''));
                if ($val !== '') {
                    $hasAnyValue = true;
                }
                $assoc[$key] = $val;
            }

            if ($hasAnyValue) {
                if (count($rows) >= self::MAX_ROWS) {
                    throw new RuntimeException('Spreadsheet exceeds the maximum allowed limit of '.self::MAX_ROWS.' rows.');
                }
                $rows[] = $assoc;
            }
        }

        return ['headers' => array_values(array_filter($headers)), 'rows' => $rows];
    }

    /**
     * Detect CSV delimiter among ',', ';', and "\t" by counting unquoted occurrences on the header line.
     */
    private static function detectCsvDelimiter(string $line): string
    {
        $counts = [
            ',' => 0,
            ';' => 0,
            "\t" => 0,
        ];

        $inQuotes = false;
        $len = strlen($line);
        for ($i = 0; $i < $len; $i++) {
            $ch = $line[$i];
            if ($ch === '"') {
                if ($inQuotes && ($i + 1) < $len && $line[$i + 1] === '"') {
                    $i++;
                } else {
                    $inQuotes = ! $inQuotes;
                }

                continue;
            }
            if (! $inQuotes && isset($counts[$ch])) {
                $counts[$ch]++;
            }
        }

        $best = ',';
        $bestCount = $counts[','];
        if ($counts[';'] > $bestCount) {
            $best = ';';
            $bestCount = $counts[';'];
        }
        if ($counts["\t"] > $bestCount) {
            $best = "\t";
        }

        return $best;
    }

    /**
     * @return array{headers: list<string>, rows: list<array<string, string>>}
     */
    private static function parseXlsx(string $filePath): array
    {
        $zip = new ZipArchive;
        if ($zip->open($filePath) !== true) {
            throw new RuntimeException('Could not open .xlsx workbook. Ensure the file is a valid Excel (.xlsx) archive.');
        }

        try {
            $totalBytes = 0;
            for ($i = 0; $i < $zip->numFiles; $i++) {
                $stat = $zip->statIndex($i);
                if (is_array($stat)) {
                    $totalBytes += (int) ($stat['size'] ?? 0);
                    if ($totalBytes > self::MAX_DECOMPRESSED_BYTES) {
                        throw new RuntimeException('Spreadsheet archive exceeds the 25MB decompressed size limit.');
                    }
                }
            }

            $bytesRead = 0;
            $sharedStrings = [];
            $ssXml = self::readZipEntryBounded($zip, 'xl/sharedStrings.xml', $bytesRead);
            if (is_string($ssXml) && $ssXml !== '') {
                $ss = self::loadSafeXml($ssXml);
                if ($ss !== false) {
                    $ssMain = $ss->children(self::MAIN_NS);
                    $siNodes = count($ssMain->si) > 0 ? $ssMain->si : $ss->si;
                    foreach ($siNodes as $si) {
                        $sharedStrings[] = self::extractTextNode($si);
                    }
                }
            }

            $sheetXml = null;
            $firstSheetPath = self::resolveFirstWorksheetPath($zip, $bytesRead);
            if ($firstSheetPath !== null) {
                $sheetXml = self::readZipEntryBounded($zip, $firstSheetPath, $bytesRead);
            }

            if (! is_string($sheetXml) || $sheetXml === '') {
                $sheetXml = self::readZipEntryBounded($zip, 'xl/worksheets/sheet1.xml', $bytesRead);
            }

            if (! is_string($sheetXml) || $sheetXml === '') {
                // Fallback: locate first worksheet file inside xl/worksheets/
                for ($i = 0; $i < $zip->numFiles; $i++) {
                    $name = (string) $zip->getNameIndex($i);
                    if (preg_match('#^xl/worksheets/sheet\d+\.xml$#i', $name)) {
                        $sheetXml = self::readZipEntryBounded($zip, $name, $bytesRead);
                        break;
                    }
                }
            }

            if (! is_string($sheetXml) || $sheetXml === '') {
                throw new RuntimeException('No worksheet found inside the .xlsx workbook.');
            }

            $sheet = self::loadSafeXml($sheetXml);
            if ($sheet === false) {
                throw new RuntimeException('Worksheet XML could not be parsed.');
            }

            $sheetMain = $sheet->children(self::MAIN_NS);
            $sheetData = isset($sheetMain->sheetData) ? $sheetMain->sheetData : ($sheet->sheetData ?? null);
            if ($sheetData === null) {
                throw new RuntimeException('Worksheet XML does not contain sheetData.');
            }

            $rowNodes = count($sheetData->children(self::MAIN_NS)->row) > 0
                ? $sheetData->children(self::MAIN_NS)->row
                : $sheetData->row;

            $headers = [];
            $rows = [];
            $rowCount = 0;

            foreach ($rowNodes as $rowNode) {
                $rowCount++;
                if ($rowCount > self::MAX_ROWS + 1) {
                    throw new RuntimeException('Spreadsheet exceeds the maximum allowed limit of '.self::MAX_ROWS.' rows.');
                }

                $cells = [];
                $colCursor = 0;
                $cNodes = count($rowNode->children(self::MAIN_NS)->c) > 0
                    ? $rowNode->children(self::MAIN_NS)->c
                    : $rowNode->c;

                foreach ($cNodes as $c) {
                    $attrs = $c->attributes();
                    $ref = (string) ($attrs['r'] ?? '');
                    $colIdx = $ref !== '' ? self::colRefToIndex($ref) : $colCursor;
                    if ($colIdx >= self::MAX_COLUMNS) {
                        throw new RuntimeException('Spreadsheet exceeds the maximum allowed limit of '.self::MAX_COLUMNS.' columns.');
                    }
                    $colCursor = $colIdx + 1;

                    $type = (string) ($attrs['t'] ?? '');
                    $cMain = $c->children(self::MAIN_NS);
                    $vNode = isset($cMain->v) ? $cMain->v : ($c->v ?? null);
                    $isNode = isset($cMain->is) ? $cMain->is : ($c->is ?? null);

                    if ($type === 's') {
                        $ssIdx = (int) ($vNode ?? -1);
                        $val = $ssIdx >= 0 ? ($sharedStrings[$ssIdx] ?? '') : '';
                    } elseif ($type === 'inlineStr') {
                        $val = $isNode !== null ? self::extractTextNode($isNode) : '';
                    } elseif ($type === 'b') {
                        $val = ((string) ($vNode ?? '0')) === '1' ? 'true' : 'false';
                    } else {
                        $val = (string) ($vNode ?? '');
                    }

                    $cells[$colIdx] = trim($val);
                }

                if ($cells === []) {
                    continue;
                }

                $maxCol = max(array_keys($cells));
                if ($headers === []) {
                    $headerHasContent = false;
                    $candidate = [];
                    for ($i = 0; $i <= $maxCol; $i++) {
                        $norm = self::normalizeHeader($cells[$i] ?? '');
                        if ($norm !== '') {
                            $headerHasContent = true;
                        }
                        $candidate[$i] = $norm;
                    }
                    if ($headerHasContent) {
                        $headers = $candidate;
                    }

                    continue;
                }

                $assoc = [];
                $hasAnyValue = false;
                foreach ($headers as $idx => $key) {
                    if ($key === '') {
                        continue;
                    }
                    $val = $cells[$idx] ?? '';
                    if ($val !== '') {
                        $hasAnyValue = true;
                    }
                    $assoc[$key] = $val;
                }

                if ($hasAnyValue) {
                    if (count($rows) >= self::MAX_ROWS) {
                        throw new RuntimeException('Spreadsheet exceeds the maximum allowed limit of '.self::MAX_ROWS.' rows.');
                    }
                    $rows[] = $assoc;
                }
            }

            return ['headers' => array_values(array_filter($headers)), 'rows' => $rows];
        } finally {
            $zip->close();
        }
    }

    private static function resolveFirstWorksheetPath(ZipArchive $zip, int &$bytesRead): ?string
    {
        $wbXml = self::readZipEntryBounded($zip, 'xl/workbook.xml', $bytesRead);
        $relsXml = self::readZipEntryBounded($zip, 'xl/_rels/workbook.xml.rels', $bytesRead);
        if (! is_string($wbXml) || $wbXml === '' || ! is_string($relsXml) || $relsXml === '') {
            return null;
        }

        $wb = self::loadSafeXml($wbXml);
        $rels = self::loadSafeXml($relsXml);
        if ($wb === false || $rels === false) {
            return null;
        }

        $wbMain = $wb->children(self::MAIN_NS);
        $sheetsNode = isset($wbMain->sheets) ? $wbMain->sheets : ($wb->sheets ?? null);
        if ($sheetsNode === null) {
            return null;
        }
        $sheetList = count($sheetsNode->children(self::MAIN_NS)->sheet) > 0
            ? $sheetsNode->children(self::MAIN_NS)->sheet
            : $sheetsNode->sheet;

        $firstRid = '';
        foreach ($sheetList as $sheetEl) {
            $relAttrs = $sheetEl->attributes(self::REL_NS);
            $rid = (string) ($relAttrs['id'] ?? '');
            if ($rid !== '') {
                $firstRid = $rid;
                break;
            }
        }
        if ($firstRid === '') {
            return null;
        }

        foreach ($rels->Relationship as $rel) {
            if ((string) ($rel['Id'] ?? '') === $firstRid) {
                $target = trim((string) ($rel['Target'] ?? ''));
                if ($target === '') {
                    return null;
                }
                if (str_starts_with($target, '/')) {
                    return ltrim($target, '/');
                }
                if (str_starts_with($target, 'xl/')) {
                    return $target;
                }

                return 'xl/'.ltrim($target, './');
            }
        }

        return null;
    }

    private static function extractTextNode(\SimpleXMLElement $node): string
    {
        $main = $node->children(self::MAIN_NS);
        if (isset($main->t)) {
            return (string) $main->t;
        }
        if (isset($node->t)) {
            return (string) $node->t;
        }

        $runs = count($main->r) > 0 ? $main->r : $node->r;
        $combined = '';
        foreach ($runs as $run) {
            $runMain = $run->children(self::MAIN_NS);
            if (isset($runMain->t)) {
                $combined .= (string) $runMain->t;
            } elseif (isset($run->t)) {
                $combined .= (string) $run->t;
            }
        }

        return $combined;
    }

    /**
     * Build a genuine Excel .xlsx binary workbook from a single sheet's header & row arrays.
     *
     * @param  list<string>  $headers
     * @param  list<list<string|int|float|null>>  $rows
     */
    public static function buildXlsx(string $sheetName, array $headers, array $rows): string
    {
        return self::buildWorkbook([
            [
                'name' => $sheetName,
                'headers' => $headers,
                'rows' => $rows,
            ],
        ]);
    }

    /**
     * Build a genuine multi-sheet Excel .xlsx binary workbook with styled headers and Text-formatted columns.
     *
     * Each sheet entry supports:
     * - name: string (max 31 chars, sanitized)
     * - headers: list<string>
     * - rows: list<list<string|int|float|null>>
     * - text_columns?: list<int> (0-based column indexes formatted as Excel Text '@' to prevent scientific notation)
     * - column_widths?: array<int, float|int> (0-based column widths)
     *
     * @param  list<array{name: string, headers: list<string>, rows: list<list<string|int|float|null>>, text_columns?: list<int>, column_widths?: array<int, float|int>}>  $sheets
     */
    public static function buildWorkbook(array $sheets): string
    {
        if ($sheets === []) {
            $sheets = [['name' => 'Sheet1', 'headers' => [], 'rows' => []]];
        }

        $tmpFile = tempnam(sys_get_temp_dir(), 'selfx_xlsx_');
        if ($tmpFile === false) {
            throw new RuntimeException('Unable to allocate temporary spreadsheet file.');
        }

        $zip = new ZipArchive;
        if ($zip->open($tmpFile, ZipArchive::CREATE | ZipArchive::OVERWRITE) !== true) {
            @unlink($tmpFile);
            throw new RuntimeException('Unable to build .xlsx workbook archive.');
        }

        $usedNames = [];
        $sheetOverridesXml = '';
        $workbookRelsXml = '';
        $workbookSheetsXml = '';

        foreach (array_values($sheets) as $idx => $sheet) {
            $sheetNum = $idx + 1;
            $rawName = (string) ($sheet['name'] ?? "Sheet{$sheetNum}");
            $safeTitle = preg_replace('/[:\\\\\/?*\[\]]/', '', substr($rawName, 0, 31)) ?: "Sheet{$sheetNum}";
            $baseTitle = $safeTitle;
            $suffix = 1;
            while (in_array(strtolower($safeTitle), $usedNames, true)) {
                $safeTitle = substr($baseTitle, 0, max(1, 31 - strlen((string) $suffix) - 1)).'_'.$suffix++;
            }
            $usedNames[] = strtolower($safeTitle);

            $headers = array_values($sheet['headers'] ?? []);
            $rows = array_values($sheet['rows'] ?? []);
            $textCols = array_fill_keys(array_map('intval', $sheet['text_columns'] ?? []), true);
            $colWidths = $sheet['column_widths'] ?? [];

            $colCount = count($headers);
            foreach ($rows as $row) {
                $colCount = max($colCount, count($row));
            }

            $colsXml = '';
            if ($colCount > 0) {
                $colsXml = '<cols>';
                for ($c = 0; $c < $colCount; $c++) {
                    $colNum = $c + 1;
                    $width = isset($colWidths[$c]) ? (float) $colWidths[$c] : 18.0;
                    $styleAttr = isset($textCols[$c]) ? ' style="2"' : '';
                    $colsXml .= "<col min=\"{$colNum}\" max=\"{$colNum}\" width=\"{$width}\" customWidth=\"1\"{$styleAttr}/>";
                }
                $colsXml .= '</cols>';
            }

            $sheetRowsXml = '';
            $allRows = $headers !== [] ? array_merge([$headers], $rows) : $rows;

            foreach ($allRows as $rIdx => $row) {
                $rowNum = $rIdx + 1;
                $isHeaderRow = $headers !== [] && $rIdx === 0;
                $sheetRowsXml .= "<row r=\"{$rowNum}\">";

                foreach ($row as $cIdx => $cell) {
                    $colRef = self::indexToColRef((int) $cIdx).$rowNum;
                    $isTextCol = isset($textCols[(int) $cIdx]);

                    if ($isHeaderRow) {
                        $safeCell = SpreadsheetSanitizer::cell($cell);
                        $escaped = htmlspecialchars($safeCell, ENT_XML1 | ENT_QUOTES, 'UTF-8');
                        $sheetRowsXml .= "<c r=\"{$colRef}\" t=\"inlineStr\" s=\"1\"><is><t>{$escaped}</t></is></c>";
                    } elseif ($isTextCol) {
                        $safeCell = SpreadsheetSanitizer::cell($cell === null ? '' : (string) $cell);
                        $escaped = htmlspecialchars($safeCell, ENT_XML1 | ENT_QUOTES, 'UTF-8');
                        $sheetRowsXml .= "<c r=\"{$colRef}\" t=\"inlineStr\" s=\"2\"><is><t xml:space=\"preserve\">{$escaped}</t></is></c>";
                    } elseif (is_int($cell) || is_float($cell)) {
                        $sheetRowsXml .= "<c r=\"{$colRef}\"><v>{$cell}</v></c>";
                    } else {
                        $safeCell = SpreadsheetSanitizer::cell($cell);
                        $escaped = htmlspecialchars($safeCell, ENT_XML1 | ENT_QUOTES, 'UTF-8');
                        $sheetRowsXml .= "<c r=\"{$colRef}\" t=\"inlineStr\"><is><t>{$escaped}</t></is></c>";
                    }
                }

                $sheetRowsXml .= '</row>';
            }

            $zip->addFromString("xl/worksheets/sheet{$sheetNum}.xml", '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
                .'<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
                .$colsXml
                ."<sheetData>{$sheetRowsXml}</sheetData>"
                .'</worksheet>');

            $sheetOverridesXml .= "<Override PartName=\"/xl/worksheets/sheet{$sheetNum}.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml\"/>";
            $workbookRelsXml .= "<Relationship Id=\"rId{$sheetNum}\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet\" Target=\"worksheets/sheet{$sheetNum}.xml\"/>";
            $escSheet = htmlspecialchars($safeTitle, ENT_XML1 | ENT_QUOTES, 'UTF-8');
            $workbookSheetsXml .= "<sheet name=\"{$escSheet}\" sheetId=\"{$sheetNum}\" r:id=\"rId{$sheetNum}\"/>";
        }

        $stylesRid = 'rId'.(count($sheets) + 1);
        $workbookRelsXml .= "<Relationship Id=\"{$stylesRid}\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles\" Target=\"styles.xml\"/>";

        $zip->addFromString('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            .'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
            .'<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
            .'<Default Extension="xml" ContentType="application/xml"/>'
            .'<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
            .'<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'
            .$sheetOverridesXml
            .'</Types>');

        $zip->addFromString('_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            .'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
            .'<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>'
            .'</Relationships>');

        $zip->addFromString('xl/_rels/workbook.xml.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            .'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
            .$workbookRelsXml
            .'</Relationships>');

        $zip->addFromString('xl/workbook.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            .'<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
            ."<sheets>{$workbookSheetsXml}</sheets>"
            .'</workbook>');

        // Style 0 = General, Style 1 = Bold shaded header, Style 2 = Text (@, numFmtId=49) for SKU/Barcode columns
        $zip->addFromString('xl/styles.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            .'<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
            .'<fonts count="2">'
            .'<font><sz val="11"/><name val="Calibri"/></font>'
            .'<font><b/><sz val="11"/><name val="Calibri"/></font>'
            .'</fonts>'
            .'<fills count="3">'
            .'<fill><patternFill patternType="none"/></fill>'
            .'<fill><patternFill patternType="gray125"/></fill>'
            .'<fill><patternFill patternType="solid"><fgColor rgb="FFF3F4F6"/><bgColor indexed="64"/></patternFill></fill>'
            .'</fills>'
            .'<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>'
            .'<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
            .'<cellXfs count="3">'
            .'<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'
            .'<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>'
            .'<xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>'
            .'</cellXfs>'
            .'</styleSheet>');

        $zip->close();
        $bytes = (string) file_get_contents($tmpFile);
        @unlink($tmpFile);

        return $bytes;
    }

    private static function readZipEntryBounded(ZipArchive $zip, string $entryName, int &$bytesRead): ?string
    {
        $stat = $zip->statName($entryName);
        if (is_array($stat)) {
            $declaredSize = (int) ($stat['size'] ?? 0);
            if ($declaredSize > self::MAX_DECOMPRESSED_BYTES || ($bytesRead + $declaredSize) > self::MAX_DECOMPRESSED_BYTES) {
                throw new RuntimeException('Spreadsheet archive exceeds the 25MB decompressed size limit.');
            }
        }

        $stream = $zip->getStream($entryName);
        if (! is_resource($stream)) {
            return null;
        }

        $chunks = '';
        try {
            while (! feof($stream)) {
                $chunk = fread($stream, 65536);
                if ($chunk === false) {
                    break;
                }
                $bytesRead += strlen($chunk);
                if ($bytesRead > self::MAX_DECOMPRESSED_BYTES) {
                    throw new RuntimeException('Spreadsheet archive exceeds the 25MB decompressed size limit.');
                }
                $chunks .= $chunk;
            }
        } finally {
            fclose($stream);
        }

        return $chunks;
    }

    private static function loadSafeXml(string $xml): \SimpleXMLElement|false
    {
        if (preg_match('/<!(?:DOCTYPE|ENTITY)\b/i', $xml) === 1) {
            throw new RuntimeException('Disallowed XML declaration found in spreadsheet.');
        }

        $prevUseErrors = libxml_use_internal_errors(true);
        try {
            $parsed = simplexml_load_string($xml, \SimpleXMLElement::class, LIBXML_NONET | LIBXML_NOERROR | LIBXML_NOWARNING);
            libxml_clear_errors();

            return $parsed;
        } finally {
            libxml_use_internal_errors($prevUseErrors);
        }
    }

    private static function normalizeHeader(string $raw): string
    {
        $clean = preg_replace('/^\xEF\xBB\xBF/', '', $raw) ?? $raw;
        $clean = strtolower(trim($clean));
        $clean = rtrim($clean, '*');
        $clean = preg_replace('/[^a-z0-9]+/', '_', $clean) ?? $clean;

        return trim($clean, '_');
    }

    private static function colRefToIndex(string $cellRef): int
    {
        $letters = preg_replace('/[^A-Z]/', '', strtoupper($cellRef)) ?? '';
        $len = strlen($letters);
        if ($len === 0) {
            return 0;
        }
        // CRIT-24 / CRIT-08: Guard against sparse-column OOM DoS (e.g. ZZZZZ1 -> 12.3M elements)
        if ($len > 3) {
            throw new RuntimeException('Spreadsheet exceeds the maximum allowed limit of '.self::MAX_COLUMNS.' columns.');
        }

        $idx = 0;
        for ($i = 0; $i < $len; $i++) {
            $idx = $idx * 26 + (ord($letters[$i]) - ord('A') + 1);
        }

        $zeroBased = max(0, $idx - 1);
        if ($zeroBased >= self::MAX_COLUMNS) {
            throw new RuntimeException('Spreadsheet exceeds the maximum allowed limit of '.self::MAX_COLUMNS.' columns.');
        }

        return $zeroBased;
    }

    private static function indexToColRef(int $index): string
    {
        $letters = '';
        $n = $index + 1;
        while ($n > 0) {
            $mod = ($n - 1) % 26;
            $letters = chr(65 + $mod).$letters;
            $n = intdiv($n - 1, 26);
        }

        return $letters;
    }
}
