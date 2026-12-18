<?php

namespace App\Modules\Reporting\Support;

use App\Modules\Identity\Support\PermissionResolver;
use App\Support\ApiResponse;
use App\Support\Tenancy\TenantContext;
use Carbon\Carbon;
use Illuminate\Http\Exceptions\HttpResponseException;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

/**
 * Canonical context for all Reports v2 queries:
 * tenant isolation, location (store/warehouse) scoping, date range + previous period,
 * timezone normalization, and safe percentage change calculations.
 */
class ReportingContext
{
    public readonly string $tenantId;

    public readonly Carbon $from;

    public readonly Carbon $to;

    public readonly Carbon $prevFrom;

    public readonly Carbon $prevTo;

    public readonly ?string $storeId;

    public readonly string $locationType; // all|store|warehouse

    /** @var list<string> */
    public readonly array $storeIds;

    public readonly string $timezone;

    private function __construct(
        string $tenantId,
        Carbon $from,
        Carbon $to,
        Carbon $prevFrom,
        Carbon $prevTo,
        ?string $storeId,
        string $locationType,
        array $storeIds,
        string $timezone,
    ) {
        $this->tenantId = $tenantId;
        $this->from = $from;
        $this->to = $to;
        $this->prevFrom = $prevFrom;
        $this->prevTo = $prevTo;
        $this->storeId = $storeId;
        $this->locationType = $locationType;
        $this->storeIds = $storeIds;
        $this->timezone = $timezone;
    }

    public static function fromRequest(Request $request, ?string $defaultRange = '30d'): self
    {
        $tenantId = (string) (
            $request->attributes->get('token_tenant_id')
            ?: ($request->hasSession() ? $request->session()->get('tenant_id') : null)
            ?: $request->attributes->get('tenant_id')
            ?: app(TenantContext::class)->id()
            ?: $request->user()?->tenant_id
            ?: ($request->user() ? DB::table('staff_profiles')->where('user_id', $request->user()->id)->value('tenant_id') : null)
            ?: ''
        );
        $rawTz = $tenantId !== ''
            ? (string) (DB::table('tenants')->where('id', $tenantId)->value('timezone') ?: 'Asia/Kolkata')
            : 'Asia/Kolkata';
        $cleanTz = trim((string) preg_replace('/\s*\(.*$/', '', trim($rawTz)));
        $tz = ($cleanTz !== '' && in_array($cleanTz, \DateTimeZone::listIdentifiers(), true))
            ? $cleanTz
            : 'Asia/Kolkata';

        $preset = strtolower(trim((string) $request->query('preset', '')));
        $rawFrom = trim((string) $request->query('from', ''));
        $rawTo = trim((string) $request->query('to', ''));

        $now = Carbon::now($tz);
        if ($rawFrom !== '' || $rawTo !== '') {
            $hasFromTime = $rawFrom !== '' && (str_contains($rawFrom, 'T') || str_contains($rawFrom, ':'));
            $hasToTime = $rawTo !== '' && (str_contains($rawTo, 'T') || str_contains($rawTo, ':'));
            $from = $rawFrom !== ''
                ? ($hasFromTime ? Carbon::parse($rawFrom, $tz) : Carbon::parse($rawFrom, $tz)->startOfDay())
                : $now->copy()->subDays(29)->startOfDay();
            $to = $rawTo !== ''
                ? ($hasToTime ? Carbon::parse($rawTo, $tz) : Carbon::parse($rawTo, $tz)->endOfDay())
                : $now->copy()->endOfDay();
        } else {
            $rangeKey = $preset !== '' ? $preset : ($defaultRange ?? '30d');
            [$from, $to] = match ($rangeKey) {
                'today' => [$now->copy()->startOfDay(), $now->copy()->endOfDay()],
                'yesterday' => [$now->copy()->subDay()->startOfDay(), $now->copy()->subDay()->endOfDay()],
                '7d', 'this_week' => [$now->copy()->subDays(6)->startOfDay(), $now->copy()->endOfDay()],
                'last_week' => [$now->copy()->subWeek()->startOfWeek(), $now->copy()->subWeek()->endOfWeek()],
                'mtd', 'this_month' => [$now->copy()->startOfMonth(), $now->copy()->endOfDay()],
                'last_month' => [$now->copy()->subMonthNoOverflow()->startOfMonth(), $now->copy()->subMonthNoOverflow()->endOfMonth()],
                '90d' => [$now->copy()->subDays(89)->startOfDay(), $now->copy()->endOfDay()],
                'ytd' => [$now->copy()->startOfYear(), $now->copy()->endOfDay()],
                default => [$now->copy()->subDays(29)->startOfDay(), $now->copy()->endOfDay()],
            };
        }

        if ($from->gt($to)) {
            [$from, $to] = [$to->copy()->startOfDay(), $from->copy()->endOfDay()];
        }

        $spanDays = max(1, (int) $from->diffInDays($to) + 1);
        $prevTo = $from->copy()->subSecond();
        $prevFrom = $from->copy()->subDays($spanDays)->startOfDay();

        $rawStore = trim((string) ($request->query('store_id') ?: $request->query('warehouse_id') ?: ''));
        $storeId = ($rawStore !== '' && strtoupper($rawStore) !== 'ALL') ? $rawStore : null;
        $locationType = strtolower(trim((string) $request->query('location_type', 'all')));
        if (! in_array($locationType, ['all', 'store', 'warehouse'], true)) {
            $locationType = 'all';
        }

        $assignedStoreIds = null;
        if ($tenantId !== '' && $request->user()) {
            $assignedStoreIds = app(PermissionResolver::class)
                ->assignedStoreIdsForRequest($request, $tenantId);
        }

        $storeQuery = DB::table('stores')->where('tenant_id', $tenantId);
        if ($storeId !== null) {
            if ($assignedStoreIds !== null && Str::isUuid($storeId) && ! in_array($storeId, $assignedStoreIds, true)) {
                throw new HttpResponseException(ApiResponse::error(
                    'permission.branch_denied',
                    'You do not have permission to access reports for this store branch.',
                    403,
                    ['store_id' => $storeId],
                ));
            }
            $storeQuery->where(function ($q) use ($storeId) {
                if (Str::isUuid($storeId)) {
                    $q->where('id', $storeId)
                        ->orWhere('name', $storeId)
                        ->orWhere('code', $storeId);
                } else {
                    $q->where('name', $storeId)
                        ->orWhere('code', $storeId);
                }
            });
        } else {
            if ($assignedStoreIds !== null) {
                $storeQuery->whereIn('id', $assignedStoreIds);
            }
            if ($locationType === 'warehouse') {
                $storeQuery->where('location_role', 'warehouse');
            } elseif ($locationType === 'store') {
                $storeQuery->where(function ($q) {
                    $q->whereNull('location_role')->orWhere('location_role', '!=', 'warehouse');
                });
            }
        }

        $storeIds = $storeQuery->pluck('id')->map(fn ($id) => (string) $id)->values()->all();

        if ($assignedStoreIds !== null) {
            $authorizedIds = array_values(array_intersect($storeIds, $assignedStoreIds));
            if ($storeId !== null && $storeIds !== [] && $authorizedIds === []) {
                throw new HttpResponseException(ApiResponse::error(
                    'permission.branch_denied',
                    'You do not have permission to access reports for this store branch.',
                    403,
                    ['store_id' => $storeId],
                ));
            }
            $storeIds = $authorizedIds;
        }

        return new self(
            tenantId: $tenantId,
            from: $from->copy()->utc(),
            to: $to->copy()->utc(),
            prevFrom: $prevFrom->copy()->utc(),
            prevTo: $prevTo->copy()->utc(),
            storeId: $storeId,
            locationType: $locationType,
            storeIds: $storeIds,
            timezone: $tz,
        );
    }

    public static function deltaPct(float|int $current, float|int $previous): ?float
    {
        if ((float) $previous === 0.0) {
            return (float) $current === 0.0 ? 0.0 : null;
        }

        return round((($current - $previous) / abs($previous)) * 100, 1);
    }

    /**
     * @return array<string, mixed>
     */
    public function meta(): array
    {
        return [
            'from' => $this->from->copy()->setTimezone($this->timezone)->toDateString(),
            'to' => $this->to->copy()->setTimezone($this->timezone)->toDateString(),
            'prev_from' => $this->prevFrom->copy()->setTimezone($this->timezone)->toDateString(),
            'prev_to' => $this->prevTo->copy()->setTimezone($this->timezone)->toDateString(),
            'store_id' => $this->storeId,
            'location_type' => $this->locationType,
            'timezone' => $this->timezone,
            'currency' => 'INR',
        ];
    }
}
