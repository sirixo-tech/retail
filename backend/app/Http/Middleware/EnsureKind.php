<?php

namespace App\Http\Middleware;

use App\Support\ApiResponse;
use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

class EnsureKind
{
    public function handle(Request $request, Closure $next, string $kind): Response
    {
        if ($request->user()?->kind !== $kind) {
            $currentKind = $request->user()?->kind ?? 'guest';
            $requiredAccountHint = match ($kind) {
                'platform' => 'Please log in with a platform Super Admin account.',
                'staff' => 'Please log in with a store staff account.',
                'customer' => 'Please log in with a customer account.',
                'driver' => 'Please log in with a delivery driver account.',
                default => "Please log in with a valid [{$kind}] account.",
            };

            return ApiResponse::error(
                'permission.denied',
                "Access restricted: This section requires [{$kind}] permissions, but you are signed in as [{$currentKind}]. {$requiredAccountHint}",
                403
            );
        }

        return $next($request);
    }
}
