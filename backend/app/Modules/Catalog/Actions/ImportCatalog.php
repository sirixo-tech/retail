<?php

namespace App\Modules\Catalog\Actions;

use App\Jobs\ProcessCatalogImportJob;
use App\Modules\Catalog\Models\Identifier;
use App\Modules\Catalog\Models\ImportBatch;
use App\Modules\Catalog\Models\ImportRow;
use App\Modules\Catalog\Support\Gtin;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use InvalidArgumentException;

class ImportCatalog
{
    public const MAX_SYNC_ROWS = 500;

    public const MAX_TOTAL_ROWS = 10000;

    public const CHUNK_SIZE = 200;

    public function __construct(private SaveProduct $products) {}

    public function stage(string $csv, string $filename, bool $commit, array $options = []): ImportBatch
    {
        $lines = preg_split("/\r\n|\n|\r/", trim($csv)) ?: [];
        $header = str_getcsv((string) array_shift($lines));
        $header = array_map(fn ($col) => strtolower(trim((string) $col)), $header);

        $rows = [];
        foreach ($lines as $line) {
            if (trim($line) === '') {
                continue;
            }
            $values = str_getcsv($line);
            $payload = [];
            foreach ($header as $i => $column) {
                $payload[$column] = $values[$i] ?? null;
            }
            $rows[] = $payload;
        }

        return $this->stageRows($rows, $filename, $commit, array_merge($options, ['header' => $header]));
    }

    /**
     * @param  list<array<string, mixed>>  $rows
     * @param  array<string, mixed>  $options
     */
    public function stageRows(array $rows, string $filename, bool $commit, array $options = []): ImportBatch
    {
        if (count($rows) > self::MAX_TOTAL_ROWS) {
            throw new InvalidArgumentException('Import exceeds maximum limit of '.self::MAX_TOTAL_ROWS.' rows per upload.');
        }

        $mapping = is_array($options['mapping'] ?? null) ? $options['mapping'] : [];
        $header = is_array($options['header'] ?? null)
            ? $options['header']
            : ($rows !== [] ? array_keys((array) $rows[0]) : []);

        $sourceFormat = strtolower(pathinfo($filename, PATHINFO_EXTENSION) ?: 'csv');
        if (! in_array($sourceFormat, ['csv', 'xlsx', 'xls', 'json'], true)) {
            $sourceFormat = 'csv';
        }

        $shouldQueueAsync = $commit && count($rows) > self::MAX_SYNC_ROWS && empty($options['force_sync']);

        $batch = ImportBatch::query()->create([
            'source' => $sourceFormat,
            'filename' => $filename,
            'mapping' => $mapping !== [] ? $mapping : $header,
            'status' => $shouldQueueAsync ? 'queued' : 'staged',
            'dry_run' => ! $commit,
        ]);

        $autoGenerateGtin = (bool) ($options['auto_generate_gtin'] ?? false);
        $autoPublish = (bool) ($options['auto_publish'] ?? false);
        $defaultCategoryId = $options['default_category_id'] ?? null;
        $defaultTaxClassId = $options['default_tax_class_id'] ?? null;

        /** @var array<string, bool> $seenMap */
        $seenMap = [];
        $ok = 0;
        $bad = 0;
        $importRowsTable = (new ImportRow)->getTable();
        $now = now();

        foreach (array_chunk($rows, self::CHUNK_SIZE, true) as $chunk) {
            $prepared = [];
            $candidateGtins = [];

            foreach ($chunk as $index => $rawRow) {
                $payload = $this->normalisePayload((array) $rawRow, $mapping);
                if ($autoGenerateGtin && empty($payload['gtin'])) {
                    $payload['gtin'] = Gtin::generateEan13();
                }

                $normalised = null;
                $gtinError = null;
                try {
                    $normalised = Gtin::normalise((string) ($payload['gtin'] ?? ''));
                    $candidateGtins[] = $normalised;
                } catch (InvalidArgumentException $e) {
                    $gtinError = $e->getMessage();
                }

                $prepared[] = [$index, $payload, $normalised, $gtinError];
            }

            // PERF-05: Batch-check existing GTINs once per 200-row chunk instead of N+1 exists() queries
            $uniqueCandidates = array_values(array_unique($candidateGtins));
            $existingGtins = $uniqueCandidates === []
                ? []
                : array_fill_keys(
                    Identifier::query()
                        ->whereIn('value_normalised', $uniqueCandidates)
                        ->pluck('value_normalised')
                        ->map(static fn ($v): string => (string) $v)
                        ->all(),
                    true
                );

            $rowInserts = [];
            foreach ($prepared as [$index, $payload, $normalised, $gtinError]) {
                $errors = [];
                if (trim((string) ($payload['name'] ?? '')) === '') {
                    $errors[] = 'Name is required.';
                }
                if ($gtinError !== null) {
                    $errors[] = $gtinError;
                } elseif ($normalised !== null && (isset($seenMap[$normalised]) || isset($existingGtins[$normalised]))) {
                    $errors[] = 'Duplicate barcode.';
                }

                $status = $errors === [] ? 'valid' : 'error';
                $productId = null;

                if ($status === 'valid' && $normalised !== null) {
                    $seenMap[$normalised] = true;
                    $ok++;
                    if ($commit && ! $shouldQueueAsync) {
                        $productId = $this->createProductFromPayload(
                            $payload,
                            $sourceFormat,
                            $defaultCategoryId,
                            $defaultTaxClassId,
                            $autoPublish,
                            $options['actor_id'] ?? null,
                        );
                    }
                } else {
                    $bad++;
                }

                $rowInserts[] = [
                    'id' => (string) Str::uuid7(),
                    'batch_id' => $batch->id,
                    'row_number' => $index + 2,
                    'payload' => json_encode($payload),
                    'status' => $status,
                    'errors' => json_encode($errors),
                    'product_id' => $productId,
                    'created_at' => $now,
                    'updated_at' => $now,
                ];
            }

            if ($rowInserts !== []) {
                DB::table($importRowsTable)->insert($rowInserts);
            }
        }

        if ($shouldQueueAsync) {
            $batch->update([
                'status' => 'queued',
                'stats' => ['valid' => $ok, 'errors' => $bad, 'total' => $ok + $bad, 'queued' => true],
            ]);

            ProcessCatalogImportJob::dispatch((string) $batch->id, [
                'source' => $sourceFormat,
                'auto_publish' => $autoPublish,
                'default_category_id' => $defaultCategoryId,
                'default_tax_class_id' => $defaultTaxClassId,
                'actor_id' => $options['actor_id'] ?? null,
            ]);

            return $batch->fresh();
        }

        $batch->update([
            'status' => $commit ? 'committed' : 'dry_run',
            'stats' => ['valid' => $ok, 'errors' => $bad, 'total' => $ok + $bad],
        ]);

        return $batch->fresh('rows');
    }

    /**
     * Commit a previously queued ImportBatch in 200-row chunks (invoked by ProcessCatalogImportJob).
     *
     * @param  array<string, mixed>  $options
     */
    public function commitStagedBatch(ImportBatch $batch, array $options = []): ImportBatch
    {
        $batch->update(['status' => 'processing']);

        $sourceFormat = (string) ($options['source'] ?? $batch->source ?? 'csv');
        $autoPublish = (bool) ($options['auto_publish'] ?? false);
        $defaultCategoryId = $options['default_category_id'] ?? null;
        $defaultTaxClassId = $options['default_tax_class_id'] ?? null;
        $actorId = $options['actor_id'] ?? null;

        $committed = 0;
        $errors = 0;

        ImportRow::query()
            ->where('batch_id', $batch->id)
            ->where('status', 'valid')
            ->whereNull('product_id')
            ->orderBy('row_number')
            ->chunk(self::CHUNK_SIZE, function ($chunk) use (
                $sourceFormat,
                $defaultCategoryId,
                $defaultTaxClassId,
                $autoPublish,
                $actorId,
                &$committed,
                &$errors,
            ): void {
                foreach ($chunk as $row) {
                    $payload = is_array($row->payload) ? $row->payload : [];
                    try {
                        $productId = $this->createProductFromPayload(
                            $payload,
                            $sourceFormat,
                            $defaultCategoryId,
                            $defaultTaxClassId,
                            $autoPublish,
                            $actorId,
                        );
                        $row->update(['product_id' => $productId]);
                        $committed++;
                    } catch (\Throwable $e) {
                        $row->update([
                            'status' => 'error',
                            'errors' => [$e->getMessage()],
                        ]);
                        $errors++;
                    }
                }
            });

        $existingStats = is_array($batch->stats) ? $batch->stats : [];
        $batch->update([
            'status' => 'committed',
            'stats' => array_merge($existingStats, [
                'committed' => $committed,
                'errors' => ((int) ($existingStats['errors'] ?? 0)) + $errors,
                'queued' => false,
            ]),
        ]);

        return $batch->fresh();
    }

    /**
     * @param  array<string, mixed>  $payload
     */
    private function createProductFromPayload(
        array $payload,
        string $sourceFormat,
        mixed $defaultCategoryId,
        mixed $defaultTaxClassId,
        bool $autoPublish,
        mixed $actorId,
    ): string {
        $categoryId = ! empty($payload['category_id'])
            ? (string) $payload['category_id']
            : (! empty($payload['category'])
                ? $this->products->categoryId((string) $payload['category'], true)
                : $defaultCategoryId);

        $brandId = ! empty($payload['brand_id'])
            ? (string) $payload['brand_id']
            : (! empty($payload['brand'])
                ? $this->products->brandId((string) $payload['brand'], true)
                : null);

        $gstBps = isset($payload['gst_bps']) && $payload['gst_bps'] !== ''
            ? (int) $payload['gst_bps']
            : (isset($payload['gst_rate']) && $payload['gst_rate'] !== '' ? (int) round(((float) $payload['gst_rate']) * 100) : null);

        $taxClassId = ! empty($payload['tax_class_id'])
            ? (string) $payload['tax_class_id']
            : ($this->products->taxClassId($payload['hsn'] ?? ($payload['tax_class'] ?? null), $gstBps) ?? $defaultTaxClassId);

        $mrpPaise = null;
        if (isset($payload['mrp_paise']) && $payload['mrp_paise'] !== '') {
            $mrpPaise = (int) $payload['mrp_paise'];
        } elseif (isset($payload['mrp']) && $payload['mrp'] !== '') {
            $mrpPaise = (int) round(((float) $payload['mrp']) * 100);
        } elseif (isset($payload['selling_price']) && $payload['selling_price'] !== '') {
            $mrpPaise = (int) round(((float) $payload['selling_price']) * 100);
        }

        $product = $this->products->create([
            'name' => (string) $payload['name'],
            'gtin' => (string) $payload['gtin'],
            'category_id' => $categoryId,
            'brand_id' => $brandId,
            'tax_class_id' => $taxClassId,
            'description' => $payload['description'] ?? null,
            'reference_mrp_paise' => $mrpPaise,
            'source' => $sourceFormat,
        ]);

        if (! empty($payload['image_url'])) {
            $product->image_url = (string) $payload['image_url'];
            $product->save();
        }

        if ($autoPublish && $product->category_id && $product->tax_class_id) {
            try {
                $this->products->publish($product, $actorId);
            } catch (InvalidArgumentException) {
                // Keep as draft if publish requirements not met
            }
        }

        return (string) $product->id;
    }

    /**
     * @param  array<string, mixed>  $raw
     * @param  array<string, string>  $mapping
     * @return array<string, mixed>
     */
    private function normalisePayload(array $raw, array $mapping = []): array
    {
        $lower = [];
        foreach ($raw as $k => $v) {
            $lower[strtolower(trim((string) $k))] = is_string($v) ? trim($v) : $v;
        }

        // Apply explicit field mapping if provided: e.g. ['name' => 'Product Title', 'gtin' => 'EAN Code']
        foreach ($mapping as $targetField => $sourceColumn) {
            if (! is_string($sourceColumn) || trim($sourceColumn) === '') {
                continue;
            }
            $sourceKey = strtolower(trim($sourceColumn));
            if (array_key_exists($sourceKey, $lower)) {
                $lower[$targetField] = $lower[$sourceKey];
            } elseif (array_key_exists($sourceColumn, $raw)) {
                $lower[$targetField] = $raw[$sourceColumn];
            }
        }

        return [
            'name' => $lower['name'] ?? ($lower['product_name'] ?? ($lower['title'] ?? ($lower['item_name'] ?? ''))),
            'gtin' => $lower['gtin'] ?? ($lower['barcode'] ?? ($lower['ean'] ?? ($lower['ean13'] ?? ($lower['upc'] ?? ($lower['sku'] ?? ''))))),
            'category' => $lower['category'] ?? ($lower['category_name'] ?? null),
            'category_id' => $lower['category_id'] ?? null,
            'brand' => $lower['brand'] ?? ($lower['brand_name'] ?? null),
            'brand_id' => $lower['brand_id'] ?? null,
            'hsn' => $lower['hsn'] ?? ($lower['hsn_code'] ?? null),
            'tax_class' => $lower['tax_class'] ?? null,
            'tax_class_id' => $lower['tax_class_id'] ?? null,
            'gst_bps' => $lower['gst_bps'] ?? null,
            'gst_rate' => $lower['gst_rate'] ?? ($lower['tax_rate'] ?? ($lower['gst'] ?? null)),
            'mrp_paise' => $lower['mrp_paise'] ?? ($lower['reference_mrp_paise'] ?? null),
            'mrp' => $lower['mrp'] ?? ($lower['price'] ?? ($lower['selling_price'] ?? null)),
            'description' => $lower['description'] ?? null,
            'image_url' => $lower['image_url'] ?? ($lower['image'] ?? null),
        ];
    }
}
