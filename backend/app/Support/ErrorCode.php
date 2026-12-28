<?php

namespace App\Support;

/**
 * Canonical platform API error code registry (W3.1).
 * Strict `domain.snake_case` naming consumed by Flutter mobile apps, Next.js frontends,
 * and exported directly into OpenAPI 3.1 `components.schemas.ErrorCode`.
 */
enum ErrorCode: string
{
    case AUTH_UNAUTHORIZED = 'auth.unauthorized';
    case AUTH_FORBIDDEN = 'auth.forbidden';
    case AUTH_INVALID_CREDENTIALS = 'auth.invalid_credentials';
    case AUTH_INVALID_CODE = 'auth.invalid_code';
    case AUTH_INVALID_PIN = 'auth.invalid_pin';
    case AUTH_LOCKED = 'auth.locked';
    case AUTH_METHOD_DISABLED = 'auth.method_disabled';
    case AUTH_DISABLED = 'auth.disabled';
    case AUTH_TENANT_MISMATCH = 'auth.tenant_mismatch';

    case PERMISSION_DENIED = 'permission.denied';
    case PERMISSION_BRANCH_DENIED = 'permission.branch_denied';

    case VALIDATION_FAILED = 'validation.failed';
    case PAYLOAD_TOO_LARGE = 'payload.too_large';
    case CSRF_MISMATCH = 'csrf.mismatch';
    case RESOURCE_NOT_FOUND = 'resource.not_found';
    case HTTP_METHOD_NOT_ALLOWED = 'http.method_not_allowed';
    case RATE_LIMIT_EXCEEDED = 'rate_limit.exceeded';

    case CONFLICT_IN_USE = 'conflict.in_use';
    case CONFLICT_INSUFFICIENT_STOCK = 'conflict.insufficient_stock';
    case CONFLICT_IDEMPOTENCY_MISMATCH = 'conflict.idempotency_mismatch';
    case CONFLICT_IDEMPOTENCY_IN_PROGRESS = 'conflict.idempotency_in_progress';
    case CONFLICT_STALE_VERSION = 'conflict.stale_version';
    case CONFLICT_ALREADY_DECIDED = 'conflict.already_decided';
    case CONFLICT_FULLY_REFUNDED = 'conflict.fully_refunded';

    case ENTITLEMENT_LIMIT_EXCEEDED = 'entitlement.limit_exceeded';
    case LICENSE_INVALID = 'license.invalid';
    case MODULE_DISABLED = 'module.disabled';
    case SLOT_FULL = 'slot.full';
    case BATCH_RECALLED = 'batch.recalled';
    case PICK_RULE_UNSET = 'pick_rule.unset';

    case SSRF_BLOCKED = 'ssrf.blocked';
    case TENANT_SUSPENDED = 'tenant.suspended';
    case PLATFORM_MAINTENANCE = 'platform.maintenance_mode';
    case SERVER_ERROR = 'server.error';

    public function httpStatus(): int
    {
        return match ($this) {
            self::AUTH_UNAUTHORIZED, self::AUTH_INVALID_CREDENTIALS => 401,
            self::ENTITLEMENT_LIMIT_EXCEEDED, self::LICENSE_INVALID => 402,
            self::AUTH_FORBIDDEN, self::AUTH_METHOD_DISABLED, self::AUTH_DISABLED,
            self::AUTH_TENANT_MISMATCH, self::PERMISSION_DENIED, self::PERMISSION_BRANCH_DENIED,
            self::MODULE_DISABLED, self::TENANT_SUSPENDED => 403,
            self::RESOURCE_NOT_FOUND => 404,
            self::HTTP_METHOD_NOT_ALLOWED => 405,
            self::CONFLICT_IN_USE, self::CONFLICT_INSUFFICIENT_STOCK,
            self::CONFLICT_IDEMPOTENCY_MISMATCH, self::CONFLICT_IDEMPOTENCY_IN_PROGRESS,
            self::CONFLICT_STALE_VERSION, self::CONFLICT_ALREADY_DECIDED,
            self::SLOT_FULL => 409,
            self::PAYLOAD_TOO_LARGE => 413,
            self::CSRF_MISMATCH => 419,
            self::VALIDATION_FAILED, self::AUTH_INVALID_CODE, self::AUTH_INVALID_PIN,
            self::CONFLICT_FULLY_REFUNDED, self::BATCH_RECALLED, self::PICK_RULE_UNSET,
            self::SSRF_BLOCKED => 422,
            self::AUTH_LOCKED => 423,
            self::RATE_LIMIT_EXCEEDED => 429,
            self::PLATFORM_MAINTENANCE => 503,
            self::SERVER_ERROR => 500,
        };
    }

    /**
     * @return list<string>
     */
    public static function values(): array
    {
        return array_map(static fn (self $c): string => $c->value, self::cases());
    }
}
