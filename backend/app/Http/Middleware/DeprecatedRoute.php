<?php

namespace App\Http\Middleware;

use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/**
 * Emits standard RFC 8594 Deprecation + Sunset headers on legacy aliased routes
 * while preserving 100% backward compatibility for installed Flutter/web clients (W3.2).
 */
class DeprecatedRoute
{
    public function handle(Request $request, Closure $next, string $replacement = '', string $sunset = '2027-06-30'): Response
    {
        $response = $next($request);
        $response->headers->set('Deprecation', 'true');
        $response->headers->set('Sunset', $sunset);
        if ($replacement !== '') {
            $response->headers->set('Link', "<{$replacement}>; rel=\"successor-version\"");
        }

        return $response;
    }
}
