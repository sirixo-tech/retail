<?php

namespace App\Modules\Platform\Http\Controllers;

use App\Modules\Platform\Support\DeveloperGuidesRegistry;
use App\Support\ApiResponse;
use App\Support\OpenApiGenerator;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

/**
 * Serves the live OpenAPI 3.1.0 specification and Super Admin Developer Hub guides
 * directly from Laravel's registered `/api/v1/*` routes, middleware permissions, and
 * extracted validation schemas (W3.2).
 * Restricted to authenticated Super Admin staff (`platform.perm:settings.view,settings.manage`).
 */
class OpenApiSpecController
{
    public function __construct(
        private readonly OpenApiGenerator $generator,
        private readonly DeveloperGuidesRegistry $registry,
    ) {}

    public function spec(): JsonResponse
    {
        return response()
            ->json($this->generator->generate())
            ->header('Cache-Control', 'private, max-age=60');
    }

    public function guides(Request $request): JsonResponse
    {
        return ApiResponse::ok($this->registry->build($request->getSchemeAndHttpHost()))
            ->header('Cache-Control', 'private, max-age=60');
    }
}
