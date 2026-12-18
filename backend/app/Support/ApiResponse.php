<?php

namespace App\Support;

use Illuminate\Http\JsonResponse;
use Illuminate\Support\Str;

class ApiResponse
{
    /**
     * @param  array<string, mixed>  $extraMeta
     */
    public static function ok(mixed $data = null, int $status = 200, array $extraMeta = []): JsonResponse
    {
        $requestId = self::requestId();

        return response()->json([
            'data' => $data,
            'meta' => array_merge(['request_id' => $requestId], $extraMeta),
            'error' => null,
        ], $status)->header('X-Request-Id', $requestId);
    }

    /**
     * Uniform paginated envelope (`meta.pagination` + top-level convenience keys in `meta`).
     */
    public static function paginated(
        mixed $items,
        int $total,
        int $page,
        int $perPage,
        ?string $nextCursor = null,
    ): JsonResponse {
        $safePerPage = max(1, min(100, $perPage));
        $lastPage = max(1, (int) ceil($total / $safePerPage));

        return self::ok($items, 200, [
            'current_page' => $page,
            'per_page' => $safePerPage,
            'total' => $total,
            'last_page' => $lastPage,
            'pagination' => [
                'page' => $page,
                'per_page' => $safePerPage,
                'total' => $total,
                'last_page' => $lastPage,
                'next_cursor' => $nextCursor,
            ],
        ]);
    }

    /**
     * @param  array<string, mixed>  $details
     */
    public static function error(string|ErrorCode $code, string $message, int $status, array $details = []): JsonResponse
    {
        $codeStr = $code instanceof ErrorCode ? $code->value : $code;
        $requestId = self::requestId();

        return response()->json([
            'data' => null,
            'meta' => ['request_id' => $requestId],
            'error' => [
                'code' => $codeStr,
                'message' => $message,
                'details' => $details,
                'request_id' => $requestId,
            ],
        ], $status)->header('X-Request-Id', $requestId);
    }

    private static function requestId(): string
    {
        try {
            $req = request();
            $existing = $req?->attributes->get('request_id');
            if (is_string($existing) && $existing !== '') {
                return $existing;
            }
            $id = (string) Str::uuid7();
            $req?->attributes->set('request_id', $id);

            return $id;
        } catch (\Throwable) {
            return (string) Str::uuid7();
        }
    }
}
