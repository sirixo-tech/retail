<?php

/**
 * Shared Brand Configuration (W7.1 + W7.2).
 *
 * Defaults preserve SelfX Retail SaaS (`retail.sirixo.com`) unchanged.
 * Overridden dynamically at runtime by:
 *   1. Option C: Verified `tenants.custom_domain` + `tenants.brand_config`
 *   2. Option A: `APP_DEPLOYMENT_MODE=licensed` env vars / `platform_config_store('licensed_brand')`
 */
$primaryDomain = trim((string) env('BRAND_PRIMARY_DOMAIN', 'retail.sirixo.com')) ?: 'retail.sirixo.com';

return [
    'app_name' => env('BRAND_APP_NAME', 'SelfX Retail'),
    'short_name' => env('BRAND_SHORT_NAME', 'SelfX'),
    'legal_name' => env('BRAND_LEGAL_NAME', 'SelfX Retail Technologies'),
    'primary_domain' => $primaryDomain,
    'storefront_domain' => env('BRAND_STOREFRONT_DOMAIN', $primaryDomain),
    'cname_target' => env('BRAND_CNAME_TARGET', $primaryDomain),
    'support_email' => env('BRAND_SUPPORT_EMAIL', 'support@sirixo.com'),
    'support_url' => env('BRAND_SUPPORT_URL', 'https://'.$primaryDomain.'/support'),
    'accent_hex' => env('BRAND_ACCENT_HEX', '#7C3AED'),
    'admin_accent_hex' => env('BRAND_ADMIN_ACCENT_HEX', '#F26B21'),
    'font_family' => env('BRAND_FONT_FAMILY', 'Plus Jakarta Sans'),
    'logo_light_url' => env('BRAND_LOGO_LIGHT_URL'),
    'logo_dark_url' => env('BRAND_LOGO_DARK_URL'),
    'favicon_url' => env('BRAND_FAVICON_URL'),
    'invoice_footer' => env('BRAND_INVOICE_FOOTER', 'Thank you for shopping with us.'),
    'powered_by_visible' => (bool) env('BRAND_POWERED_BY_VISIBLE', true),
    'default_city' => env('BRAND_DEFAULT_CITY'),
];
