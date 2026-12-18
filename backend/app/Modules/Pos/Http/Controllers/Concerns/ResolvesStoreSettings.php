<?php

namespace App\Modules\Pos\Http\Controllers\Concerns;

use App\Modules\Tenancy\Models\Store;
use Illuminate\Support\Str;

trait ResolvesStoreSettings
{
    /**
     * @return array<string, mixed>
     */
    public static function defaultFashionStoreSettings(Store $store): array
    {
        return [
            'enabled' => true,
            'show_hero_banner' => true,
            'brand_name' => $store->name.' Atelier',
            'greeting' => 'Good Morning',
            'headline' => 'Your Style, Yours',
            'hero_badge' => 'NEW ARRIVAL',
            'hero_title_line1' => 'Graphite',
            'hero_title_line2' => 'Trench Coat',
            'hero_price_text' => '₹4,990',
            'hero_image_url' => 'https://images.unsplash.com/photo-1515886657613-9f3515b0c78f?w=700&auto=format&fit=crop&q=85',
            'accent_color' => '#ea580c',
            'hero_bg_color' => '#f5b792',
            'surface_bg_color' => '#faf7f5',
            'allow_camera_capture' => true,
            'allow_photo_upload' => true,
            'allow_avatar_presets' => true,
            'tryon_integration_mode' => 'catalog_bridge',
            'default_audience' => 'Women',
        ];
    }

    protected function popularItemsSettingsFor(Store $store): array
    {
        $popular = is_array($store->settings['online_store']['popularItems'] ?? null)
            ? $store->settings['online_store']['popularItems']
            : [];

        $title = trim((string) ($popular['title'] ?? ''));
        $subtitle = trim((string) ($popular['subtitle'] ?? ''));

        return [
            'show_in_storefront' => ($popular['showInStorefront'] ?? $popular['show_in_storefront'] ?? true) !== false,
            'show_in_pos' => ($popular['showInPos'] ?? $popular['show_in_pos'] ?? true) !== false,
            'show_in_kiosk' => ($popular['showInKiosk'] ?? $popular['show_in_kiosk'] ?? true) !== false,
            'title' => $title !== '' ? $title : 'Popular right now',
            'subtitle' => $subtitle !== '' ? $subtitle : 'Most ordered here this month',
        ];
    }

    /**
     * Normalize online_store.helpFaqs entries consistently.
     *
     * @return list<array{id: string, category: string, question: string, answer: string, enabled: bool, sort_order: int}>
     */
    protected function normalizeHelpFaqs(mixed $raw): array
    {
        if (! is_array($raw)) {
            return [];
        }
        $out = [];
        foreach (array_values($raw) as $idx => $faq) {
            if (! is_array($faq)) {
                continue;
            }
            $question = trim((string) ($faq['question'] ?? ''));
            $answer = trim((string) ($faq['answer'] ?? ''));
            if ($question === '' && $answer === '') {
                continue;
            }
            $out[] = [
                'id' => trim((string) ($faq['id'] ?? '')) ?: ('faq-'.Str::lower(Str::random(8))),
                'category' => trim((string) ($faq['category'] ?? 'General')) ?: 'General',
                'question' => $question,
                'answer' => $answer,
                'enabled' => array_key_exists('enabled', $faq) ? (bool) $faq['enabled'] : true,
                'sort_order' => isset($faq['sort_order']) && is_numeric($faq['sort_order']) ? (int) $faq['sort_order'] : ($idx + 1),
            ];
        }
        usort($out, static fn (array $a, array $b): int => $a['sort_order'] <=> $b['sort_order']);

        return array_values($out);
    }
}
