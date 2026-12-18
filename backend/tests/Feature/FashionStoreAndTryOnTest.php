<?php

namespace Tests\Feature;

use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

class FashionStoreAndTryOnTest extends TestCase
{
    use RefreshDatabase;

    public function test_fashion_mode_filtering_standalone_fashion_storefront_settings_and_tryon_modes(): void
    {
        $this->seed();

        $reg = $this->postJson('/api/v1/auth/register-tenant', [
            'business_name' => 'Atelier Vogue Mart',
            'owner_name' => 'Aisha Kapoor',
            'email' => 'aisha@ateliervogue.in',
            'phone' => '9876540001',
            'password' => 'first-pass-1',
        ])->assertCreated();

        $storeId = (string) $reg->json('data.store_id');
        $branchId = (string) $reg->json('data.branch_id');

        $login = $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'aisha@ateliervogue.in',
            'password' => 'first-pass-1',
            'store_id' => $storeId,
            'branch_id' => $branchId,
        ])->assertOk();

        $storeSlug = (string) $login->json('data.current_store.slug');
        $this->assertNotEmpty($storeSlug);

        $this->changeRequiredPassword();

        // 1. Create a standard non-fashion grocery product (fashion_enabled = false)
        $groceryRes = $this->postJson('/api/v1/catalog/own/products', [
            'store_id' => $branchId,
            'name' => 'Organic Basmati Rice 5kg',
            'sku' => 'GRC-001',
            'selling_price_paise' => 65000,
            'cost_paise' => 50000,
            'opening_qty' => 25,
            'online_visible' => true,
            'fashion_enabled' => false,
        ])->assertCreated();
        $groceryId = (string) $groceryRes->json('data.id');

        // 2. Create an apparel product with Enable Fashion Mode ON
        $trenchRes = $this->postJson('/api/v1/catalog/own/products', [
            'store_id' => $branchId,
            'name' => 'Graphite Trench Coat',
            'sku' => 'FSH-001',
            'selling_price_paise' => 499000,
            'cost_paise' => 280000,
            'opening_qty' => 10,
            'online_visible' => true,
            'fashion_enabled' => true,
            'details' => [
                'gender' => 'Women',
                'fashion_category' => 'Outerwear',
                'tryon_category' => 'outerwear',
                'sizes' => ['S', 'M', 'L'],
                'colors' => ['Graphite', 'Camel'],
                'fabric' => '100% Cotton Gabardine',
                'fit_type' => 'Tailored Relaxed',
                'tryon_cutout_url' => 'https://example.com/trench-cutout.png',
            ],
        ])->assertCreated();
        $trenchId = (string) $trenchRes->json('data.id');
        $this->assertNotEmpty(DB::table('store_items')->where('id', $trenchId)->value('category_id'));

        // 3. Configure Fashion Storefront settings via receipt settings endpoint (including show_hero_banner toggle)
        $this->putJson("/api/v1/stores/{$branchId}/receipt", [
            'fashion_store_settings' => [
                'show_hero_banner' => false,
                'greeting' => 'Good Morning',
                'headline' => 'Your Style, Yours',
                'hero_badge' => 'NEW ARRIVAL',
                'hero_title_line1' => 'Graphite',
                'hero_title_line2' => 'Trench Coat',
                'hero_price_text' => '$520',
                'tryon_integration_mode' => 'direct_api',
                'allow_camera_capture' => true,
            ],
        ])->assertOk()
            ->assertJsonPath('data.fashion_store_settings.show_hero_banner', false)
            ->assertJsonPath('data.fashion_store_settings.headline', 'Your Style, Yours')
            ->assertJsonPath('data.fashion_store_settings.tryon_integration_mode', 'direct_api');

        // Configure Try-On integration in Mode 2 (Direct Standalone Try-On API)
        $this->putJson('/api/v1/integrations/tryon', [
            'fields' => [
                'tryon_integration_mode' => 'direct_api',
                'direct_tryon_api_url' => '',
                'allow_personal_photos' => 'true',
                'auto_drape_fitting' => 'true',
            ],
            'secrets' => [],
        ])->assertOk();

        // Log out staff so public endpoints execute as public storefront customers
        $this->postJson('/api/v1/auth/staff/logout')->assertOk();

        // 4. Existing Storefront `/api/v1/public/stores/{slug}/items` MUST still return ALL online_visible products (both grocery & fashion)
        $existingStoreItems = $this->getJson("/api/v1/public/stores/{$storeSlug}/items")
            ->assertOk();
        $existingIds = collect($existingStoreItems->json('data'))->pluck('id')->all();
        $this->assertContains($groceryId, $existingIds);
        $this->assertContains($trenchId, $existingIds);

        // 5. Standalone Fashion Storefront `/api/v1/public/fashion-store/bootstrap` MUST ONLY return Enable Fashion Mode items
        $fashionBootstrap = $this->getJson("/api/v1/public/fashion-store/bootstrap?branch_id={$branchId}&store={$storeSlug}")
            ->assertOk();
        $fashionBootstrap->assertJsonPath('data.fashion_store_settings.show_hero_banner', false)
            ->assertJsonPath('data.fashion_store_settings.headline', 'Your Style, Yours')
            ->assertJsonPath('data.fashion_store_settings.hero_title_line1', 'Graphite')
            ->assertJsonPath('data.fashion_store_settings.hero_title_line2', 'Trench Coat')
            ->assertJsonPath('data.tryon_config.integration_mode', 'direct_api');

        $fashionProducts = collect($fashionBootstrap->json('data.products'));
        $this->assertCount(1, $fashionProducts);
        $this->assertSame($trenchId, $fashionProducts->first()['id']);
        $this->assertTrue((bool) $fashionProducts->first()['fashion_enabled']);
        $this->assertSame('Women', $fashionProducts->first()['gender']);
        $this->assertSame('Outerwear', $fashionProducts->first()['fashion_category']);
        $this->assertSame(['S', 'M', 'L'], $fashionProducts->first()['sizes']);

        // 6. Generate Virtual Body Try-On for clicked/uploaded photo via public endpoint
        $tryonRes = $this->postJson("/api/v1/public/stores/{$storeSlug}/tryon/generate", [
            'branch_id' => $branchId,
            'garment_id' => $trenchId,
            'garment_name' => 'Graphite Trench Coat',
            'garment_cutout_url' => 'https://example.com/trench-cutout.png',
            'garment_category' => 'outerwear',
            'user_image_url' => 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/',
            'selected_size' => 'M',
        ])->assertStatus(422);

        $tryonRes->assertJsonPath('error.code', 'tryon.unavailable');
        $this->assertNull($tryonRes->json('data.output_image_url'));
        $this->assertNotSame('success', DB::table('integration_logs')->where('provider', 'tryon')->value('status'));
    }
}
