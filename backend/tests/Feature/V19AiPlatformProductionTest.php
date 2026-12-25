<?php

declare(strict_types=1);

namespace Tests\Feature;

use App\Modules\Ai\Jobs\RunAiBulkMediaJob;
use App\Modules\Ai\Services\AiConfigStore;
use App\Modules\Ai\Services\AiGateway;
use App\Modules\Ai\Services\AiModelCatalogService;
use App\Modules\Ai\Services\AiUsageMeter;
use App\Modules\Catalog\Models\Product;
use App\Modules\Tenancy\Models\Store;
use App\Support\BusinessFeatures;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Client\Request as HttpClientRequest;
use Illuminate\Routing\Middleware\ThrottleRequests;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Queue;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Tests\TestCase;

class V19AiPlatformProductionTest extends TestCase
{
    use RefreshDatabase;

    private string $tenantId;

    private string $storeId;

    private string $storeSlug;

    private const TINY_PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

    private function bootWorkspace(string $slug = 'v19mart', string $planCode = 'business'): array
    {
        $this->seed();
        $this->withoutMiddleware(ThrottleRequests::class);

        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk();

        $tenantRes = $this->postJson('/api/v1/platform/tenants', [
            'owner_name' => 'Aarav Retail',
            'email' => "owner@{$slug}.test",
            'password' => 'first-pass-1',
            'business_name' => 'V19 Production Mart',
            'slug' => $slug,
            'kind' => 'single_store',
            'plan_code' => $planCode,
        ])->assertCreated();

        $this->tenantId = (string) $tenantRes->json('data.id');
        $store = Store::query()->withoutGlobalScopes()->where('tenant_id', $this->tenantId)->firstOrFail();
        $this->storeId = (string) $store->id;
        $this->storeSlug = (string) $store->public_slug;

        $this->postJson('/api/v1/auth/platform/logout')->assertOk();

        $this->postJson('/api/v1/auth/staff/login', [
            'email' => "owner@{$slug}.test",
            'password' => 'first-pass-1',
            'slug' => $slug,
        ])->assertOk();
        $this->changeRequiredPassword();
        $this->enableStorefront();

        return [
            'tenant_id' => $this->tenantId,
            'store_id' => $this->storeId,
            'slug' => $this->storeSlug,
            'email' => "owner@{$slug}.test",
        ];
    }

    public function test_1_live_model_discovery_caching_retired_model_warnings_clear_keys_and_env_fallback(): void
    {
        $this->seed();
        $this->withoutMiddleware(ThrottleRequests::class);

        // Model ID safety validation
        $this->assertTrue(AiModelCatalogService::isValidModelId('gemini-3.8-flash'));
        $this->assertTrue(AiModelCatalogService::isValidModelId('meta-llama/llama-4-scout-17b-16e-instruct'));
        $this->assertFalse(AiModelCatalogService::isValidModelId('../evil'));
        $this->assertFalse(AiModelCatalogService::isValidModelId('gemini 3.8 flash'));
        $this->assertFalse(AiModelCatalogService::isValidModelId('gemini?key=123'));

        // Retired model detection & auto-upgrade
        $this->assertTrue(AiModelCatalogService::isDeprecated('gemini-2.0-flash'));
        $this->assertSame('gemini-3.8-flash', AiModelCatalogService::resolveActiveModel('gemini', 'gemini-2.0-flash'));
        $this->assertSame('gemini-3.1-flash-image', AiModelCatalogService::resolveActiveModel('gemini', 'imagen-3.0-generate-002', 'image'));
        $this->assertSame('claude-sonnet-4-5', AiModelCatalogService::resolveActiveModel('anthropic', 'claude-3-5-sonnet-20241022'));
        $this->assertSame('llama-3.3-70b-versatile', AiModelCatalogService::resolveActiveModel('groq', 'mixtral-8x7b-32768'));
        $this->assertSame('gpt-4o-mini', AiModelCatalogService::resolveActiveModel('openai', 'gpt-3.5-turbo'));
        $this->assertSame('gpt-image-1', AiModelCatalogService::resolveActiveModel('openai', 'dall-e-2', 'image'));
        $this->assertSame('gemini-4.0-flash-preview', AiModelCatalogService::resolveActiveModel('gemini', 'gemini-4.0-flash-preview'));

        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk();

        // Reject invalid model ID in settings update
        $this->putJson('/api/v1/platform/ai/settings', [
            'gemini_model' => '../etc/passwd',
        ])->assertStatus(422);

        // Save retired models -> settings returns deprecated_warnings + model_catalog + writes AuditLog
        $saved = $this->putJson('/api/v1/platform/ai/settings', [
            'active_provider' => 'gemini',
            'gemini_api_key' => 'AIzaLiveDiscoveryKey123456',
            'gemini_model' => 'gemini-2.0-flash',
            'image_model' => 'imagen-3.0-generate-002',
            'fallback_to_local_rag' => false,
            'system_prompt_prefix' => 'Always use concise Indian retail terms.',
        ])->assertOk();

        $saved->assertJsonPath('data.fallback_to_local_rag', false);
        $saved->assertJsonPath('data.system_prompt_prefix', 'Always use concise Indian retail terms.');
        $this->assertNotEmpty($saved->json('data.model_catalog.gemini.models.chat'));
        $warnings = collect($saved->json('data.deprecated_warnings'));
        $this->assertTrue($warnings->contains('field', 'gemini_model'));
        $this->assertTrue($warnings->contains('field', 'image_model'));
        $this->assertDatabaseHas('audit_logs', ['action' => 'platform.ai_settings_updated']);

        // Live /models discovery + 10-minute caching + force_refresh
        $callCount = 0;
        Http::fake([
            'https://generativelanguage.googleapis.com/v1beta/models?*' => function () use (&$callCount) {
                $callCount++;

                return Http::response([
                    'models' => [
                        ['name' => 'models/gemini-3.8-flash', 'displayName' => 'Gemini 3.8 Flash', 'supportedGenerationMethods' => ['generateContent']],
                        ['name' => 'models/gemini-2.5-pro', 'displayName' => 'Gemini 2.5 Pro', 'supportedGenerationMethods' => ['generateContent']],
                        ['name' => 'models/gemini-3.1-flash-image', 'displayName' => 'Gemini 3.1 Flash Image', 'supportedGenerationMethods' => ['generateContent']],
                        ['name' => 'models/imagen-4.0-generate-001', 'displayName' => 'Imagen 4.0', 'supportedGenerationMethods' => ['predict']],
                        ['name' => 'models/text-embedding-004', 'displayName' => 'Embedding', 'supportedGenerationMethods' => ['embedContent']],
                        ['name' => 'models/gemini-2.0-flash', 'displayName' => 'Retired 2.0', 'supportedGenerationMethods' => ['generateContent']],
                    ],
                ], 200);
            },
            'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-image:generateContent' => Http::response([
                'candidates' => [['content' => ['parts' => [['inlineData' => ['mimeType' => 'image/png', 'data' => self::TINY_PNG_B64]]]]]],
            ], 200),
        ]);

        $disc1 = $this->postJson('/api/v1/platform/ai/models', [
            'provider' => 'gemini',
        ])->assertOk();
        $disc1->assertJsonPath('data.source', 'live');
        $chatIds = collect($disc1->json('data.models.chat'))->pluck('id')->all();
        $imgIds = collect($disc1->json('data.models.image'))->pluck('id')->all();
        $this->assertContains('gemini-3.8-flash', $chatIds);
        $this->assertContains('gemini-2.5-pro', $chatIds);
        $this->assertNotContains('gemini-2.0-flash', $chatIds);
        $this->assertNotContains('text-embedding-004', $chatIds);
        $this->assertContains('gemini-3.1-flash-image', $imgIds);
        $this->assertContains('imagen-4.0-generate-001', $imgIds);
        $this->assertSame(1, $callCount);

        // Second call hits 10-min cache (zero extra HTTP call)
        $this->postJson('/api/v1/platform/ai/models', ['provider' => 'gemini'])->assertOk();
        $this->assertSame(1, $callCount);

        // force_refresh bypasses cache
        $this->postJson('/api/v1/platform/ai/models', ['provider' => 'gemini', 'force_refresh' => true])->assertOk();
        $this->assertSame(2, $callCount);

        // Test connection supports capability=image & omits redundant "in Xms" text from message
        $testImg = $this->postJson('/api/v1/platform/ai/test', [
            'provider' => 'gemini',
            'capability' => 'image',
            'model' => 'gemini-3.1-flash-image',
        ])->assertOk();
        $testImg->assertJsonPath('data.capability', 'image');
        $testImg->assertJsonPath('data.model', 'gemini-3.1-flash-image');
        $this->assertStringNotContainsString('ms.', (string) $testImg->json('data.message'));

        // .env fallback preserved on unrelated saves, and clear_keys permanently revokes even when .env key exists!
        config()->set('ai.openai_api_key', 'sk-env-fallback-999999');
        AiConfigStore::forgetCache();
        $this->assertSame('sk-env-fallback-999999', AiConfigStore::get()['openai_api_key']);

        $this->putJson('/api/v1/platform/ai/settings', ['temperature' => 0.45])->assertOk();
        $this->assertSame('sk-env-fallback-999999', AiConfigStore::get()['openai_api_key']);

        $this->putJson('/api/v1/platform/ai/settings', [
            'clear_keys' => ['gemini', 'openai'],
        ])->assertOk();
        $this->assertSame('', AiConfigStore::get()['gemini_api_key']);
        $this->assertSame('', AiConfigStore::get()['openai_api_key']);
    }

    public function test_2a_gemini_thinking_parts_native_image_generate_content_and_imagen_predict(): void
    {
        $this->seed();
        $gateway = app(AiGateway::class);

        AiConfigStore::update([
            'ai_enabled' => true,
            'active_provider' => 'gemini',
            'gemini_api_key' => 'AIzaTestKeyGemini999',
            'gemini_model' => 'gemini-2.0-flash', // auto-upgrades to gemini-3.8-flash
            'image_model' => 'gemini-3.1-flash-image',
        ]);

        Http::fake([
            'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent' => Http::response([
                'candidates' => [[
                    'content' => [
                        'parts' => [
                            ['thought' => true, 'text' => 'Hidden reasoning trace...'],
                            ['text' => 'Part 1: '],
                            ['text' => 'Final retail answer.'],
                        ],
                    ],
                ]],
                'usageMetadata' => ['promptTokenCount' => 40, 'candidatesTokenCount' => 25, 'totalTokenCount' => 65],
            ], 200),
            'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-image:generateContent' => Http::response([
                'candidates' => [[
                    'content' => [
                        'parts' => [
                            ['text' => 'Generated studio visual.'],
                            ['inlineData' => ['mimeType' => 'image/png', 'data' => self::TINY_PNG_B64]],
                        ],
                    ],
                ]],
            ], 200),
            'https://generativelanguage.googleapis.com/v1beta/models/imagen-4.0-generate-001:predict' => Http::response([
                'predictions' => [['bytesBase64Encoded' => self::TINY_PNG_B64, 'mimeType' => 'image/png']],
            ], 200),
        ]);

        $res = $gateway->chat('System', 'Hello');
        $this->assertTrue($res['ok']);
        $this->assertSame('gemini-3.8-flash', $res['model']);
        $this->assertSame('Part 1: Final retail answer.', $res['text']);

        $nativeImg = $gateway->generateImage('White background rice pack');
        $this->assertTrue($nativeImg['ok']);
        $this->assertSame('gemini', $nativeImg['provider']);
        $this->assertSame('gemini-3.1-flash-image', $nativeImg['model']);
        Http::assertSent(fn (HttpClientRequest $r) => str_contains($r->url(), 'gemini-3.1-flash-image:generateContent')
            && ($r->data()['generationConfig']['responseModalities'] ?? []) === ['IMAGE', 'TEXT']);

        AiConfigStore::update(['image_model' => 'imagen-4.0-generate-001']);
        $imagenImg = $gateway->generateImage('White background coffee jar');
        $this->assertTrue($imagenImg['ok']);
        $this->assertSame('imagen-4.0-generate-001', $imagenImg['model']);
    }

    public function test_2b_retry_skips_4xx_image_failover_openai_gpt5_pdf_and_anthropic_vision_history(): void
    {
        $this->seed();
        $gateway = app(AiGateway::class);

        // 1. Image failover: Gemini 404 (NEVER retried -> 1 hit) -> OpenAI gpt-image-1 URL fallback succeeds!
        AiConfigStore::update([
            'ai_enabled' => true,
            'active_provider' => 'gemini',
            'gemini_api_key' => 'AIzaTestKeyGemini999',
            'openai_api_key' => 'sk-test-openai-999',
            'anthropic_api_key' => 'sk-ant-test-999',
            'image_model' => 'gemini-3.1-flash-image',
        ]);

        $geminiHits = 0;
        Http::fake([
            'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-image:generateContent' => function () use (&$geminiHits) {
                $geminiHits++;

                return Http::response(['error' => ['message' => 'Model not found']], 404);
            },
            'https://api.openai.com/v1/images/generations' => Http::response([
                'data' => [['url' => 'https://cdn.openai-test.example/generated.png']],
            ], 200),
            'https://cdn.openai-test.example/generated.png' => Http::response(
                base64_decode(self::TINY_PNG_B64, true),
                200,
                ['Content-Type' => 'image/png']
            ),
            'https://api.openai.com/v1/chat/completions' => Http::sequence()
                ->push(['choices' => [['message' => ['content' => 'GPT-5 ok']]], 'usage' => ['prompt_tokens' => 10, 'completion_tokens' => 5]], 200)
                ->push(['choices' => [['message' => ['content' => '{"items":[{"name":"PDF Tea"}]}']]], 'usage' => ['prompt_tokens' => 50, 'completion_tokens' => 20]], 200),
            'https://api.anthropic.com/v1/messages' => Http::sequence()
                ->push(['content' => [['type' => 'text', 'text' => "```json\n{\"ok\":true}\n```"]], 'usage' => ['input_tokens' => 20, 'output_tokens' => 10]], 200)
                ->push(['content' => [['type' => 'text', 'text' => '{"items":[{"name":"Claude Invoice Item"}]}']], 'usage' => ['input_tokens' => 60, 'output_tokens' => 30]], 200),
        ]);

        $failoverImg = $gateway->generateImage('Failover studio product');
        $this->assertTrue($failoverImg['ok']);
        $this->assertSame('openai', $failoverImg['provider']);
        $this->assertSame('gpt-image-1', $failoverImg['model']);
        $this->assertSame(1, $geminiHits, 'HTTP 404 MUST NOT be retried by smart retry predicate!');

        // 2. OpenAI GPT-5 reasoning model sends max_completion_tokens & omits temperature; PDF vision sends type=file
        AiConfigStore::update([
            'active_provider' => 'openai',
            'clear_keys' => ['gemini', 'anthropic', 'groq'],
            'openai_api_key' => 'sk-test-openai-999',
            'openai_model' => 'gpt-5-mini',
            'vision_model' => 'gpt-4o',
        ]);

        $gpt5Res = $gateway->chat('System', 'Hello GPT-5', [], ['max_tokens' => 400, 'temperature' => 0.7]);
        $this->assertTrue($gpt5Res['ok']);
        Http::assertSent(function (HttpClientRequest $r) {
            $d = $r->data();

            return ($d['model'] ?? '') === 'gpt-5-mini'
                && ($d['max_completion_tokens'] ?? null) === 400
                && ! array_key_exists('max_tokens', $d)
                && ! array_key_exists('temperature', $d);
        });

        $pdfVision = $gateway->visionJson('Extract', base64_encode('%PDF-1.4 fake'), 'application/pdf');
        $this->assertTrue($pdfVision['ok']);
        $this->assertSame('PDF Tea', $pdfVision['data']['items'][0]['name']);
        Http::assertSent(function (HttpClientRequest $r) {
            $content = $r->data()['messages'][0]['content'] ?? [];
            if (! is_array($content)) {
                return false;
            }
            foreach ($content as $part) {
                if (($part['type'] ?? null) === 'file' && str_starts_with((string) ($part['file']['file_data'] ?? ''), 'data:application/pdf;base64,')) {
                    return true;
                }
            }

            return false;
        });

        // 3. Anthropic alternating history normalization + PDF document visionJson
        AiConfigStore::update([
            'active_provider' => 'anthropic',
            'clear_keys' => ['gemini', 'openai', 'groq'],
            'anthropic_api_key' => 'sk-ant-test-999',
            'anthropic_model' => 'claude-3-5-sonnet-20241022', // auto-upgrades to claude-sonnet-4-5!
            'vision_model' => 'gemini-3.8-flash', // cross-provider model safely ignored for Anthropic!
        ]);

        $antChat = $gateway->chat('Sys', 'Final question', [
            ['role' => 'assistant', 'content' => 'Welcome greeting to strip'],
            ['role' => 'user', 'content' => 'First user turn'],
            ['role' => 'user', 'content' => 'Second consecutive user turn'],
        ], ['json_mode' => true, 'temperature' => 1.5]);
        $this->assertTrue($antChat['ok']);
        $this->assertSame('claude-sonnet-4-5', $antChat['model']);
        $this->assertSame('{"ok":true}', $antChat['text']);
        Http::assertSent(function (HttpClientRequest $r) {
            $d = $r->data();
            $msgs = $d['messages'] ?? [];

            return ($d['model'] ?? '') === 'claude-sonnet-4-5'
                && ($d['temperature'] ?? null) == 1.0
                && count($msgs) === 1
                && ($msgs[0]['role'] ?? '') === 'user'
                && str_contains((string) ($msgs[0]['content'] ?? ''), 'First user turn')
                && str_contains((string) ($msgs[0]['content'] ?? ''), 'Final question')
                && ! str_contains((string) ($msgs[0]['content'] ?? ''), 'Welcome greeting');
        });

        $antVision = $gateway->visionJson('Extract', base64_encode('%PDF-1.4 fake'), 'application/pdf');
        $this->assertTrue($antVision['ok']);
        $this->assertSame('anthropic', $antVision['provider']);
        $this->assertSame('claude-sonnet-4-5', $antVision['model']);
        $this->assertSame('Claude Invoice Item', $antVision['data']['items'][0]['name']);
        Http::assertSent(function (HttpClientRequest $r) {
            $blocks = $r->data()['messages'][0]['content'] ?? [];
            if (! is_array($blocks)) {
                return false;
            }

            return ($blocks[0]['type'] ?? null) === 'document'
                && ($blocks[0]['source']['media_type'] ?? null) === 'application/pdf';
        });
    }

    public function test_3_extract_single_reservation_mime_parsing_publish_unique_category_codes_gst_and_bulk_pg16_safety(): void
    {
        $ws = $this->bootWorkspace('v19upload', 'business');

        AiConfigStore::update([
            'ai_enabled' => true,
            'active_provider' => 'gemini',
            'gemini_api_key' => 'AIzaUploadTestKey123',
            'gemini_model' => 'gemini-3.8-flash',
            'vision_model' => 'gemini-3.8-flash',
        ]);

        // Sequence handles call 1 (extractProducts) and call 2 (bulk-run fill_descriptions)
        $before = AiUsageMeter::creditsRemaining($ws['tenant_id']);
        $item1PlaceholderId = null;

        Http::fake([
            'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent' => function (HttpClientRequest $r) use (&$item1PlaceholderId) {
                $body = $r->data();
                $isVisionExtract = isset($body['contents'][0]['parts'][1]['inlineData']);
                if ($isVisionExtract) {
                    return Http::response([
                        'candidates' => [[
                            'content' => ['parts' => [['text' => json_encode([
                                'items' => [
                                    ['name' => 'Masala Chai 250g', 'category' => 'Beverages - Hot', 'selling_price_rupees' => 150, 'mrp_rupees' => 160, 'tax_rate_percent' => 5],
                                    ['name' => 'Iced Lemon Tea', 'category' => 'Beverages - Cold', 'selling_price_rupees' => 90, 'mrp_rupees' => 100, 'tax_rate_percent' => 12],
                                ],
                            ])]]],
                        ]],
                        'usageMetadata' => ['promptTokenCount' => 100, 'candidatesTokenCount' => 60],
                    ], 200);
                }

                return Http::response([
                    'candidates' => [[
                        'content' => ['parts' => [['text' => json_encode([
                            'descriptions' => [$item1PlaceholderId => 'Aromatic Indian spiced black tea blend for daily brewing.'],
                        ])]]],
                    ]],
                    'usageMetadata' => ['promptTokenCount' => 40, 'candidatesTokenCount' => 20],
                ], 200);
            },
        ]);

        $ext = $this->postJson('/api/v1/ai/extract-products', [
            'image_base64' => 'data:image/png;base64,'.self::TINY_PNG_B64,
        ])->assertOk();
        $ext->assertJsonPath('data.count', 2);
        $this->assertSame($before - 2, AiUsageMeter::creditsRemaining($ws['tenant_id']));
        $this->assertSame(1, DB::table('ai_usage_logs')->where('tenant_id', $ws['tenant_id'])->where('feature', 'ai_upload')->where('status', 'ok')->count());

        Http::assertSent(function (HttpClientRequest $r) {
            $parts = $r->data()['contents'][0]['parts'] ?? [];

            return ($parts[1]['inlineData']['mimeType'] ?? null) === 'image/png';
        });

        // publishProducts handles colliding category code prefixes ("BEVERAGE") and persists tax_rate_percent -> gst_bps!
        $pub = $this->postJson('/api/v1/ai/publish-products', [
            'items' => [
                ['name' => 'Masala Chai 250g', 'category' => 'Beverages - Hot', 'selling_price_rupees' => 150, 'mrp_rupees' => 160, 'tax_rate_percent' => 5],
                ['name' => 'Iced Lemon Tea', 'category' => 'Beverages - Cold', 'selling_price_rupees' => 90, 'mrp_rupees' => 100, 'tax_rate_percent' => 12],
            ],
        ])->assertCreated();
        $pub->assertJsonPath('data.published_count', 2);
        $this->assertSame(500, (int) DB::table('store_items')->where('tenant_id', $ws['tenant_id'])->where('name_override', 'Masala Chai 250g')->value('gst_bps'));
        $this->assertSame(1200, (int) DB::table('store_items')->where('tenant_id', $ws['tenant_id'])->where('name_override', 'Iced Lemon Tea')->value('gst_bps'));
        $this->assertSame(2, DB::table('tenant_categories')->where('tenant_id', $ws['tenant_id'])->where('name', 'like', 'Beverages%')->count());

        // bulk-summary supports category_id filter & unlimited boolean
        $hotCatId = (string) DB::table('tenant_categories')->where('tenant_id', $ws['tenant_id'])->where('name', 'Beverages - Hot')->value('id');
        $summary = $this->getJson("/api/v1/ai/bulk-summary?category_id={$hotCatId}")->assertOk();
        $summary->assertJsonPath('data.total_items', 1);
        $this->assertIsBool($summary->json('data.unlimited'));

        // bulk-run fill_descriptions chunks cleanly & persists
        $item1PlaceholderId = (string) DB::table('store_items')->where('tenant_id', $ws['tenant_id'])->where('name_override', 'Masala Chai 250g')->value('id');
        $bulkDesc = $this->postJson('/api/v1/ai/bulk-run', [
            'action' => 'fill_descriptions',
            'category_id' => $hotCatId,
        ])->assertOk();
        $bulkDesc->assertJsonPath('data.updated_count', 1);
    }

    public function test_4a_bulk_generate_dispatches_queued_run_ai_bulk_media_job(): void
    {
        $ws = $this->bootWorkspace('v19queue', 'business');

        AiConfigStore::update([
            'ai_enabled' => true,
            'active_provider' => 'gemini',
            'gemini_api_key' => 'AIzaMediaTestKey123',
            'image_model' => 'gemini-3.1-flash-image',
        ]);

        $prodRes = $this->postJson('/api/v1/catalog/own/products', [
            'name' => 'Cold Pressed Almond Oil',
            'sku' => 'ALM-OIL-1',
            'selling_price_paise' => 35000,
        ])->assertCreated();
        $itemId = (string) $prodRes->json('data.id');

        Queue::fake();
        $queuedRes = $this->postJson('/api/v1/ai/generate-image/bulk', [
            'entity_type' => 'product',
            'entity_ids' => [$itemId],
            'style_preset' => 'clean_catalog',
        ])->assertStatus(202);
        $queuedRes->assertJsonPath('data.status', 'queued');
        Queue::assertPushed(RunAiBulkMediaJob::class);
    }

    public function test_4b_bulk_media_job_execution_media_hardening_storage_precheck_and_chunked_translation_commits(): void
    {
        $ws = $this->bootWorkspace('v19media', 'business');
        Storage::fake('public');

        AiConfigStore::update([
            'ai_enabled' => true,
            'active_provider' => 'gemini',
            'gemini_api_key' => 'AIzaMediaTestKey123',
            'gemini_model' => 'gemini-3.8-flash',
            'image_model' => 'gemini-3.1-flash-image',
        ]);

        // Master product linked item (name_override = null!) verifies COALESCE(name_override, products.name, sku)
        $masterId = (string) Str::uuid7();
        DB::table((new Product)->getTable())->insert([
            'id' => $masterId,
            'kind' => 'standard',
            'name' => 'Master Pure Cow Ghee 500ml',
            'status' => 'published',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        $prodId = (string) Str::uuid7();
        DB::table('store_items')->insert([
            'id' => $prodId,
            'tenant_id' => $ws['tenant_id'],
            'store_id' => $ws['store_id'],
            'master_product_id' => $masterId,
            'sku' => 'AAA-GHEE-500',
            'name_override' => null,
            'cost_paise' => 30000,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // 1. RunAiBulkMediaJob via bulk-run generate_item_images executes end-to-end & updates job progress
        $itemIds = [];
        for ($i = 1; $i <= 16; $i++) {
            $id = (string) Str::uuid7();
            DB::table('store_items')->insert([
                'id' => $id,
                'tenant_id' => $ws['tenant_id'],
                'store_id' => $ws['store_id'],
                'sku' => sprintf('TR-%03d', $i),
                'name_override' => "Retail Pack {$i}",
                'image' => 'https://cdn.example/already-has-image.webp',
                'cost_paise' => 1000,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
            $itemIds[] = $id;
        }

        // Order by sku puts AAA-GHEE-500 first, then TR-001..TR-014 in chunk 1 (15 items), TR-015..TR-016 in chunk 2
        $chunk1Map = [$prodId => ['name' => 'ಶುದ್ಧ ಹಸುವಿನ ತುಪ್ಪ', 'description' => '']];
        for ($i = 0; $i < 14; $i++) {
            $chunk1Map[$itemIds[$i]] = ['name' => 'ಪ್ಯಾಕ್ '.($i + 1), 'description' => ''];
        }

        Http::fake([
            'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-image:generateContent' => Http::response([
                'candidates' => [['content' => ['parts' => [['inlineData' => ['mimeType' => 'image/png', 'data' => self::TINY_PNG_B64]]]]]],
            ], 200),
            'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent' => Http::sequence()
                ->push(['candidates' => [['content' => ['parts' => [['text' => json_encode($chunk1Map, JSON_UNESCAPED_UNICODE)]]]]]], 200)
                ->push(['error' => ['message' => 'Simulated failure on chunk 2']], 400),
        ]);

        $bulkRun = $this->postJson('/api/v1/ai/bulk-run', [
            'action' => 'generate_item_images',
            'limit' => 5,
        ])->assertStatus(202);
        $jobId = (string) $bulkRun->json('data.job_id');
        $this->assertNotEmpty($jobId);

        $poll = $this->getJson("/api/v1/ai/bulk-jobs/{$jobId}")->assertOk();
        $poll->assertJsonPath('data.status', 'completed');
        $poll->assertJsonPath('data.processed_items', 1);
        $poll->assertJsonPath('data.completed_items', 1);
        $this->assertNotEmpty(DB::table('store_items')->where('id', $prodId)->value('image'));
        Http::assertSent(fn (HttpClientRequest $r) => str_contains($r->url(), 'gemini-3.1-flash-image:generateContent')
            && str_contains((string) ($r->data()['contents'][0]['parts'][0]['text'] ?? ''), 'Master Pure Cow Ghee 500ml'));

        // 2. AiMediaController hardening: UUID 404, reject deletes thumbnail, rejected media cannot be applied
        $this->postJson('/api/v1/ai/generate-image/not-a-uuid/apply')->assertStatus(404);
        $this->deleteJson('/api/v1/ai/generate-image/not-a-uuid')->assertStatus(404);
        $this->getJson('/api/v1/ai/bulk-jobs/not-a-uuid')->assertStatus(404);

        $genRes = $this->postJson('/api/v1/ai/generate-image', [
            'entity_type' => 'product',
            'entity_id' => $prodId,
            'name' => 'Master Pure Cow Ghee 500ml',
        ])->assertCreated();
        $mediaId = (string) $genRes->json('data.id');
        $tempPath = (string) DB::table('ai_generated_media')->where('id', $mediaId)->value('temp_path');
        $thumbPath = dirname($tempPath).'/thumb_'.basename($tempPath);
        Storage::disk('public')->assertExists($tempPath);
        Storage::disk('public')->assertExists($thumbPath);

        $this->deleteJson("/api/v1/ai/generate-image/{$mediaId}")->assertOk();
        Storage::disk('public')->assertMissing($tempPath);
        Storage::disk('public')->assertMissing($thumbPath);

        $this->postJson("/api/v1/ai/generate-image/{$mediaId}/apply", ['entity_id' => $prodId])
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'conflict.invalid_status');

        // 3. Storage quota pre-check rejects BEFORE charging 5 AI credits
        $storageFeatureId = (string) DB::table('features')->where('key', 'limit.storage_mb')->value('id');
        DB::table('tenant_feature_overrides')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $ws['tenant_id'],
            'feature_id' => $storageFeatureId,
            'value' => 0,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        $creditsBeforeStorageBlock = AiUsageMeter::creditsRemaining($ws['tenant_id']);
        $this->postJson('/api/v1/ai/generate-product-image', [
            'name' => 'Blocked By Storage',
            'style_id' => 'clean_catalog',
        ])->assertStatus(422)->assertJsonPath('error.code', 'entitlement.limit_exceeded');
        $this->assertSame($creditsBeforeStorageBlock, AiUsageMeter::creditsRemaining($ws['tenant_id']));

        // 4. Chunk-by-chunk translation commits: 17 items -> chunk 1 (15) commits even when chunk 2 fails!
        $this->postJson('/api/v1/ai/translate-all-products', [
            'target_language' => 'Kannada',
            'language_code' => 'kn',
        ])->assertStatus(422);

        $committedMaster = json_decode((string) DB::table('store_items')->where('id', $prodId)->value('translations'), true);
        $this->assertSame('ಶುದ್ಧ ಹಸುವಿನ ತುಪ್ಪ', $committedMaster['kn']['name'] ?? null);
        $committedPack1 = json_decode((string) DB::table('store_items')->where('id', $itemIds[0])->value('translations'), true);
        $this->assertSame('ಪ್ಯಾಕ್ 1', $committedPack1['kn']['name'] ?? null);
    }

    public function test_5_storefront_voice_llm_intent_engine_voice_flag_support_copilots_bearer_quota_reports_and_billing_usage(): void
    {
        $ws = $this->bootWorkspace('v19voice', 'business');

        AiConfigStore::update([
            'ai_enabled' => true,
            'active_provider' => 'gemini',
            'gemini_api_key' => 'AIzaVoiceTestKey123',
            'gemini_model' => 'gemini-3.8-flash',
            'voice_agent_enabled' => true,
            'support_ai_enabled' => true,
        ]);

        $catVisibleId = (string) Str::uuid7();
        $catHiddenId = (string) Str::uuid7();
        DB::table('tenant_categories')->insert([
            ['id' => $catVisibleId, 'tenant_id' => $ws['tenant_id'], 'code' => 'DAIRY', 'name' => 'Dairy', 'online_visible' => true, 'created_at' => now(), 'updated_at' => now()],
            ['id' => $catHiddenId, 'tenant_id' => $ws['tenant_id'], 'code' => 'SECRET', 'name' => 'Internal Stock', 'online_visible' => false, 'created_at' => now(), 'updated_at' => now()],
        ]);

        $milkRes = $this->postJson('/api/v1/catalog/own/products', [
            'name' => 'A2 Organic Cow Milk 1L',
            'sku' => 'MILK-A2-1L',
            'category_id' => $catVisibleId,
            'selling_price_paise' => 9500,
            'online_visible' => true,
            'opening_qty' => 20,
        ])->assertCreated();
        $milkId = (string) $milkRes->json('data.id');

        // 1. Fast-path navigation command (zero LLM call)
        $fast = $this->postJson("/api/v1/public/stores/{$ws['slug']}/voice-agent", [
            'transcript' => 'open cart',
        ])->assertOk();
        $fast->assertJsonPath('data.engine', 'fast_path');
        $fast->assertJsonPath('data.actions.0.type', 'open_cart');

        // 2. Multilingual LLM intent engine -> structured add_to_cart validated against catalog
        Http::fake([
            'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent' => function (HttpClientRequest $r) use ($milkId) {
                $sys = (string) ($r->data()['system_instruction']['parts'][0]['text'] ?? '');
                if (str_contains($sys, 'Voice Shopping Intent Engine')) {
                    return Http::response([
                        'candidates' => [[
                            'content' => ['parts' => [['text' => json_encode([
                                'reply' => '2 A2 Organic Cow Milk 1L आपके कार्ट में जोड़ दिए गए हैं।',
                                'actions' => [
                                    ['type' => 'add_to_cart', 'product_id' => $milkId, 'product_name' => 'A2 Organic Cow Milk 1L', 'qty' => 2],
                                    ['type' => 'filter_category', 'category' => 'Internal Stock'], // hidden category MUST be stripped!
                                ],
                            ], JSON_UNESCAPED_UNICODE)]]],
                        ]],
                        'usageMetadata' => ['promptTokenCount' => 90, 'candidatesTokenCount' => 45],
                    ], 200);
                }

                return Http::response([
                    'candidates' => [[
                        'content' => ['parts' => [['text' => 'Platform draft reply']]],
                    ]],
                ], 200);
            },
        ]);

        $voice = $this->postJson("/api/v1/public/stores/{$ws['slug']}/voice-agent", [
            'transcript' => 'do packet organic doodh cart me daal do',
        ])->assertOk();
        $voice->assertJsonPath('data.engine', 'llm');
        $voice->assertJsonPath('data.actions.0.type', 'add_to_cart');
        $voice->assertJsonPath('data.actions.0.product_id', $milkId);
        $voice->assertJsonPath('data.actions.0.qty', 2);
        $this->assertCount(1, $voice->json('data.actions'), 'Hidden category filter_category action must be stripped.');

        // 3. BusinessFeatures online_store.voice_assistant OFF blocks voice-agent with 403
        DB::table('tenant_business_feature_overrides')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $ws['tenant_id'],
            'feature_key' => 'online_store.voice_assistant',
            'enabled' => false,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        BusinessFeatures::forgetCache($ws['tenant_id']);
        $this->postJson("/api/v1/public/stores/{$ws['slug']}/voice-agent", [
            'transcript' => 'open cart',
        ])->assertStatus(403)->assertJsonPath('error.code', 'ai.voice_disabled');

        // 4. SemanticReportEngine yesterday regex priority (must NOT hijack top selling products / payment modes yesterday!)
        $topYesterday = $this->postJson('/api/v1/reports/ai/run', [
            'question' => 'Top selling products yesterday',
        ])->assertOk();
        $topYesterday->assertJsonPath('data.query_definition.intent', 'top_products');
        $topYesterday->assertJsonPath('data.query_definition.preset', 'yesterday');

        $payYesterday = $this->postJson('/api/v1/reports/ai/run', [
            'question' => 'Payment modes yesterday',
        ])->assertOk();
        $payYesterday->assertJsonPath('data.query_definition.intent', 'payment_breakdown');
        $payYesterday->assertJsonPath('data.query_definition.preset', 'yesterday');

        // AiReportV2Controller rejects non-UUID saved ID & unknown store_id with 404
        $this->deleteJson('/api/v1/reports/ai/saved/not-a-uuid')->assertStatus(404);
        $this->postJson('/api/v1/reports/ai/saved', [
            'title' => 'Bad Store',
            'question' => 'Today sales',
            'store_id' => (string) Str::uuid7(),
        ])->assertStatus(404);

        // 5. BillingController::usage() includes AI Credits / Month meter & GET /api/v1/ai/usage works
        $billingUsage = $this->getJson('/api/v1/billing/usage')->assertOk()->json('data');
        $aiMeter = collect($billingUsage)->firstWhere('key', 'limit.ai_credits_per_month');
        $this->assertNotNull($aiMeter);
        $this->assertSame(2500, (int) $aiMeter['limit']);
        $this->assertGreaterThanOrEqual(1, (int) $aiMeter['used']);

        $tenantAiUsage = $this->getJson('/api/v1/ai/usage')->assertOk();
        $tenantAiUsage->assertJsonPath('data.allowance', 2500);
        $this->assertGreaterThanOrEqual(1, (int) $tenantAiUsage->json('data.credits_used_this_month'));

        // 6. tenantSupportAssist via Bearer token enforces tenant quota (not bypassing when session is absent!)
        $tokenRes = $this->postJson('/api/v1/auth/tokens', ['device_name' => 'Mobile App'])->assertCreated();
        $bearer = (string) $tokenRes->json('data.token');
        $this->postJson('/api/v1/auth/staff/logout')->assertOk();

        // Anonymous public/ai/status strips internal provider & credits_per_store
        $pubStatus = $this->getJson('/api/v1/public/ai/status')->assertOk();
        $this->assertArrayNotHasKey('provider', $pubStatus->json('data'));
        $this->assertArrayNotHasKey('credits_per_store', $pubStatus->json('data'));

        // Expire tenant subscription -> monthlyCreditAllowance MUST fail closed to 0 (no 200 free credits!)
        DB::table('subscriptions')->where('tenant_id', $ws['tenant_id'])->update([
            'status' => 'expired',
            'updated_at' => now(),
        ]);
        $this->assertSame(0, AiUsageMeter::creditsRemaining($ws['tenant_id']));

        // Bearer token call to /api/v1/support/ai-assist MUST be blocked with 402 ai.credits_exhausted!
        $this->withHeader('Authorization', 'Bearer '.$bearer)
            ->postJson('/api/v1/support/ai-assist', ['mode' => 'triage', 'prompt' => 'Printer jam'])
            ->assertStatus(402)
            ->assertJsonPath('error.code', 'ai.credits_exhausted');
        $this->flushHeaders();

        // 7. platformSupportAssist with missing `mode` MUST NOT HTTP 500 + kill switch writes AuditLog
        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk();

        $this->postJson('/api/v1/platform/support/ai-assist', [])
            ->assertOk()
            ->assertJsonPath('data.mode', 'draft_reply');

        $this->putJson('/api/v1/platform/ai', ['enabled' => false])->assertOk();
        $this->assertDatabaseHas('audit_logs', ['action' => 'platform.ai_kill_switch_updated']);
    }

    public function test_6_platform_token_budget_vision_invalid_json_failover_multivendor_discovery_and_tryon_bounds(): void
    {
        $ws = $this->bootWorkspace('v19budget', 'business');

        // 1. Live /models discovery for OpenAI, Anthropic, and Groq
        Http::fake([
            'https://api.openai.com/v1/models' => Http::response([
                'data' => [
                    ['id' => 'gpt-4o-mini'],
                    ['id' => 'gpt-4.1'],
                    ['id' => 'o4-mini'],
                    ['id' => 'gpt-image-1'],
                    ['id' => 'gpt-4o-realtime-preview'],
                    ['id' => 'gpt-3.5-turbo'], // retired
                ],
            ], 200),
            'https://api.anthropic.com/v1/models*' => Http::response([
                'data' => [
                    ['id' => 'claude-sonnet-4-5', 'display_name' => 'Claude Sonnet 4.5'],
                    ['id' => 'claude-haiku-4-5', 'display_name' => 'Claude Haiku 4.5'],
                    ['id' => 'claude-3-5-sonnet-20241022', 'display_name' => 'Retired 3.5'],
                ],
            ], 200),
            'https://api.groq.com/openai/v1/models' => Http::response([
                'data' => [
                    ['id' => 'llama-3.3-70b-versatile', 'active' => true],
                    ['id' => 'meta-llama/llama-4-scout-17b-16e-instruct', 'active' => true],
                    ['id' => 'whisper-large-v3', 'active' => true],
                    ['id' => 'mixtral-8x7b-32768', 'active' => true], // retired
                    ['id' => 'inactive-llama', 'active' => false],
                ],
            ], 200),
            'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent' => Http::response([
                'candidates' => [['content' => ['parts' => [['text' => 'not valid json at all']]]]],
                'usageMetadata' => ['promptTokenCount' => 10, 'candidatesTokenCount' => 5],
            ], 200),
            'https://api.openai.com/v1/chat/completions' => Http::response([
                'choices' => [['message' => ['content' => '{"items":[{"name":"Fallback Vision Rice"}]}']]],
                'usage' => ['prompt_tokens' => 45, 'completion_tokens' => 20],
            ], 200),
        ]);

        $oa = AiModelCatalogService::discoverModels('openai', 'sk-test-oa', true);
        $this->assertSame('live', $oa['source']);
        $oaChatIds = collect($oa['models']['chat'])->pluck('id')->all();
        $this->assertContains('gpt-4o-mini', $oaChatIds);
        $this->assertContains('o4-mini', $oaChatIds);
        $this->assertNotContains('gpt-4o-realtime-preview', $oaChatIds);
        $this->assertNotContains('gpt-3.5-turbo', $oaChatIds);
        $this->assertContains('gpt-image-1', collect($oa['models']['image'])->pluck('id')->all());

        $ant = AiModelCatalogService::discoverModels('anthropic', 'sk-ant-test', true);
        $this->assertSame('live', $ant['source']);
        $antChatIds = collect($ant['models']['chat'])->pluck('id')->all();
        $this->assertContains('claude-sonnet-4-5', $antChatIds);
        $this->assertNotContains('claude-3-5-sonnet-20241022', $antChatIds);

        $groq = AiModelCatalogService::discoverModels('groq', 'gsk-test', true);
        $this->assertSame('live', $groq['source']);
        $groqChatIds = collect($groq['models']['chat'])->pluck('id')->all();
        $groqVisionIds = collect($groq['models']['vision'])->pluck('id')->all();
        $this->assertContains('llama-3.3-70b-versatile', $groqChatIds);
        $this->assertContains('meta-llama/llama-4-scout-17b-16e-instruct', $groqVisionIds);
        $this->assertNotContains('whisper-large-v3', $groqChatIds);
        $this->assertNotContains('mixtral-8x7b-32768', $groqChatIds);
        $this->assertNotContains('inactive-llama', $groqChatIds);

        // 2. visionJson invalid JSON on Gemini MUST NOT charge credits and MUST fail over cleanly to OpenAI
        AiConfigStore::update([
            'ai_enabled' => true,
            'active_provider' => 'gemini',
            'gemini_api_key' => 'AIzaVisionPrimary',
            'openai_api_key' => 'sk-vision-secondary',
            'vision_model' => 'gemini-3.8-flash',
        ]);

        $creditsBefore = AiUsageMeter::creditsRemaining($ws['tenant_id']);
        $vis = app(AiGateway::class)->visionJson('Extract', self::TINY_PNG_B64, 'image/png', '', [
            'tenant_id' => $ws['tenant_id'],
            'feature' => 'ai_upload',
            'credits' => 2,
        ]);
        $this->assertTrue($vis['ok']);
        $this->assertSame('openai', $vis['provider']);
        $this->assertSame('Fallback Vision Rice', $vis['data']['items'][0]['name']);
        // Charged exactly 2 credits (NOT 4) and logged real input/output tokens on OpenAI row
        $this->assertSame($creditsBefore - 2, AiUsageMeter::creditsRemaining($ws['tenant_id']));
        $this->assertDatabaseHas('ai_usage_logs', [
            'tenant_id' => $ws['tenant_id'],
            'provider' => 'gemini',
            'status' => 'error',
            'error_code' => 'invalid_json_response',
            'credits_charged' => 0,
        ]);
        $this->assertDatabaseHas('ai_usage_logs', [
            'tenant_id' => $ws['tenant_id'],
            'provider' => 'openai',
            'status' => 'ok',
            'input_tokens' => 45,
            'output_tokens' => 20,
            'credits_charged' => 2,
        ]);

        // 3. Platform-wide monthly_token_budget blocks Tenant B when Tenant A exhausted platform budget
        AiConfigStore::update(['monthly_token_budget' => 10000]);
        $otherTenantId = (string) Str::uuid7();
        DB::table('tenants')->insert([
            'id' => $otherTenantId,
            'name' => 'Other Heavy Tenant',
            'slug' => 'heavy-tenant',
            'email' => 'heavy@test.local',
            'kind' => 'single_store',
            'status' => 'active',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        AiUsageMeter::record([
            'tenant_id' => $otherTenantId,
            'feature' => 'tenant_chat',
            'provider' => 'openai',
            'input_tokens' => 6000,
            'output_tokens' => 5000,
            'credits_charged' => 1,
            'status' => 'ok',
        ]);

        $budgetCheck = AiUsageMeter::checkTenantQuota($ws['tenant_id'], 'tenant_chat', 1);
        $this->assertFalse($budgetCheck['allowed']);
        $this->assertSame('ai.token_budget_exceeded', $budgetCheck['code']);

        // 4. TryOnPublicController enforces max size bound on user_image
        $this->postJson("/api/v1/public/stores/{$ws['slug']}/tryon/generate", [
            'user_image' => str_repeat('A', 7000001),
        ])->assertStatus(422);
    }
}
