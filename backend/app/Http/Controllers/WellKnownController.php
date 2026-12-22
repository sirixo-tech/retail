<?php

namespace App\Http\Controllers;

use Illuminate\Http\JsonResponse;

class WellKnownController extends Controller
{
    /**
     * GET /.well-known/apple-app-site-association
     * Serves Apple Universal Links association manifest for SelfX Customer, Driver, and POS iOS apps.
     */
    public function appleAppSiteAssociation(): JsonResponse
    {
        // F-48: Align Universal Links defaults with actual signed iOS bundle IDs & Apple Team ID
        $teamId = trim((string) env('IOS_TEAM_ID', '6CDZAGS37C')) ?: '6CDZAGS37C';
        $customerBundle = trim((string) env('IOS_CUSTOMER_BUNDLE_ID', 'com.selfx.shop.user_app')) ?: 'com.selfx.shop.user_app';
        $driverBundle = trim((string) env('IOS_DRIVER_BUNDLE_ID', 'com.selfx.retail.driver_app')) ?: 'com.selfx.retail.driver_app';
        $posBundle = trim((string) env('IOS_POS_BUNDLE_ID', 'com.selfx.pos.pos_app')) ?: 'com.selfx.pos.pos_app';

        $paths = ['/track*', '/store/*', '/org/*', '/pay/*', '/driver-app*'];
        $appIds = array_values(array_unique([
            "{$teamId}.{$customerBundle}",
            "{$teamId}.{$driverBundle}",
            "{$teamId}.{$posBundle}",
        ]));

        $details = array_map(
            static fn (string $appId): array => [
                'appID' => $appId,
                'appIDs' => [$appId],
                'paths' => $paths,
                'components' => array_map(
                    static fn (string $path): array => ['/' => $path],
                    $paths,
                ),
            ],
            $appIds,
        );

        return response()->json([
            'applinks' => [
                'apps' => [],
                'details' => $details,
            ],
        ], 200, [
            'Content-Type' => 'application/json',
            'Cache-Control' => 'public, max-age=3600',
        ]);
    }

    /**
     * GET /.well-known/assetlinks.json
     * Serves Android Digital Asset Links manifest for SelfX Customer, Driver, POS, and Kiosk Android apps.
     */
    public function androidAssetLinks(): JsonResponse
    {
        $rawCerts = trim((string) env('ANDROID_CERT_SHA256', ''));
        $fingerprints = $rawCerts !== ''
            ? array_values(array_filter(array_map('trim', explode(',', $rawCerts))))
            : [];

        $packages = array_values(array_unique(array_filter([
            trim((string) env('ANDROID_CUSTOMER_PACKAGE', 'com.selfx.shop.user_app')),
            trim((string) env('ANDROID_DRIVER_PACKAGE', 'com.selfx.retail.driver_app')),
            trim((string) env('ANDROID_POS_PACKAGE', 'com.selfx.pos.pos_app')),
            trim((string) env('ANDROID_KIOSK_PACKAGE', 'com.selfx.kiosk')),
        ])));

        $statements = array_map(
            static fn (string $packageName): array => [
                'relation' => ['delegate_permission/common.handle_all_urls'],
                'target' => [
                    'namespace' => 'android_app',
                    'package_name' => $packageName,
                    'sha256_cert_fingerprints' => $fingerprints,
                ],
            ],
            $packages,
        );

        return response()->json($statements, 200, [
            'Content-Type' => 'application/json',
            'Cache-Control' => 'public, max-age=3600',
        ]);
    }
}
