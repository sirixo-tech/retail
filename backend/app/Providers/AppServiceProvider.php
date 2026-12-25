<?php

namespace App\Providers;

use App\Modules\Catalog\Models\Product;
use App\Modules\Catalog\Observers\ProductObserver;
use App\Modules\Printing\Events\PrintJobFailedPermanently;
use App\Modules\Printing\Events\SaleCompleted;
use App\Modules\Printing\Listeners\HandlePermanentPrintFailureListener;
use App\Modules\Printing\Listeners\PrintSaleReceiptListener;
use App\Support\Tenancy\RlsHelper;
use App\Support\Tenancy\TenantContext;
use Illuminate\Cache\RateLimiting\Limit;
use Illuminate\Database\Events\QueryExecuted;
use Illuminate\Http\Middleware\TrustProxies;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Event;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Support\ServiceProvider;

class AppServiceProvider extends ServiceProvider
{
    /**
     * Register any application services.
     */
    public function register(): void
    {
        $this->app->singleton(TenantContext::class);
    }

    /**
     * Bootstrap any application services.
     */
    public function boot(): void
    {
        $trustedProxies = config('app.trusted_proxies', '*');
        if (is_string($trustedProxies) && $trustedProxies !== '*' && $trustedProxies !== '**') {
            $trustedProxies = array_values(array_filter(array_map('trim', explode(',', $trustedProxies))));
        }
        TrustProxies::at($trustedProxies ?: '*');

        RateLimiter::for('api', function (Request $request) {
            // Per authenticated user + browser session (each Console tab/device gets its own budget),
            // generous enough for multi-tab Console + POS + Store Display smart polling, while
            // still protecting the API from runaway clients.
            $userId = $request->user()?->id;
            if ($userId) {
                $sessionKey = '';
                try {
                    $sessionKey = $request->hasSession() ? (string) $request->session()->getId() : '';
                } catch (\Throwable) {
                    $sessionKey = '';
                }

                return Limit::perMinute(900)
                    ->by('u:'.$userId.':'.($sessionKey !== '' ? substr(sha1($sessionKey), 0, 16) : (string) $request->ip()));
            }

            return Limit::perMinute(240)->by('ip:'.(string) $request->ip());
        });

        RateLimiter::for('login', function (Request $request) {
            return Limit::perMinute(15)->by((string) $request->ip());
        });

        RateLimiter::for('public-checkout', function (Request $request) {
            return Limit::perMinute(30)->by((string) $request->ip());
        });

        RateLimiter::for('webhooks', function (Request $request) {
            return Limit::perMinute(120)->by((string) $request->ip());
        });

        RateLimiter::for('ai-chat', function (Request $request) {
            $userId = $request->user()?->id;
            $key = $userId ? 'ai-chat:u:'.$userId : 'ai-chat:ip:'.(string) $request->ip();

            return Limit::perMinute(30)->by($key);
        });

        RateLimiter::for('ai-media', function (Request $request) {
            $tenantId = (string) ($request->attributes->get('token_tenant_id')
                ?: ($request->hasSession() ? $request->session()->get('tenant_id') : '')
                ?: ($request->user()?->tenant_id ?? ''));
            $key = $tenantId !== '' ? 'ai-media:t:'.$tenantId : 'ai-media:ip:'.(string) $request->ip();

            return Limit::perMinute(12)->by($key);
        });

        RateLimiter::for('ai-bulk', function (Request $request) {
            $tenantId = (string) ($request->attributes->get('token_tenant_id')
                ?: ($request->hasSession() ? $request->session()->get('tenant_id') : '')
                ?: ($request->user()?->tenant_id ?? ''));
            $key = $tenantId !== '' ? 'ai-bulk:t:'.$tenantId : 'ai-bulk:ip:'.(string) $request->ip();

            return Limit::perMinute(8)->by($key);
        });

        RateLimiter::for('ai-public-status', function (Request $request) {
            return Limit::perMinute(120)->by('ai-status:'.(string) $request->ip());
        });

        RateLimiter::for('ai-platform', function (Request $request) {
            $userId = $request->user()?->id;
            $key = $userId ? 'ai-platform:u:'.$userId : 'ai-platform:ip:'.(string) $request->ip();

            return Limit::perMinute(30)->by($key);
        });

        Event::listen(
            SaleCompleted::class,
            PrintSaleReceiptListener::class
        );

        Event::listen(
            PrintJobFailedPermanently::class,
            HandlePermanentPrintFailureListener::class
        );

        Product::observe(ProductObserver::class);

        if ((bool) config('app.tenant_query_audit', false)) {
            DB::listen(function (QueryExecuted $query) {
                static $isChecking = false;
                static $warnedKeys = [];
                if ($isChecking) {
                    return;
                }

                $isChecking = true;
                try {
                    /** @var TenantContext $tenantContext */
                    $tenantContext = app(TenantContext::class);
                    $tenantId = $tenantContext->id();
                    if (! $tenantId || $tenantContext->isBypassed()) {
                        return;
                    }

                    $sql = strtolower($query->sql);
                    if (str_starts_with($sql, 'set ') || str_starts_with($sql, 'select 1') || str_starts_with($sql, 'show ') || str_contains($sql, 'sessions')) {
                        return;
                    }

                    foreach (RlsHelper::TENANT_TABLES as $table) {
                        if (preg_match('/\b'.preg_quote($table, '/').'\b/', $sql) === 1 && ! str_contains($sql, 'tenant_id')) {
                            $dedupKey = $table.':'.md5($sql);
                            if (! isset($warnedKeys[$dedupKey])) {
                                $warnedKeys[$dedupKey] = true;
                                Log::warning(
                                    "[SECURITY AUDIT] Raw query on tenant-scoped table '{$table}' executed without explicit tenant_id filter. Recommend using Eloquent models with BelongsToTenant.",
                                    ['sql' => $query->sql, 'tenant_id' => $tenantId]
                                );
                            }
                            break;
                        }
                    }
                } finally {
                    $isChecking = false;
                }
            });
        }
    }
}
