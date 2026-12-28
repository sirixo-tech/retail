<?php

namespace App\Modules\Catalog\Http\Controllers;

use App\Modules\Catalog\Actions\ImportCatalog;
use App\Modules\Catalog\Actions\SaveProduct;
use App\Modules\Catalog\Jobs\IngestCatalogPage;
use App\Modules\Catalog\Models\Brand;
use App\Modules\Catalog\Models\Category;
use App\Modules\Catalog\Models\ExternalSource;
use App\Modules\Catalog\Models\Identifier;
use App\Modules\Catalog\Models\ImportBatch;
use App\Modules\Catalog\Models\Product;
use App\Modules\Catalog\Models\TaxClass;
use App\Modules\Catalog\Sources\CatalogIngestor;
use App\Modules\Catalog\Support\Gtin;
use App\Modules\Catalog\Support\ProviderSchemaRegistry;
use App\Modules\Catalog\Support\SourceEndpoint;
use App\Services\ImageUploadService;
use App\Support\ActivityLogger;
use App\Support\ApiResponse;
use App\Support\SettingsDiffHelper;
use App\Support\Tenancy\TenantContext;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use InvalidArgumentException;

class CatalogController
{
    public function __construct(private SaveProduct $products, private ImportCatalog $imports) {}

    public function index(Request $request): JsonResponse
    {
        $query = Product::query()->with(['identifiers', 'category', 'brand', 'taxClass']);
        if ($request->user()?->kind !== 'platform') {
            $query->where('status', 'published');
        } elseif ($request->query('status')) {
            $query->where('status', $request->query('status'));
        }

        if ($search = $request->query('q')) {
            $query->where(function ($q) use ($search) {
                $q->where('name', 'like', '%'.$search.'%')
                    ->orWhere('description', 'like', '%'.$search.'%')
                    ->orWhereHas('identifiers', function ($iq) use ($search) {
                        $iq->where('value_normalised', 'like', '%'.$search.'%');
                    });
            });
        }

        if ($categoryId = $request->query('category_id')) {
            $query->where('category_id', $categoryId);
        }

        if ($brandId = $request->query('brand_id')) {
            $query->where('brand_id', $brandId);
        }

        if ($sourceFilter = $request->query('source')) {
            $query->where('source', $sourceFilter);
        }

        if ($minPrice = $request->query('min_price_paise')) {
            $query->where('reference_mrp_paise', '>=', (int) $minPrice);
        }

        if ($maxPrice = $request->query('max_price_paise')) {
            $query->where('reference_mrp_paise', '<=', (int) $maxPrice);
        }

        $sort = (string) $request->query('sort', 'name:asc');
        [$sortField, $sortDir] = str_contains($sort, ':') ? explode(':', $sort, 2) : [$sort, 'asc'];
        $sortDir = strtolower($sortDir) === 'desc' ? 'desc' : 'asc';
        if ($sortField === 'price') {
            $query->orderBy('reference_mrp_paise', $sortDir);
        } elseif ($sortField === 'updated_at') {
            $query->orderBy('updated_at', $sortDir);
        } else {
            $query->orderBy('name', $sortDir);
        }

        $storeId = $request->query('store_id') ? (string) $request->query('store_id') : null;
        $tenantId = (string) (
            $request->attributes->get('token_tenant_id')
            ?: ($request->hasSession() ? $request->session()->get('tenant_id') : '')
            ?: app(TenantContext::class)->id()
            ?: ''
        );
        if ($storeId !== null && $tenantId !== '') {
            if (! Str::isUuid($storeId) || ! DB::table('stores')->where('id', $storeId)->where('tenant_id', $tenantId)->exists()) {
                $storeId = null;
            }
        }

        if ($request->has('page') || $request->has('per_page')) {
            $perPage = max(1, min(100, (int) $request->query('per_page', 24)));
            $paginated = $query->paginate($perPage);
            $collection = $paginated->getCollection();
            $importMap = $this->tenantImportMap($tenantId, $storeId, $collection->pluck('id')->all());

            return ApiResponse::paginated(
                $collection->map(fn (Product $p) => $this->resource($p, $importMap[(string) $p->id] ?? null))->values(),
                $paginated->total(),
                $paginated->currentPage(),
                $paginated->perPage(),
            );
        }

        $rows = $query->limit(100)->get();
        $importMap = $this->tenantImportMap($tenantId, $storeId, $rows->pluck('id')->all());

        return ApiResponse::ok($rows->map(fn (Product $product) => $this->resource($product, $importMap[(string) $product->id] ?? null)));
    }

    public function store(Request $request): JsonResponse
    {
        $data = $request->validate([
            'name' => ['required', 'string', 'max:180'],
            'gtin' => ['nullable', 'string', 'max:80'],
            'barcodes' => ['nullable', 'array'],
            'barcodes.*.value' => ['nullable', 'string', 'max:80'],
            'category_id' => ['nullable', 'uuid'],
            'category' => ['nullable', 'string', 'max:120'],
            'brand_id' => ['nullable', 'uuid'],
            'brand' => ['nullable', 'string', 'max:120'],
            'tax_class_id' => ['nullable', 'uuid'],
            'hsn' => ['nullable', 'string', 'max:40'],
            'gst_bps' => ['nullable', 'integer', 'min:0'],
            'description' => ['nullable', 'string'],
            'reference_mrp_paise' => ['nullable', 'integer', 'min:0'],
            'image' => ['nullable', 'file', 'image', 'mimes:jpg,jpeg,png,webp', 'max:5120'],
            'image_url' => ['nullable', 'string', 'max:500'],
            'publish' => ['nullable', 'boolean'],
        ]);

        $rawGtin = trim((string) ($data['gtin'] ?? ($data['barcodes'][0]['value'] ?? '')));
        if ($rawGtin === '') {
            $rawGtin = Gtin::generateEan13();
        } elseif (! array_key_exists('gtin', $data) && ! empty($data['barcodes'])) {
            // Frontend manual modal sent barcodes array; if user typed an internal SKU or short code, generate valid EAN-13 if needed
            try {
                Gtin::normalise($rawGtin);
            } catch (InvalidArgumentException) {
                $rawGtin = Gtin::generateEan13();
            }
        }
        $data['gtin'] = $rawGtin;

        if (empty($data['category_id']) && ! empty($data['category'])) {
            $data['category_id'] = $this->products->categoryId((string) $data['category'], true);
        }
        if (empty($data['brand_id']) && ! empty($data['brand'])) {
            $data['brand_id'] = $this->products->brandId((string) $data['brand'], true);
        }
        if (empty($data['tax_class_id']) && (! empty($data['hsn']) || isset($data['gst_bps']))) {
            $data['tax_class_id'] = $this->products->taxClassId($data['hsn'] ?? null, isset($data['gst_bps']) ? (int) $data['gst_bps'] : null);
        }

        if ($request->hasFile('image')) {
            $uploaded = app(ImageUploadService::class)->uploadProductImage(
                $request->file('image'),
                (string) Str::uuid7()
            );
            $data['image_url'] = $uploaded['image_url'];
            $data['thumbnail_url'] = $uploaded['thumbnail_url'];
        }

        try {
            $product = $this->products->create($data, $request->user()?->id);
            if (! empty($data['image_url'])) {
                $product->image_url = $data['image_url'];
                $product->thumbnail_url = $data['thumbnail_url'] ?? null;
                $product->save();
            }
            if (! empty($data['publish'])) {
                if (! $product->category_id) {
                    $product->category_id = Category::query()->value('id');
                }
                if (! $product->tax_class_id) {
                    $product->tax_class_id = TaxClass::query()->value('id');
                }
                $product->save();
                if ($product->category_id && $product->tax_class_id) {
                    $product = $this->products->publish($product, $request->user()?->id);
                }
            }
        } catch (InvalidArgumentException $e) {
            return ApiResponse::error('validation.failed', $e->getMessage(), 422);
        }

        ActivityLogger::record(
            tenantId: $request->hasSession() ? ($request->session()->get('tenant_id') ?: null) : null,
            actorId: $request->user()?->id ? (string) $request->user()->id : null,
            module: 'catalog',
            action: 'catalog.product_created',
            entityType: 'master_product',
            entityId: (string) $product->id,
            entityLabel: (string) $product->name,
            after: [
                'name' => $product->name,
                'status' => $product->status,
                'reference_mrp_paise' => $product->reference_mrp_paise,
                'category_id' => $product->category_id,
                'brand_id' => $product->brand_id,
            ],
            request: $request,
        );

        return ApiResponse::ok($this->resource($product->load(['identifiers', 'category', 'brand', 'taxClass'])), 201);
    }

    public function update(Request $request, string $product): JsonResponse
    {
        $model = Product::query()->find($product);
        if (! $model) {
            return ApiResponse::error('resource.not_found', 'Product not found.', 404);
        }

        $data = $request->validate([
            'name' => ['sometimes', 'string', 'max:180'],
            'gtin' => ['nullable', 'string', 'max:80'],
            'category_id' => ['nullable', 'uuid'],
            'category' => ['nullable', 'string', 'max:120'],
            'brand_id' => ['nullable', 'uuid'],
            'brand' => ['nullable', 'string', 'max:120'],
            'tax_class_id' => ['nullable', 'uuid'],
            'description' => ['nullable', 'string'],
            'reference_mrp_paise' => ['nullable', 'integer', 'min:0'],
            'image_url' => ['nullable', 'string', 'max:500'],
        ]);

        if (empty($data['category_id']) && ! empty($data['category'])) {
            $data['category_id'] = $this->products->categoryId((string) $data['category'], true);
        }
        if (empty($data['brand_id']) && ! empty($data['brand'])) {
            $data['brand_id'] = $this->products->brandId((string) $data['brand'], true);
        }

        $beforeProd = [
            'name' => $model->name,
            'category_id' => $model->category_id,
            'brand_id' => $model->brand_id,
            'tax_class_id' => $model->tax_class_id,
            'description' => $model->description,
            'reference_mrp_paise' => $model->reference_mrp_paise,
            'image_url' => $model->image_url,
        ];

        try {
            $updated = $this->products->update($model, $data);
        } catch (InvalidArgumentException $e) {
            return ApiResponse::error('validation.failed', $e->getMessage(), 422);
        }

        $afterProd = [
            'name' => $updated->name,
            'category_id' => $updated->category_id,
            'brand_id' => $updated->brand_id,
            'tax_class_id' => $updated->tax_class_id,
            'description' => $updated->description,
            'reference_mrp_paise' => $updated->reference_mrp_paise,
            'image_url' => $updated->image_url,
        ];
        $diff = SettingsDiffHelper::diff($beforeProd, $afterProd);
        if ($diff['changes'] !== []) {
            ActivityLogger::record(
                tenantId: $request->hasSession() ? ($request->session()->get('tenant_id') ?: null) : null,
                actorId: $request->user()?->id ? (string) $request->user()->id : null,
                module: 'catalog',
                action: 'catalog.product_updated',
                entityType: 'master_product',
                entityId: (string) $updated->id,
                entityLabel: (string) $updated->name,
                before: $diff['before'],
                after: $diff['after'],
                request: $request,
            );
        }

        return ApiResponse::ok($this->resource($updated));
    }

    public function destroy(Request $request, string $product): JsonResponse
    {
        $model = Product::query()->find($product);
        if (! $model) {
            return ApiResponse::error('resource.not_found', 'Product not found.', 404);
        }
        $name = (string) $model->name;
        $model->delete();

        ActivityLogger::record(
            tenantId: $request->hasSession() ? ($request->session()->get('tenant_id') ?: null) : null,
            actorId: $request->user()?->id ? (string) $request->user()->id : null,
            module: 'catalog',
            action: 'catalog.product_deleted',
            entityType: 'master_product',
            entityId: $product,
            entityLabel: $name,
            before: ['name' => $name],
            severity: 'warning',
            request: $request,
        );

        return ApiResponse::ok(['deleted' => true, 'id' => $product]);
    }

    public function publish(Request $request, string $product): JsonResponse
    {
        $model = Product::query()->findOrFail($product);
        if ($request->boolean('auto_assign_defaults')) {
            $dirty = false;
            if (! $model->category_id) {
                $model->category_id = Category::query()->value('id');
                $dirty = true;
            }
            if (! $model->tax_class_id) {
                $model->tax_class_id = TaxClass::query()->value('id');
                $dirty = true;
            }
            if ($dirty) {
                $model->save();
            }
        }
        try {
            $model = $this->products->publish($model, $request->user()?->id);
        } catch (InvalidArgumentException $e) {
            return ApiResponse::error('validation.failed', $e->getMessage(), 422);
        }

        return ApiResponse::ok($this->resource($model->load(['identifiers', 'category', 'brand', 'taxClass'])));
    }

    public function bulkPublish(Request $request): JsonResponse
    {
        $data = $request->validate([
            'product_ids' => ['nullable', 'array'],
            'product_ids.*' => ['string'],
            'default_category_id' => ['nullable', 'uuid'],
            'default_tax_class_id' => ['nullable', 'uuid'],
        ]);

        $fallbackCategoryId = $data['default_category_id'] ?? Category::query()->value('id');
        $fallbackTaxClassId = $data['default_tax_class_id'] ?? TaxClass::query()->value('id');

        $productIds = ! empty($data['product_ids'])
            ? $data['product_ids']
            : Product::query()->where('status', 'draft')->limit(500)->pluck('id')->all();

        $modelsById = $productIds === []
            ? collect()
            : Product::query()->whereIn('id', $productIds)->get()->keyBy('id');

        $published = 0;
        $errors = [];

        foreach ($productIds as $id) {
            $model = $modelsById->get($id);
            if (! $model) {
                continue;
            }
            if (! $model->category_id && $fallbackCategoryId) {
                $model->category_id = $fallbackCategoryId;
            }
            if (! $model->tax_class_id && $fallbackTaxClassId) {
                $model->tax_class_id = $fallbackTaxClassId;
            }
            $model->save();

            try {
                $this->products->publish($model, $request->user()?->id);
                $published++;
            } catch (InvalidArgumentException $e) {
                $errors[] = ['id' => $id, 'name' => $model->name, 'error' => $e->getMessage()];
            }
        }

        return ApiResponse::ok([
            'published_count' => $published,
            'errors' => $errors,
        ]);
    }

    public function rollback(Request $request, string $product): JsonResponse
    {
        $model = Product::query()->find($product);
        if (! $model) {
            return ApiResponse::error('resource.not_found', 'Product not found.', 404);
        }
        try {
            $model = $this->products->rollback($model);
        } catch (InvalidArgumentException $e) {
            return ApiResponse::error('validation.failed', $e->getMessage(), 422);
        }

        return ApiResponse::ok($this->resource($model));
    }

    public function barcode(string $code): JsonResponse
    {
        $product = $this->products->findPublishedByCode(urldecode($code));
        if (! $product) {
            return ApiResponse::error('resource.not_found', 'No published product uses that barcode.', 404);
        }

        return ApiResponse::ok($this->resource($product->load('identifiers')));
    }

    public function categories(): JsonResponse
    {
        return ApiResponse::ok(Category::query()->orderBy('name')->get(['id', 'name', 'slug', 'path']));
    }

    public function storeCategory(Request $request): JsonResponse
    {
        $data = $request->validate([
            'name' => ['required', 'string', 'max:120'],
            'slug' => ['nullable', 'string', 'max:120'],
        ]);
        $slug = Str::slug($data['slug'] ?? $data['name']);
        $category = Category::query()->firstOrCreate(
            ['slug' => $slug],
            ['name' => trim($data['name']), 'path' => $slug]
        );

        ActivityLogger::record(
            tenantId: $request->hasSession() ? ($request->session()->get('tenant_id') ?: null) : null,
            actorId: $request->user()?->id ? (string) $request->user()->id : null,
            module: 'catalog',
            action: 'catalog.category_created',
            entityType: 'category',
            entityId: (string) $category->id,
            entityLabel: (string) $category->name,
            after: ['name' => $category->name, 'slug' => $category->slug],
            request: $request,
        );

        return ApiResponse::ok($category, 201);
    }

    public function brands(): JsonResponse
    {
        return ApiResponse::ok(Brand::query()->orderBy('name')->get(['id', 'name', 'slug']));
    }

    public function storeBrand(Request $request): JsonResponse
    {
        $data = $request->validate([
            'name' => ['required', 'string', 'max:120'],
            'slug' => ['nullable', 'string', 'max:120'],
        ]);
        $slug = Str::slug($data['slug'] ?? $data['name']);
        $brand = Brand::query()->firstOrCreate(
            ['slug' => $slug],
            ['name' => trim($data['name'])]
        );

        ActivityLogger::record(
            tenantId: $request->hasSession() ? ($request->session()->get('tenant_id') ?: null) : null,
            actorId: $request->user()?->id ? (string) $request->user()->id : null,
            module: 'catalog',
            action: 'catalog.brand_created',
            entityType: 'brand',
            entityId: (string) $brand->id,
            entityLabel: (string) $brand->name,
            after: ['name' => $brand->name, 'slug' => $brand->slug],
            request: $request,
        );

        return ApiResponse::ok($brand, 201);
    }

    public function taxClasses(): JsonResponse
    {
        return ApiResponse::ok(TaxClass::query()->orderBy('name')->get(['id', 'name', 'hsn', 'gst_bps', 'cess_bps']));
    }

    public function sources(): JsonResponse
    {
        return ApiResponse::ok(ExternalSource::query()->orderBy('provider')->get()->map(fn (ExternalSource $source) => $this->presentSource($source)));
    }

    public function updateSource(Request $request, string $provider): JsonResponse
    {
        $source = ExternalSource::query()->where('provider', $provider)->first();
        if (! $source) {
            return ApiResponse::error('resource.not_found', 'External source provider not found.', 404);
        }

        $data = $request->validate([
            'enabled' => ['nullable', 'boolean'],
            'is_enabled' => ['nullable', 'boolean'],
            'licence_note' => ['nullable', 'string'],
            'config' => ['nullable', 'array'],
        ]);

        $enabled = array_key_exists('enabled', $data) && $data['enabled'] !== null
            ? (bool) $data['enabled']
            : (array_key_exists('is_enabled', $data) && $data['is_enabled'] !== null
                ? (bool) $data['is_enabled']
                : (bool) $source->enabled);

        if ($enabled && empty(trim((string) ($data['licence_note'] ?? $source->licence_note ?? '')))) {
            return ApiResponse::error('validation.failed', 'A licence note is required before enabling this catalog source.', 422);
        }

        $beforeSnapshot = [
            'enabled' => (bool) $source->enabled,
            'licence_note' => $source->licence_note,
            'config' => is_array($source->config) ? $source->config : [],
            'has_secret' => ! empty($source->secret),
        ];

        $existingConfig = is_array($source->config) ? $source->config : [];
        $config = isset($data['config'])
            ? array_merge($existingConfig, $data['config'])
            : $existingConfig;

        $secretUpdated = false;
        if (isset($data['config'])) {
            $secretKeys = $this->secretKeysForProvider($provider);
            foreach ($secretKeys as $sk) {
                if (isset($config[$sk]) && trim((string) $config[$sk]) !== '' && ! str_contains((string) $config[$sk], '••') && ! str_contains((string) $config[$sk], '****')) {
                    $secretUpdated = true;
                }
            }
            $secret = $this->sealSecrets($config, $source->secret, $secretKeys);
            foreach ($secretKeys as $sk) {
                unset($config[$sk]);
            }
            if ($secret !== null) {
                $source->secret = $secret;
            }
            if (! empty($config['endpoint'])) {
                try {
                    SourceEndpoint::assertAllowed($provider, (string) $config['endpoint']);
                } catch (InvalidArgumentException $e) {
                    return ApiResponse::error('validation.failed', $e->getMessage(), 422);
                }
            }
        }

        $config = $this->normalizeSyncConfig($config);

        $source->fill([
            'enabled' => $enabled,
            'licence_note' => $data['licence_note'] ?? $source->licence_note,
            'config' => $config,
            'enabled_by' => $request->user()?->id,
        ]);
        $source->save();

        $freshSource = $source->fresh();
        $afterSnapshot = [
            'enabled' => (bool) $freshSource->enabled,
            'licence_note' => $freshSource->licence_note,
            'config' => is_array($freshSource->config) ? $freshSource->config : [],
            'has_secret' => ! empty($freshSource->secret),
        ];
        $diff = SettingsDiffHelper::diff($beforeSnapshot, $afterSnapshot);
        if ($diff['changes'] !== [] || $secretUpdated) {
            ActivityLogger::record(
                tenantId: $request->hasSession() ? ($request->session()->get('tenant_id') ?: null) : null,
                actorId: $request->user()?->id ? (string) $request->user()->id : null,
                module: 'catalog',
                action: 'catalog.source_updated',
                entityType: 'external_source',
                entityId: (string) $freshSource->id,
                entityLabel: (string) $provider,
                before: $diff['before'],
                after: $diff['after'],
                metadata: [
                    'provider' => $provider,
                    'changed_fields' => array_column($diff['changes'], 'field'),
                    'secret_updated' => $secretUpdated,
                ],
                request: $request,
            );
        }

        return ApiResponse::ok($this->presentSource($freshSource));
    }

    public function pullSource(Request $request, string $provider): JsonResponse
    {
        $source = ExternalSource::query()->where('provider', $provider)->first();
        if (! $source) {
            return ApiResponse::error('resource.not_found', 'Catalog provider not found.', 404);
        }
        if (! $source->enabled) {
            return ApiResponse::error('validation.failed', 'Enable the source before pulling.', 422);
        }
        if (! $request->boolean('confirm')) {
            return ApiResponse::error('validation.failed', 'Confirm the pull before it starts.', 422);
        }
        if (! SourceEndpoint::supports($provider)) {
            return ApiResponse::error('catalog.adapter_missing', 'This source does not have an ingest adapter.', 422);
        }
        if (! ProviderSchemaRegistry::supportsBulkPull($provider)) {
            return ApiResponse::error(
                'catalog.lookup_only',
                "{$provider} is a lookup-only provider and does not offer bulk catalogue pulls. Use Test Connection or Barcode Lookup instead.",
                422
            );
        }
        if (in_array($provider, ['gs1', 'paid_barcode'], true) && $source->apiKey() === null) {
            return ApiResponse::error('validation.failed', 'Add an API key before pulling this source.', 422);
        }
        if (RateLimiter::tooManyAttempts('catalog-pull:'.$request->user()?->id, 10)) {
            return ApiResponse::error('rate.limited', 'Too many catalogue pulls. Wait a minute.', 429);
        }
        RateLimiter::hit('catalog-pull:'.$request->user()?->id, 60);

        $startPage = max(1, (int) ($source->last_cursor_page ?: 1));
        IngestCatalogPage::dispatch($provider, $startPage, 'manual');

        return ApiResponse::ok([
            'status' => 'queued',
            'provider' => $provider,
            'imported_count' => (int) $source->fresh()->imported_count,
            'last_error' => $source->fresh()->last_error,
        ], 202);
    }

    public function testSource(string $provider): JsonResponse
    {
        $source = $this->enabledOrSaved($provider);
        if ($source instanceof JsonResponse) {
            return $source;
        }
        $result = app(CatalogIngestor::class)->test($source);
        $source->update(['last_error' => $result['ok'] ? null : $result['message']]);

        return $result['ok']
            ? ApiResponse::ok($result)
            : ApiResponse::error('catalog.unreachable', $result['message'], 422);
    }

    public function lookupSource(Request $request, string $provider): JsonResponse
    {
        $source = $this->enabledOrSaved($provider);
        if ($source instanceof JsonResponse) {
            return $source;
        }
        $code = (string) $request->input('code', '');
        try {
            $hit = app(CatalogIngestor::class)->lookup($source, $code);
        } catch (InvalidArgumentException $e) {
            return ApiResponse::error('validation.failed', $e->getMessage(), 422);
        }
        if ($hit === null) {
            return ApiResponse::error('resource.not_found', 'That barcode was not found at '.$provider.'.', 404);
        }
        app(CatalogIngestor::class)->ingestPayload($source, [$hit]);

        return ApiResponse::ok($hit);
    }

    public function webhook(Request $request, string $provider, string $action): JsonResponse
    {
        $source = ExternalSource::query()->where('provider', $provider)->first();
        if (! $source || ! $source->enabled) {
            return ApiResponse::error('resource.not_found', 'That catalogue source is not enabled.', 404);
        }
        $secret = $source->apiSecret();
        $given = (string) $request->header('X-SelfX-Signature', '');
        $expected = hash_hmac('sha256', $request->getContent(), (string) $secret);
        if ($secret === null || $secret === '' || ! hash_equals($expected, $given)) {
            return ApiResponse::error('auth.invalid_signature', 'The catalogue signature does not match.', 401);
        }
        $ingestor = app(CatalogIngestor::class);
        if ($action === 'recall') {
            $count = $ingestor->recall($source, $request->input('gtins', []));

            return ApiResponse::ok(['recalled' => $count]);
        }
        $count = $ingestor->ingestPayload($source, $request->input('products', []));
        $source->update([
            'imported_count' => (int) $source->imported_count + $count,
            'last_pulled_at' => now(),
            'last_error' => null,
        ]);

        return ApiResponse::ok(['imported' => $count]);
    }

    private function enabledOrSaved(string $provider): ExternalSource|JsonResponse
    {
        $source = ExternalSource::query()->where('provider', $provider)->first();
        if (! $source) {
            return ApiResponse::error('resource.not_found', 'External source provider not found.', 404);
        }
        if (! SourceEndpoint::supports($provider)) {
            return ApiResponse::error('catalog.adapter_missing', 'This source does not have an ingest adapter.', 422);
        }

        return $source;
    }

    /**
     * @return list<string>
     */
    private function secretKeysForProvider(string $provider): array
    {
        $keys = ['api_key', 'api_secret'];
        $schema = ProviderSchemaRegistry::forProvider($provider);
        foreach ((array) ($schema['fields'] ?? []) as $field) {
            if (is_array($field) && ($field['type'] ?? '') === 'secret' && ! empty($field['key'])) {
                $keys[] = (string) $field['key'];
            }
        }

        return array_values(array_unique($keys));
    }

    /**
     * Normalize canonical sync/mapping/rule settings in external source config (`CRIT-25`).
     *
     * @param  array<string, mixed>  $config
     * @return array<string, mixed>
     */
    private function normalizeSyncConfig(array $config): array
    {
        $boolKeys = [
            'realtime_lookup',
            'auto_publish',
            'auto_map_categories',
            'auto_create_brands',
            'infer_hsn_tax',
            'ingest_images',
            'ingest_nutrition',
            'ingest_ingredients',
            'require_image',
        ];
        foreach ($boolKeys as $key) {
            if (array_key_exists($key, $config) && $config[$key] !== null) {
                $config[$key] = filter_var($config[$key], FILTER_VALIDATE_BOOLEAN, FILTER_NULL_ON_FAILURE) ?? (bool) $config[$key];
            }
        }

        if (array_key_exists('quality_threshold', $config) && $config['quality_threshold'] !== null) {
            $config['quality_threshold'] = max(0, min(100, (int) $config['quality_threshold']));
        }
        if (array_key_exists('batch_chunk_size', $config) && $config['batch_chunk_size'] !== null) {
            $config['batch_chunk_size'] = max(1, min(500, (int) $config['batch_chunk_size']));
        }
        if (array_key_exists('cron_sync', $config) && $config['cron_sync'] !== null) {
            $cron = strtolower(trim((string) $config['cron_sync']));
            $config['cron_sync'] = in_array($cron, ['off', 'hourly', 'daily', 'weekly'], true) ? $cron : 'off';
        }
        if (array_key_exists('conflict_policy', $config) && $config['conflict_policy'] !== null) {
            $policy = strtolower(trim((string) $config['conflict_policy']));
            $config['conflict_policy'] = in_array($policy, ['enrich_missing', 'skip_existing', 'overwrite_all'], true)
                ? $policy
                : 'enrich_missing';
        }

        return $config;
    }

    /**
     * @param  array<string, mixed>  $config
     * @param  list<string>  $secretKeys
     */
    private function sealSecrets(array &$config, ?string $existing, array $secretKeys = ['api_key', 'api_secret']): ?string
    {
        $secrets = [];
        if ($existing) {
            $decoded = json_decode(Crypt::decryptString($existing), true);
            if (is_array($decoded)) {
                $secrets = $decoded;
            }
        }
        foreach ($secretKeys as $key) {
            if (! array_key_exists($key, $config)) {
                continue;
            }
            $value = trim((string) $config[$key]);
            // Never overwrite stored secrets with masked placeholder bullets
            if ($value !== '' && ! str_contains($value, '••') && ! str_contains($value, '****')) {
                $secrets[$key] = $value;
            }
            unset($config[$key]);
        }

        return $secrets === [] ? null : Crypt::encryptString(json_encode($secrets));
    }

    /**
     * @return array<string, mixed>
     */
    private function presentSource(ExternalSource $source): array
    {
        $config = $source->config ?? [];
        foreach ($this->secretKeysForProvider($source->provider) as $sk) {
            unset($config[$sk]);
        }

        return [
            'id' => $source->id,
            'provider' => $source->provider,
            'enabled' => (bool) $source->enabled,
            'is_enabled' => (bool) $source->enabled,
            'licence_note' => $source->licence_note,
            'config' => $config,
            'has_api_key' => $source->apiKey() !== null,
            'last_pulled_at' => optional($source->last_pulled_at)?->toIso8601String(),
            'imported_count' => (int) $source->imported_count,
            'last_cursor_page' => (int) ($source->last_cursor_page ?? 1),
            'last_error' => $source->last_error,
            'has_api_secret' => $source->apiSecret() !== null,
            'schema' => ProviderSchemaRegistry::forProvider($source->provider),
            'sync_runs' => Schema::hasTable('catalog_sync_runs')
                ? DB::table('catalog_sync_runs')
                    ->where('provider', $source->provider)
                    ->orderByDesc('started_at')
                    ->limit(5)
                    ->get()
                : [],
        ];
    }

    public function import(Request $request): JsonResponse
    {
        $data = $request->validate([
            'filename' => ['nullable', 'string'],
            'csv' => ['nullable', 'string'],
            'csv_content' => ['nullable', 'string'],
            'rows' => ['nullable', 'array'],
            'mapping' => ['nullable', 'array'],
            'commit' => ['nullable', 'boolean'],
            'auto_generate_gtin' => ['nullable', 'boolean'],
            'auto_publish' => ['nullable', 'boolean'],
            'default_category_id' => ['nullable', 'uuid'],
            'default_tax_class_id' => ['nullable', 'uuid'],
        ]);

        $commit = array_key_exists('commit', $data) && $data['commit'] !== null
            ? (bool) $data['commit']
            : true;

        $options = [
            'mapping' => $data['mapping'] ?? [],
            'auto_generate_gtin' => (bool) ($data['auto_generate_gtin'] ?? false),
            'auto_publish' => (bool) ($data['auto_publish'] ?? false),
            'default_category_id' => $data['default_category_id'] ?? null,
            'default_tax_class_id' => $data['default_tax_class_id'] ?? null,
            'actor_id' => $request->user()?->id,
        ];

        $filename = $data['filename'] ?? 'upload.csv';

        if (! empty($data['rows']) && is_array($data['rows'])) {
            $batch = $this->imports->stageRows($data['rows'], $filename, $commit, $options);
        } else {
            $csvString = (string) ($data['csv'] ?? ($data['csv_content'] ?? ''));
            if (trim($csvString) === '') {
                return ApiResponse::error('validation.failed', 'Provide CSV content or parsed rows to import.', 422);
            }
            $batch = $this->imports->stage($csvString, $filename, $commit, $options);
        }

        $payload = $batch->toArray();
        $payload['imported'] = (int) ($batch->stats['valid'] ?? 0);
        $payload['valid'] = (int) ($batch->stats['valid'] ?? 0);
        $payload['errors_count'] = (int) ($batch->stats['errors'] ?? 0);

        return ApiResponse::ok($payload);
    }

    public function importBatches(): JsonResponse
    {
        $batches = ImportBatch::query()
            ->orderByDesc('created_at')
            ->limit(25)
            ->get();

        return ApiResponse::ok($batches);
    }

    /**
     * @param  list<string>  $productIds
     * @return array<string, array{store_item_id: string, last_synced_at: ?string, auto_update_name: bool, auto_update_price: bool, auto_update_tax: bool, auto_update_description: bool}>
     */
    private function tenantImportMap(string $tenantId, ?string $storeId, array $productIds): array
    {
        if ($tenantId === '' || $productIds === []) {
            return [];
        }

        $itemsQuery = DB::table('store_items')
            ->where('tenant_id', $tenantId)
            ->whereNull('deleted_at')
            ->whereIn('master_product_id', $productIds);
        if ($storeId) {
            $itemsQuery->where('store_id', $storeId);
        }
        $storeItems = $itemsQuery->get(['id', 'master_product_id']);
        if ($storeItems->isEmpty()) {
            return [];
        }

        $subs = Schema::hasTable('catalog_subscriptions')
            ? DB::table('catalog_subscriptions')
                ->where('tenant_id', $tenantId)
                ->whereIn('store_item_id', $storeItems->pluck('id'))
                ->get()
                ->keyBy('store_item_id')
            : collect();

        $map = [];
        foreach ($storeItems as $si) {
            $sub = $subs->get($si->id);
            $map[(string) $si->master_product_id] = [
                'store_item_id' => (string) $si->id,
                'last_synced_at' => $sub?->last_synced_at ? (string) $sub->last_synced_at : ($sub?->subscribed_at ? (string) $sub->subscribed_at : null),
                'auto_update_name' => (bool) ($sub?->auto_update_name ?? true),
                'auto_update_price' => (bool) ($sub?->auto_update_price ?? false),
                'auto_update_tax' => (bool) ($sub?->auto_update_tax ?? true),
                'auto_update_description' => (bool) ($sub?->auto_update_description ?? true),
            ];
        }

        return $map;
    }

    /**
     * @param  array<string, mixed>|null  $importInfo
     * @return array<string, mixed>
     */
    private function resource(Product $product, ?array $importInfo = null): array
    {
        $updateAvailable = false;
        if ($importInfo && ! empty($importInfo['last_synced_at']) && $product->updated_at) {
            $updateAvailable = $product->updated_at->gt(Carbon::parse($importInfo['last_synced_at']));
        }

        return [
            'id' => $product->id,
            'name' => $product->name,
            'status' => $product->status,
            'source' => $product->source ?? 'manual',
            'licence' => $product->licence,
            'quality_score' => $product->quality_score,
            'reference_mrp_paise' => $product->reference_mrp_paise,
            'updated_at' => $product->updated_at?->toIso8601String(),
            'imported_store_item_id' => $importInfo['store_item_id'] ?? null,
            'last_synced_at' => $importInfo['last_synced_at'] ?? null,
            'update_available' => $updateAvailable,
            'subscription' => $importInfo ? [
                'auto_update_name' => $importInfo['auto_update_name'],
                'auto_update_price' => $importInfo['auto_update_price'],
                'auto_update_tax' => $importInfo['auto_update_tax'],
                'auto_update_description' => $importInfo['auto_update_description'],
            ] : null,
            'category_id' => $product->category_id,
            'category' => $product->relationLoaded('category') && $product->category ? [
                'id' => $product->category->id,
                'name' => $product->category->name,
                'slug' => $product->category->slug,
            ] : null,
            'brand_id' => $product->brand_id,
            'brand' => $product->relationLoaded('brand') && $product->brand ? [
                'id' => $product->brand->id,
                'name' => $product->brand->name,
                'slug' => $product->brand->slug,
            ] : null,
            'tax_class_id' => $product->tax_class_id,
            'tax_class' => $product->relationLoaded('taxClass') && $product->taxClass ? [
                'id' => $product->taxClass->id,
                'name' => $product->taxClass->name,
                'hsn' => $product->taxClass->hsn,
                'gst_bps' => $product->taxClass->gst_bps,
            ] : null,
            'description' => $product->description,
            'image_url' => $product->image_url,
            'thumbnail_url' => $product->thumbnail_url,
            'image_source' => $product->image_source,
            'barcodes' => $product->identifiers->map(fn ($id) => [
                'type' => $id->type,
                'value' => $id->value_normalised,
            ])->values(),
        ];
    }

    /**
     * W5.5 / Q0a: Read-only Cloud Global Catalogue GTIN-14 lookup API for Licensed single-tenant instances
     * and federated catalog pull-on-lookup caching (single PostgreSQL DB Option A).
     */
    public function cloudLookup(Request $request, string $gtin): JsonResponse
    {
        try {
            $norm = Gtin::normalise($gtin);
        } catch (InvalidArgumentException $e) {
            return ApiResponse::error('validation.invalid_gtin', $e->getMessage(), 422);
        }

        $identifier = Identifier::query()
            ->where('value_normalised', $norm)
            ->first();

        if (! $identifier) {
            return ApiResponse::error('resource.not_found', "GTIN '{$norm}' was not found in the global catalogue.", 404);
        }

        $product = Product::query()
            ->with(['category', 'brand', 'taxClass', 'identifiers'])
            ->where('status', 'published')
            ->find($identifier->product_id);

        if (! $product) {
            return ApiResponse::error('resource.not_found', "Published product for GTIN '{$norm}' was not found.", 404);
        }

        return ApiResponse::ok([
            'gtin_14' => $norm,
            'product' => $this->resource($product, null),
        ]);
    }
}
