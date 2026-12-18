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
        $teamId = trim((string) env('IOS_TEAM_ID', 'SELFXTEAM1')) ?: 'SELFXTEAM1';
        $customerBundle = trim((string) env('IOS_CUSTOMER_BUNDLE_ID', 'com.selfx.customer')) ?: 'com.selfx.customer';
        $driverBundle = trim((string) env('IOS_DRIVER_BUNDLE_ID', 'com.selfx.driver')) ?: 'com.selfx.driver';
        $posBundle = trim((string) env('IOS_POS_BUNDLE_ID', 'com.selfx.pos')) ?: 'com.selfx.pos';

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
            trim((string) env('ANDROID_CUSTOMER_PACKAGE', 'com.selfx.customer')),
            trim((string) env('ANDROID_DRIVER_PACKAGE', 'com.selfx.driver')),
            trim((string) env('ANDROID_POS_PACKAGE', 'com.selfx.pos')),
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
