<?php

declare(strict_types=1);

namespace App\Modules\Storefront\Http\Controllers;

use App\Http\Controllers\Controller;
use App\Modules\Customers\Services\CustomerAccountDeletionService;
use App\Modules\Customers\Services\StorefrontCustomerAuthService;
use App\Modules\Customers\Support\OrderFeedbackResolver;
use App\Modules\Loyalty\Services\LoyaltyProgramService;
use App\Modules\Notifications\SmsGateway;
use App\Modules\Orders\Services\DeliveryPromiseService;
use App\Modules\Orders\Services\FulfillmentRouter;
use App\Modules\Orders\Support\OrderNumberGenerator;
use App\Modules\Pos\Support\DriverTelemetryResolver;
use App\Modules\Printing\Http\Controllers\InvoicePdfController;
use App\Modules\Tenancy\Models\Store;
use App\Support\ApiResponse;
use App\Support\PlatformConfig;
use App\Support\Tenancy\TenantContext;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;

/**
 * Global Multi-Store Shopper Identity & Cross-Store Consumer Hub (`Bearer gss_...`)
 * powering the SelfX Consumer App (`user_app/`).
 */
class GlobalShopperController extends Controller
{
    public function __construct(
        private readonly StorefrontCustomerAuthService $auth,
        private readonly LoyaltyProgramService $loyalty,
        private readonly CustomerAccountDeletionService $deletionService,
        private readonly DeliveryPromiseService $deliveryPromise,
    ) {}

    public function requestOtp(Request $request): JsonResponse
    {
        if (! PlatformConfig::authMethods()['phone_otp']) {
            return ApiResponse::error('auth.method_disabled', 'Mobile OTP sign-in is turned off by the platform.', 403);
        }

        $data = $request->validate([
            'phone' => ['required', 'string', 'max:24'],
        ]);

        $phoneE164 = $this->auth->normalizePhoneE164($data['phone']);
        if (! $phoneE164) {
            return ApiResponse::error('validation.failed', 'Enter a valid mobile number.', 422);
        }

        // Per-phone SMS pumping rate limiter (5 OTP requests per 10 minutes)
        $rateKey = 'global_shopper_otp:'.$phoneE164;
        if (RateLimiter::tooManyAttempts($rateKey, 5)) {
            $retryAfter = RateLimiter::availableIn($rateKey);

            return ApiResponse::error(
                'rate_limit.exceeded',
                "Too many OTP requests for this number. Please wait {$retryAfter} seconds.",
                429
            );
        }
        RateLimiter::hit($rateKey, 600);

        $gateway = app(SmsGateway::class);
        $activeSms = $gateway->active();
        if (! $activeSms && ! app()->environment(['local', 'testing'])) {
            return ApiResponse::error(
                'sms.not_configured',
                'SMS OTP sign-in is currently unavailable. Please sign in with Email or Google.',
                422
            );
        }

        $firebase = $gateway->publicFirebase();
        if (! empty($firebase['active'])) {
            return ApiResponse::ok([
                'status' => 'firebase',
                'firebase' => $firebase,
                'sms_gateway_active' => true,
            ]);
        }

        $code = str_pad((string) random_int(0, 999999), 6, '0', STR_PAD_LEFT);
        $now = now();

        DB::table('global_shopper_otps')->insert([
            'id' => (string) Str::uuid7(),
            'phone_e164' => $phoneE164,
            'code_hash' => hash_hmac('sha256', $code, (string) config('app.key')),
            'attempts' => 0,
            'expires_at' => $now->copy()->addMinutes(10),
            'consumed_at' => null,
            'created_at' => $now,
            'updated_at' => $now,
        ]);

        $sent = $gateway->record(
            null,
            'global_shopper.otp',
            'SMS is not configured. The code was not sent.',
            $phoneE164,
            'Your SelfX verification code is '.$code.'. It expires in 10 minutes.'
        );

        $payload = [
            'status' => $sent,
            'sms_gateway_active' => $activeSms !== null,
            'expires_in_seconds' => 600,
        ];

        if (app()->environment(['local', 'testing'])) {
            $payload['dev_otp'] = $code;
            $payload['debug_otp'] = $code;
        }

        return ApiResponse::ok($payload);
    }

    public function verifyOtp(Request $request): JsonResponse
    {
        if (! PlatformConfig::authMethods()['phone_otp']) {
            return ApiResponse::error('auth.method_disabled', 'Mobile OTP sign-in is turned off by the platform.', 403);
        }

        $data = $request->validate([
            'phone' => ['nullable', 'string', 'max:24'],
            'otp' => ['nullable', 'string', 'max:20'],
            'code' => ['nullable', 'string', 'max:20'],
            'firebase_id_token' => ['nullable', 'string', 'max:4000'],
            'id_token' => ['nullable', 'string', 'max:4000'],
            'name' => ['nullable', 'string', 'max:120'],
        ]);

        $firebaseToken = trim((string) ($data['firebase_id_token'] ?? $data['id_token'] ?? ''));
        $phoneE164 = null;
        $authProvider = 'otp';

        if ($firebaseToken !== '') {
            $authProvider = 'firebase';
            $gateway = app(SmsGateway::class);
            $firebase = $gateway->publicFirebase();
            if (empty($firebase['active'])) {
                return ApiResponse::error('sms.not_configured', 'Firebase Phone Auth is not the active provider.', 422);
            }

            $tokenReplayKey = 'firebase_id_token_used:'.hash('sha256', $firebaseToken);
            if (Cache::has($tokenReplayKey)) {
                return ApiResponse::error('auth.token_replayed', 'That Firebase sign-in token has already been used.', 401);
            }

            $lookup = Http::connectTimeout(3)->timeout(12)->post(
                'https://identitytoolkit.googleapis.com/v1/accounts:lookup?key='.urlencode((string) $firebase['api_key']),
                ['idToken' => $firebaseToken],
            );
            $rawFirebasePhone = trim((string) $lookup->json('users.0.phoneNumber'));
            $phoneE164 = $this->auth->normalizePhoneE164($rawFirebasePhone);
            if (! $lookup->successful() || ! $phoneE164) {
                return ApiResponse::error('auth.invalid_code', 'That Firebase sign-in could not be verified.', 401);
            }

            if (! Cache::add($tokenReplayKey, true, now()->addHour())) {
                return ApiResponse::error('auth.token_replayed', 'That Firebase sign-in token has already been used.', 401);
            }
        } else {
            $phoneE164 = $this->auth->normalizePhoneE164((string) ($data['phone'] ?? ''));
            $rawCode = trim((string) ($data['otp'] ?? $data['code'] ?? ''));
            if (! $phoneE164) {
                return ApiResponse::error('validation.failed', 'Enter a valid mobile number.', 422);
            }
            if (strlen($rawCode) !== 6) {
                return ApiResponse::error('validation.failed', 'Enter a 6-digit OTP code.', 422);
            }

            // CRIT-06: Atomic locked OTP verification prevents TOCTOU concurrent replay & brute-force races
            $otpError = $this->consumePhoneOtpAtomic(
                $phoneE164,
                $rawCode,
                'auth.invalid_code',
                'auth.locked',
                'auth.invalid_code',
            );
            if ($otpError !== null) {
                return $otpError;
            }
        }

        $providedName = trim((string) ($data['name'] ?? ''));
        $phoneVariants = $this->auth->phoneVariants($phoneE164);

        $shopper = DB::table('global_shoppers')
            ->whereNull('deleted_at')
            ->whereIn('phone_e164', $phoneVariants)
            ->first();

        $now = now();
        $hasPhoneVerifiedCol = Schema::hasColumn('global_shoppers', 'phone_verified_at');
        if ($shopper) {
            $updates = [];
            if ($providedName !== '' && (empty($shopper->name) || $shopper->name === 'Shopper')) {
                $updates['name'] = $providedName;
            }
            if ($shopper->phone_e164 !== $phoneE164) {
                $updates['phone_e164'] = $phoneE164;
            }
            if ($hasPhoneVerifiedCol && empty($shopper->phone_verified_at)) {
                $updates['phone_verified_at'] = $now;
            }
            if ($updates !== []) {
                $updates['updated_at'] = $now;
                DB::table('global_shoppers')->where('id', $shopper->id)->update($updates);
                $shopper = DB::table('global_shoppers')->where('id', $shopper->id)->first();
            }
        } else {
            $shopperId = (string) Str::uuid7();
            $insert = [
                'id' => $shopperId,
                'name' => $providedName !== '' ? $providedName : 'Shopper',
                'phone_e164' => $phoneE164,
                'email' => null,
                'password_hash' => null,
                'google_sub' => null,
                'avatar_url' => null,
                'created_at' => $now,
                'updated_at' => $now,
            ];
            if ($hasPhoneVerifiedCol) {
                $insert['phone_verified_at'] = $now;
            }
            DB::table('global_shoppers')->insert($insert);
            $shopper = DB::table('global_shoppers')->where('id', $shopperId)->first();
        }

        $token = $this->auth->issueGlobalSession((string) $shopper->id, $authProvider, $request);

        return ApiResponse::ok([
            'token' => $token,
            'session_token' => $token,
            'expires_at' => $now->copy()->addDays(StorefrontCustomerAuthService::GLOBAL_SESSION_TTL_DAYS)->toIso8601String(),
            'shopper' => $this->formatShopper($shopper),
        ]);
    }

    public function register(Request $request): JsonResponse
    {
        if (! PlatformConfig::authMethods()['email_password']) {
            return ApiResponse::error('auth.method_disabled', 'Email & password sign-in is turned off by the platform.', 403);
        }

        $data = $request->validate([
            'name' => ['required', 'string', 'min:2', 'max:120'],
            'email' => ['required', 'email', 'max:191'],
            'password' => ['required', 'string', 'min:8', 'max:128'],
            'phone' => ['nullable', 'string', 'max:24'],
            'otp' => ['nullable', 'string', 'max:12'],
            'phone_otp' => ['nullable', 'string', 'max:12'],
        ]);

        if ((trim((string) ($data['phone_otp'] ?? $data['otp'] ?? '')) !== '') && ! PlatformConfig::authMethods()['phone_otp']) {
            return ApiResponse::error('auth.method_disabled', 'Mobile OTP verification is turned off by the platform.', 403);
        }

        $email = strtolower(trim($data['email']));
        $phoneE164 = null;
        $phoneVerifiedAt = null;
        if (! empty($data['phone'])) {
            $phoneE164 = $this->auth->normalizePhoneE164($data['phone']);
            if (! $phoneE164) {
                return ApiResponse::error('validation.failed', 'Enter a valid mobile number.', 422);
            }
        }

        $emailExists = DB::table('global_shoppers')
            ->whereNull('deleted_at')
            ->whereRaw('LOWER(email) = ?', [$email])
            ->exists();
        if ($emailExists) {
            return ApiResponse::error('conflict.email_in_use', 'An account with this email address already exists.', 409);
        }

        if ($phoneE164 !== null) {
            $phoneExists = DB::table('global_shoppers')
                ->whereNull('deleted_at')
                ->whereIn('phone_e164', $this->auth->phoneVariants($phoneE164))
                ->exists();
            if ($phoneExists) {
                return ApiResponse::error('conflict.phone_in_use', 'An account with this mobile number already exists.', 409);
            }

            $providedOtp = trim((string) ($data['phone_otp'] ?? $data['otp'] ?? ''));
            if ($providedOtp !== '') {
                $otpCheck = $this->verifyAndConsumePhoneOtp($phoneE164, $providedOtp);
                if ($otpCheck !== null) {
                    return $otpCheck;
                }
                $phoneVerifiedAt = now();
            }
        }

        $now = now();
        $shopperId = (string) Str::uuid7();
        $insert = [
            'id' => $shopperId,
            'name' => trim($data['name']),
            'email' => $email,
            'phone_e164' => $phoneE164,
            'password_hash' => Hash::make($data['password']),
            'google_sub' => null,
            'avatar_url' => null,
            'created_at' => $now,
            'updated_at' => $now,
        ];
        if (Schema::hasColumn('global_shoppers', 'phone_verified_at')) {
            $insert['phone_verified_at'] = $phoneVerifiedAt;
        }
        if (Schema::hasColumn('global_shoppers', 'email_verified_at')) {
            $insert['email_verified_at'] = null;
        }
        DB::table('global_shoppers')->insert($insert);

        $shopper = DB::table('global_shoppers')->where('id', $shopperId)->first();
        $token = $this->auth->issueGlobalSession($shopperId, 'password', $request);

        return ApiResponse::ok([
            'token' => $token,
            'session_token' => $token,
            'expires_at' => $now->copy()->addDays(StorefrontCustomerAuthService::GLOBAL_SESSION_TTL_DAYS)->toIso8601String(),
            'shopper' => $this->formatShopper($shopper),
        ], 201);
    }

    public function login(Request $request): JsonResponse
    {
        if (! PlatformConfig::authMethods()['email_password']) {
            return ApiResponse::error('auth.method_disabled', 'Email & password sign-in is turned off by the platform.', 403);
        }

        $data = $request->validate([
            'email' => ['required', 'email', 'max:191'],
            'password' => ['required', 'string', 'max:128'],
        ]);

        $email = strtolower(trim($data['email']));
        $shopper = DB::table('global_shoppers')
            ->whereNull('deleted_at')
            ->whereRaw('LOWER(email) = ?', [$email])
            ->first();

        if (! $shopper || empty($shopper->password_hash) || ! Hash::check($data['password'], (string) $shopper->password_hash)) {
            return ApiResponse::error('auth.invalid_credentials', 'Invalid email or password.', 401);
        }

        $token = $this->auth->issueGlobalSession((string) $shopper->id, 'password', $request);

        return ApiResponse::ok([
            'token' => $token,
            'session_token' => $token,
            'expires_at' => now()->addDays(StorefrontCustomerAuthService::GLOBAL_SESSION_TTL_DAYS)->toIso8601String(),
            'shopper' => $this->formatShopper($shopper),
        ]);
    }

    public function googleAuth(Request $request): JsonResponse
    {
        $data = $request->validate([
            'id_token' => ['required', 'string', 'min:20'],
        ]);

        $cfg = PlatformConfig::all()['google_auth'] ?? [];
        $allowedAudiences = array_values(array_filter([
            trim((string) ($cfg['web_client_id'] ?? '')),
            trim((string) ($cfg['android_client_id'] ?? '')),
            trim((string) ($cfg['ios_client_id'] ?? '')),
        ]));

        if (empty($cfg['enable_customers']) || $allowedAudiences === []) {
            return ApiResponse::error('auth.google_disabled', 'Google sign-in is not enabled.', 403);
        }

        $resp = Http::timeout(8)->get('https://oauth2.googleapis.com/tokeninfo', [
            'id_token' => $data['id_token'],
        ]);
        if (! $resp->ok()) {
            return ApiResponse::error('auth.invalid_token', 'Google ID token verification failed.', 401);
        }

        $claims = $resp->json();
        $aud = (string) ($claims['aud'] ?? '');
        $iss = (string) ($claims['iss'] ?? '');
        $exp = (int) ($claims['exp'] ?? 0);
        $sub = trim((string) ($claims['sub'] ?? ''));
        $email = strtolower(trim((string) ($claims['email'] ?? '')));
        $displayName = trim((string) ($claims['name'] ?? ''));
        $picture = trim((string) ($claims['picture'] ?? ''));
        $emailVerified = filter_var($claims['email_verified'] ?? false, FILTER_VALIDATE_BOOLEAN);

        if (! in_array($aud, $allowedAudiences, true)) {
            return ApiResponse::error('auth.invalid_audience', 'Google token audience mismatch.', 401);
        }
        if (! in_array($iss, ['accounts.google.com', 'https://accounts.google.com'], true)) {
            return ApiResponse::error('auth.invalid_issuer', 'Google token issuer mismatch.', 401);
        }
        if ($exp <= time() || $sub === '' || $email === '' || ! $emailVerified) {
            return ApiResponse::error('auth.unverified_email', 'Google account email must be verified and token unexpired.', 401);
        }

        $shopper = DB::table('global_shoppers')
            ->whereNull('deleted_at')
            ->where(function ($q) use ($sub, $email): void {
                $q->where('google_sub', $sub)
                    ->orWhereRaw('LOWER(email) = ?', [$email]);
            })
            ->first();

        $now = now();
        $hasEmailVerifiedCol = Schema::hasColumn('global_shoppers', 'email_verified_at');
        $hasPhoneVerifiedCol = Schema::hasColumn('global_shoppers', 'phone_verified_at');
        if ($shopper) {
            if (! empty($shopper->google_sub) && $shopper->google_sub !== $sub) {
                return ApiResponse::error('auth.google_mismatch', 'This email is already linked to a different Google account.', 403);
            }

            // CRIT-06: Neutralize pre-account takeover when a verified Google login claims an unverified email/password pre-registration
            $claimingUnverifiedEmail = empty($shopper->google_sub)
                && (! $hasEmailVerifiedCol || empty($shopper->email_verified_at));

            $shopper = DB::transaction(function () use ($shopper, $sub, $email, $displayName, $picture, $now, $hasEmailVerifiedCol, $hasPhoneVerifiedCol, $claimingUnverifiedEmail): object {
                $updates = ['updated_at' => $now];
                if (empty($shopper->google_sub)) {
                    $updates['google_sub'] = $sub;
                }
                if (empty($shopper->email)) {
                    $updates['email'] = $email;
                }
                if ($hasEmailVerifiedCol && empty($shopper->email_verified_at)) {
                    $updates['email_verified_at'] = $now;
                }
                if ($claimingUnverifiedEmail) {
                    $updates['password_hash'] = null;
                    if ($hasPhoneVerifiedCol && empty($shopper->phone_verified_at)) {
                        $updates['phone_e164'] = null;
                    }
                    if ($displayName !== '') {
                        $updates['name'] = $displayName;
                    }
                    if ($picture !== '') {
                        $updates['avatar_url'] = Str::limit($picture, 500, '');
                    }
                    if (Schema::hasTable('global_shopper_sessions')) {
                        DB::table('global_shopper_sessions')
                            ->where('shopper_id', $shopper->id)
                            ->whereNull('revoked_at')
                            ->update([
                                'revoked_at' => $now,
                                'updated_at' => $now,
                            ]);
                    }
                } else {
                    if ((empty($shopper->name) || $shopper->name === 'Shopper') && $displayName !== '') {
                        $updates['name'] = $displayName;
                    }
                    if (empty($shopper->avatar_url) && $picture !== '') {
                        $updates['avatar_url'] = Str::limit($picture, 500, '');
                    }
                }
                DB::table('global_shoppers')->where('id', $shopper->id)->update($updates);

                return DB::table('global_shoppers')->where('id', $shopper->id)->first();
            });
        } else {
            $shopperId = (string) Str::uuid7();
            $insert = [
                'id' => $shopperId,
                'name' => $displayName !== '' ? $displayName : explode('@', $email)[0],
                'email' => $email,
                'phone_e164' => null,
                'password_hash' => null,
                'google_sub' => $sub,
                'avatar_url' => $picture !== '' ? Str::limit($picture, 500, '') : null,
                'created_at' => $now,
                'updated_at' => $now,
            ];
            if ($hasEmailVerifiedCol) {
                $insert['email_verified_at'] = $now;
            }
            DB::table('global_shoppers')->insert($insert);
            $shopper = DB::table('global_shoppers')->where('id', $shopperId)->first();
        }

        $token = $this->auth->issueGlobalSession((string) $shopper->id, 'google', $request);

        return ApiResponse::ok([
            'token' => $token,
            'session_token' => $token,
            'expires_at' => $now->copy()->addDays(StorefrontCustomerAuthService::GLOBAL_SESSION_TTL_DAYS)->toIso8601String(),
            'shopper' => $this->formatShopper($shopper),
        ]);
    }

    /**
     * GET /api/v1/public/shopper/auth/config
     * Public shopper auth feature flags (SMS OTP, Google Sign-In, Sign in with Apple).
     */
    public function authConfig(): JsonResponse
    {
        $allCfg = PlatformConfig::all();
        $googleCfg = is_array($allCfg['google_auth'] ?? null) ? $allCfg['google_auth'] : [];
        $googleAudiences = array_values(array_filter([
            trim((string) ($googleCfg['web_client_id'] ?? '')),
            trim((string) ($googleCfg['android_client_id'] ?? '')),
            trim((string) ($googleCfg['ios_client_id'] ?? '')),
        ]));
        $googleEnabled = ! empty($googleCfg['enable_customers']) && $googleAudiences !== [];

        [$appleEnabled, $appleAudiences] = self::resolveAppleAuthConfig();
        $smsGatewayActive = app(SmsGateway::class)->active() !== null;
        $authMethods = PlatformConfig::authMethods();

        return ApiResponse::ok([
            'sms_otp_enabled' => $authMethods['phone_otp'] && ($smsGatewayActive || app()->environment(['local', 'testing'])),
            'phone_otp' => $authMethods['phone_otp'],
            'email_login_enabled' => $authMethods['email_password'],
            'email_password' => $authMethods['email_password'],
            'google_login_enabled' => $googleEnabled,
            'apple_login_enabled' => $appleEnabled,
            'apple_client_id' => $appleEnabled ? ($appleAudiences[0] ?? null) : null,
        ]);
    }

    /**
     * POST /api/v1/public/shopper/auth/apple
     * Sign in with Apple ID token (RS256 JWT verified against Apple JWKS) for iOS Guideline 4.8 compliance (F-23).
     */
    public function appleAuth(Request $request): JsonResponse
    {
        $data = $request->validate([
            'identity_token' => ['required', 'string', 'min:20', 'max:8192'],
            'authorization_code' => ['nullable', 'string', 'max:1024'],
            'name' => ['nullable', 'string', 'max:120'],
            'email' => ['nullable', 'email', 'max:191'],
        ]);

        [$appleEnabled, $allowedAudiences] = self::resolveAppleAuthConfig();
        if (! $appleEnabled || $allowedAudiences === []) {
            return ApiResponse::error('auth.apple_disabled', 'Sign in with Apple is not enabled.', 403);
        }

        $claims = $this->verifyAppleIdentityToken($data['identity_token'], $allowedAudiences);
        if (isset($claims['error'])) {
            return ApiResponse::error($claims['error'], $claims['message'], 401);
        }

        $sub = trim((string) ($claims['sub'] ?? ''));
        $tokenEmail = strtolower(trim((string) ($claims['email'] ?? '')));
        $emailVerified = filter_var($claims['email_verified'] ?? false, FILTER_VALIDATE_BOOLEAN);
        $resolvedEmail = $tokenEmail !== '' ? $tokenEmail : strtolower(trim((string) ($data['email'] ?? '')));
        $isVerifiedEmail = $tokenEmail !== '' && ($emailVerified || str_ends_with($tokenEmail, '@privaterelay.appleid.com'));
        $providedName = trim((string) ($data['name'] ?? ''));

        $hasAppleSubCol = Schema::hasColumn('global_shoppers', 'apple_sub');
        $hasEmailVerifiedCol = Schema::hasColumn('global_shoppers', 'email_verified_at');
        $hasPhoneVerifiedCol = Schema::hasColumn('global_shoppers', 'phone_verified_at');

        $shopper = DB::table('global_shoppers')
            ->whereNull('deleted_at')
            ->where(function ($q) use ($sub, $resolvedEmail, $isVerifiedEmail, $hasAppleSubCol): void {
                if ($hasAppleSubCol) {
                    $q->where('apple_sub', $sub);
                    if ($isVerifiedEmail && $resolvedEmail !== '') {
                        $q->orWhereRaw('LOWER(email) = ?', [$resolvedEmail]);
                    }
                } elseif ($isVerifiedEmail && $resolvedEmail !== '') {
                    $q->whereRaw('LOWER(email) = ?', [$resolvedEmail]);
                } else {
                    $q->whereRaw('1 = 0');
                }
            })
            ->first();

        $now = now();
        if ($shopper) {
            if ($hasAppleSubCol && ! empty($shopper->apple_sub) && (string) $shopper->apple_sub !== $sub) {
                return ApiResponse::error('auth.apple_mismatch', 'This email is already linked to a different Apple account.', 403);
            }

            // CRIT-06: Neutralize pre-account takeover when a verified Apple login claims an unverified email/password pre-registration
            $claimingUnverifiedEmail = $isVerifiedEmail
                && (! $hasAppleSubCol || empty($shopper->apple_sub))
                && (! $hasEmailVerifiedCol || empty($shopper->email_verified_at));

            $shopper = DB::transaction(function () use ($shopper, $sub, $resolvedEmail, $isVerifiedEmail, $providedName, $now, $hasAppleSubCol, $hasEmailVerifiedCol, $hasPhoneVerifiedCol, $claimingUnverifiedEmail): object {
                $updates = ['updated_at' => $now];
                if ($hasAppleSubCol && empty($shopper->apple_sub)) {
                    $updates['apple_sub'] = $sub;
                }
                if (empty($shopper->email) && $resolvedEmail !== '') {
                    $updates['email'] = $resolvedEmail;
                }
                if ($hasEmailVerifiedCol && $isVerifiedEmail && empty($shopper->email_verified_at)) {
                    $updates['email_verified_at'] = $now;
                }
                if ($claimingUnverifiedEmail) {
                    $updates['password_hash'] = null;
                    if ($hasPhoneVerifiedCol && empty($shopper->phone_verified_at)) {
                        $updates['phone_e164'] = null;
                    }
                    if ($providedName !== '') {
                        $updates['name'] = Str::limit($providedName, 120, '');
                    }
                    if (Schema::hasTable('global_shopper_sessions')) {
                        DB::table('global_shopper_sessions')
                            ->where('shopper_id', $shopper->id)
                            ->whereNull('revoked_at')
                            ->update([
                                'revoked_at' => $now,
                                'updated_at' => $now,
                            ]);
                    }
                } elseif ((empty($shopper->name) || $shopper->name === 'Shopper') && $providedName !== '') {
                    $updates['name'] = Str::limit($providedName, 120, '');
                }
                DB::table('global_shoppers')->where('id', $shopper->id)->update($updates);

                return DB::table('global_shoppers')->where('id', $shopper->id)->first();
            });
        } else {
            $shopperId = (string) Str::uuid7();
            $fallbackName = $providedName !== ''
                ? $providedName
                : ($resolvedEmail !== '' ? explode('@', $resolvedEmail)[0] : 'Apple Shopper');
            $insert = [
                'id' => $shopperId,
                'name' => Str::limit($fallbackName, 120, ''),
                'email' => $resolvedEmail !== '' ? $resolvedEmail : null,
                'phone_e164' => null,
                'password_hash' => null,
                'google_sub' => null,
                'avatar_url' => null,
                'created_at' => $now,
                'updated_at' => $now,
            ];
            if ($hasAppleSubCol) {
                $insert['apple_sub'] = $sub;
            }
            if ($hasEmailVerifiedCol) {
                $insert['email_verified_at'] = $isVerifiedEmail ? $now : null;
            }
            DB::table('global_shoppers')->insert($insert);
            $shopper = DB::table('global_shoppers')->where('id', $shopperId)->first();
        }

        $token = $this->auth->issueGlobalSession((string) $shopper->id, 'apple', $request);

        return ApiResponse::ok([
            'token' => $token,
            'session_token' => $token,
            'expires_at' => $now->copy()->addDays(StorefrontCustomerAuthService::GLOBAL_SESSION_TTL_DAYS)->toIso8601String(),
            'shopper' => $this->formatShopper($shopper),
        ]);
    }

    /**
     * @return array{0: bool, 1: list<string>}
     */
    public static function resolveAppleAuthConfig(): array
    {
        $cfg = PlatformConfig::all()['apple_auth'] ?? [];
        $cfg = is_array($cfg) ? $cfg : [];
        $audiences = array_values(array_unique(array_filter(array_merge(
            [
                trim((string) ($cfg['client_id'] ?? '')),
                trim((string) ($cfg['service_id'] ?? '')),
                trim((string) ($cfg['bundle_id'] ?? '')),
                trim((string) config('services.apple.client_id', '')),
            ],
            is_array(config('services.apple.allowed_client_ids')) ? config('services.apple.allowed_client_ids') : [],
        ))));

        $explicitEnabled = array_key_exists('enabled', $cfg)
            ? (bool) $cfg['enabled']
            : (array_key_exists('enable_customers', $cfg)
                ? (bool) $cfg['enable_customers']
                : (bool) config('services.apple.enabled', false));

        return [$explicitEnabled && $audiences !== [], $audiences];
    }

    public function logout(Request $request): JsonResponse
    {
        $data = $request->validate([
            'all' => ['nullable', 'boolean'],
        ]);

        $this->auth->revokeGlobalSession($request, (bool) ($data['all'] ?? false));

        return ApiResponse::ok(['logged_out' => true]);
    }

    public function me(Request $request): JsonResponse
    {
        $resolved = $this->auth->resolveGlobalShopper($request);
        if (! $resolved) {
            return ApiResponse::error('auth.unauthenticated', 'Please sign in to view your shopper profile.', 401);
        }

        $shopper = $resolved['shopper'];

        return ApiResponse::ok([
            'shopper' => $this->formatShopper($shopper),
        ]);
    }

    public function updateMe(Request $request): JsonResponse
    {
        $resolved = $this->auth->resolveGlobalShopper($request);
        if (! $resolved) {
            return ApiResponse::error('auth.unauthenticated', 'Please sign in to update your shopper profile.', 401);
        }

        $data = $request->validate([
            'name' => ['required', 'string', 'min:1', 'max:120'],
            'email' => ['nullable', 'email', 'max:191'],
            'phone' => ['nullable', 'string', 'max:24'],
            'otp' => ['nullable', 'string', 'max:12'],
            'phone_otp' => ['nullable', 'string', 'max:12'],
            'avatar_url' => ['nullable', 'string', 'max:500'],
        ]);

        $shopper = $resolved['shopper'];
        $updates = [
            'name' => trim($data['name']),
            'updated_at' => now(),
        ];

        if (array_key_exists('email', $data)) {
            $cleanEmail = trim((string) ($data['email'] ?? ''));
            if ($cleanEmail !== '') {
                $lowerEmail = strtolower($cleanEmail);
                $currentEmail = strtolower(trim((string) ($shopper->email ?? '')));
                if ($lowerEmail !== $currentEmail) {
                    $conflict = DB::table('global_shoppers')
                        ->whereNull('deleted_at')
                        ->where('id', '!=', $shopper->id)
                        ->whereRaw('LOWER(email) = ?', [$lowerEmail])
                        ->exists();
                    if ($conflict) {
                        return ApiResponse::error('conflict.email_in_use', 'This email address is already linked to another account.', 409);
                    }

                    // SEC (F-01): Reject unverified takeover of any existing tenant customer's email address
                    $tenantEmailTaken = app(TenantContext::class)->withoutTenantScope(function () use ($lowerEmail, $shopper): bool {
                        $q = DB::table('customers')
                            ->whereNull('deleted_at')
                            ->whereRaw('LOWER(email) = ?', [$lowerEmail]);
                        if (Schema::hasColumn('customers', 'global_shopper_id')) {
                            $q->where(function ($sub) use ($shopper): void {
                                $sub->whereNull('global_shopper_id')
                                    ->orWhere('global_shopper_id', '!=', (string) $shopper->id);
                            });
                        }

                        return $q->exists();
                    });
                    if ($tenantEmailTaken) {
                        return ApiResponse::error(
                            'conflict.email_in_use',
                            'This email address is already associated with an existing store customer account.',
                            409,
                        );
                    }

                    $updates['email'] = $lowerEmail;
                    if (Schema::hasColumn('global_shoppers', 'email_verified_at')) {
                        $updates['email_verified_at'] = null;
                    }
                }
            }
        }

        if (array_key_exists('phone', $data)) {
            $rawPhone = trim((string) ($data['phone'] ?? ''));
            if ($rawPhone !== '') {
                $phoneE164 = $this->auth->normalizePhoneE164($rawPhone);
                if (! $phoneE164) {
                    return ApiResponse::error('validation.failed', 'Enter a valid mobile number.', 422);
                }
                $currentPhone = $this->auth->normalizePhoneE164($shopper->phone_e164 ?? null);
                $isPhoneChanged = $currentPhone === null || $phoneE164 !== $currentPhone;
                $otpCode = trim((string) ($data['phone_otp'] ?? $data['otp'] ?? ''));
                $needsPhoneVerification = $isPhoneChanged
                    || ($otpCode !== '' && Schema::hasColumn('global_shoppers', 'phone_verified_at') && empty($shopper->phone_verified_at));

                if ($isPhoneChanged) {
                    $conflict = DB::table('global_shoppers')
                        ->whereNull('deleted_at')
                        ->where('id', '!=', $shopper->id)
                        ->whereIn('phone_e164', $this->auth->phoneVariants($phoneE164))
                        ->exists();
                    if ($conflict) {
                        return ApiResponse::error('conflict.phone_in_use', 'This mobile number is already linked to another account.', 409);
                    }
                }

                if ($needsPhoneVerification) {
                    // SEC (F-01): Changing or verifying mobile number requires a fresh SMS OTP matching StorefrontCustomerController::updateProfile
                    if ($otpCode === '') {
                        return ApiResponse::error(
                            'auth.otp_required',
                            'A fresh OTP sent to the new mobile number is required to change your phone number.',
                            422,
                        );
                    }
                    $otpCheck = $this->verifyAndConsumePhoneOtp($phoneE164, $otpCode);
                    if ($otpCheck !== null) {
                        return $otpCheck;
                    }
                    $updates['phone_e164'] = $phoneE164;
                    if (Schema::hasColumn('global_shoppers', 'phone_verified_at')) {
                        $updates['phone_verified_at'] = now();
                    }
                }
            }
        }

        if (array_key_exists('avatar_url', $data)) {
            $cleanAvatar = trim((string) ($data['avatar_url'] ?? ''));
            $updates['avatar_url'] = $cleanAvatar !== '' ? $cleanAvatar : null;
        }

        DB::table('global_shoppers')->where('id', $shopper->id)->update($updates);
        $fresh = DB::table('global_shoppers')->where('id', $shopper->id)->first();

        return ApiResponse::ok([
            'shopper' => $this->formatShopper($fresh),
        ]);
    }

    public function listAddresses(Request $request): JsonResponse
    {
        $resolved = $this->auth->resolveGlobalShopper($request);
        if (! $resolved) {
            return ApiResponse::error('auth.unauthenticated', 'Please sign in to manage saved addresses.', 401);
        }

        return ApiResponse::ok([
            'addresses' => $this->fetchShopperAddresses((string) $resolved['shopper']->id),
        ]);
    }

    public function storeAddress(Request $request): JsonResponse
    {
        $resolved = $this->auth->resolveGlobalShopper($request);
        if (! $resolved) {
            return ApiResponse::error('auth.unauthenticated', 'Please sign in to save addresses.', 401);
        }

        $data = $this->validateAddress($request, false);
        $shopper = $resolved['shopper'];
        $shopperId = (string) $shopper->id;

        $addressId = DB::transaction(function () use ($shopper, $shopperId, $data): string {
            $existingCount = DB::table('global_shopper_addresses')
                ->where('shopper_id', $shopperId)
                ->whereNull('deleted_at')
                ->count();

            $makeDefault = $existingCount === 0 || ! empty($data['is_default']);
            $now = now();
            if ($makeDefault) {
                DB::table('global_shopper_addresses')
                    ->where('shopper_id', $shopperId)
                    ->whereNull('deleted_at')
                    ->update(['is_default' => false, 'updated_at' => $now]);
            }

            $id = (string) Str::uuid7();
            DB::table('global_shopper_addresses')->insert([
                'id' => $id,
                'shopper_id' => $shopperId,
                'label' => $data['label'] ?? 'Home',
                'recipient_name' => $data['recipient_name'] ?? ($shopper->name ?? null),
                'recipient_phone' => $data['recipient_phone'] ?? ($shopper->phone_e164 ?? null),
                'line1' => $data['line1'],
                'line2' => $data['line2'] ?? null,
                'landmark' => $data['landmark'] ?? null,
                'city' => $data['city'] ?? null,
                'state' => $data['state'] ?? null,
                'pincode' => $data['pincode'] ?? null,
                'latitude' => $data['latitude'] ?? null,
                'longitude' => $data['longitude'] ?? null,
                'is_default' => $makeDefault,
                'created_at' => $now,
                'updated_at' => $now,
            ]);

            return $id;
        });

        $created = DB::table('global_shopper_addresses')->where('id', $addressId)->first();

        return ApiResponse::ok([
            'address' => $this->formatAddress($created),
            'addresses' => $this->fetchShopperAddresses($shopperId),
        ], 201);
    }

    public function updateAddress(Request $request, string $address): JsonResponse
    {
        $resolved = $this->auth->resolveGlobalShopper($request);
        if (! $resolved) {
            return ApiResponse::error('auth.unauthenticated', 'Please sign in to update addresses.', 401);
        }

        if (! Str::isUuid($address)) {
            return ApiResponse::error('resource.not_found', 'Saved address not found.', 404);
        }

        $shopperId = (string) $resolved['shopper']->id;
        $existing = DB::table('global_shopper_addresses')
            ->where('id', $address)
            ->where('shopper_id', $shopperId)
            ->whereNull('deleted_at')
            ->first();

        if (! $existing) {
            return ApiResponse::error('resource.not_found', 'Saved address not found.', 404);
        }

        $data = $this->validateAddress($request, true);

        DB::transaction(function () use ($shopperId, $address, $data): void {
            $now = now();
            if (! empty($data['is_default'])) {
                DB::table('global_shopper_addresses')
                    ->where('shopper_id', $shopperId)
                    ->where('id', '!=', $address)
                    ->whereNull('deleted_at')
                    ->update(['is_default' => false, 'updated_at' => $now]);
            }

            $updates = array_merge($data, ['updated_at' => $now]);
            DB::table('global_shopper_addresses')->where('id', $address)->update($updates);
        });

        $fresh = DB::table('global_shopper_addresses')->where('id', $address)->first();

        return ApiResponse::ok([
            'address' => $this->formatAddress($fresh),
            'addresses' => $this->fetchShopperAddresses($shopperId),
        ]);
    }

    public function destroyAddress(Request $request, string $address): JsonResponse
    {
        $resolved = $this->auth->resolveGlobalShopper($request);
        if (! $resolved) {
            return ApiResponse::error('auth.unauthenticated', 'Please sign in to delete addresses.', 401);
        }

        if (! Str::isUuid($address)) {
            return ApiResponse::error('resource.not_found', 'Saved address not found.', 404);
        }

        $shopperId = (string) $resolved['shopper']->id;
        $existing = DB::table('global_shopper_addresses')
            ->where('id', $address)
            ->where('shopper_id', $shopperId)
            ->whereNull('deleted_at')
            ->first();

        if (! $existing) {
            return ApiResponse::error('resource.not_found', 'Saved address not found.', 404);
        }

        DB::transaction(function () use ($shopperId, $existing): void {
            $now = now();
            DB::table('global_shopper_addresses')
                ->where('id', $existing->id)
                ->update(['deleted_at' => $now, 'updated_at' => $now]);

            if (! empty($existing->is_default)) {
                $next = DB::table('global_shopper_addresses')
                    ->where('shopper_id', $shopperId)
                    ->whereNull('deleted_at')
                    ->orderByDesc('updated_at')
                    ->first();
                if ($next) {
                    DB::table('global_shopper_addresses')
                        ->where('id', $next->id)
                        ->update(['is_default' => true, 'updated_at' => $now]);
                }
            }
        });

        return ApiResponse::ok([
            'deleted' => true,
            'addresses' => $this->fetchShopperAddresses($shopperId),
        ]);
    }

    public function orders(Request $request): JsonResponse
    {
        $resolved = $this->auth->resolveGlobalShopper($request);
        if (! $resolved) {
            return ApiResponse::error('auth.unauthenticated', 'Please sign in to view your orders.', 401);
        }

        $shopper = $resolved['shopper'];
        $statusFilter = strtolower(trim((string) $request->query('status', 'all')));
        $limit = max(1, min(100, (int) $request->query('limit', 50)));

        $out = app(TenantContext::class)->withoutTenantScope(function () use ($shopper, $statusFilter, $limit): array {
            $linkedCustomers = $this->auth->findLinkedTenantCustomersForGlobalShopper($shopper);
            $customerIds = $linkedCustomers->pluck('id')->map(static fn ($id): string => (string) $id)->all();
            $phoneVerified = ! Schema::hasColumn('global_shoppers', 'phone_verified_at')
                || ! empty($shopper->phone_verified_at);
            $phoneVariants = $phoneVerified
                ? $this->auth->phoneVariants($shopper->phone_e164 ?? null)
                : [];

            if ($customerIds === [] && $phoneVariants === []) {
                return [];
            }

            $hasOrderCustomerId = Schema::hasColumn('orders', 'customer_id');

            $orderQuery = DB::table('orders')
                ->join('tenants', 'tenants.id', '=', 'orders.tenant_id')
                ->where('tenants.status', 'active')
                ->whereNull('tenants.deleted_at')
                ->where(function ($q) use ($customerIds, $phoneVariants, $hasOrderCustomerId): void {
                    $added = false;
                    if ($hasOrderCustomerId && $customerIds !== []) {
                        $q->whereIn('orders.customer_id', $customerIds);
                        $added = true;
                    }
                    if ($phoneVariants !== []) {
                        $added
                            ? $q->orWhereIn('orders.customer_phone', $phoneVariants)
                            : $q->whereIn('orders.customer_phone', $phoneVariants);
                    }
                });

            if ($statusFilter === 'active') {
                $orderQuery->whereNotIn('orders.status', ['delivered', 'completed', 'picked_up', 'cancelled', 'rejected', 'voided']);
            } elseif ($statusFilter === 'delivered') {
                $orderQuery->whereIn('orders.status', ['delivered', 'completed', 'picked_up']);
            } elseif ($statusFilter === 'cancelled') {
                $orderQuery->whereIn('orders.status', ['cancelled', 'rejected', 'voided']);
            }

            $orders = $orderQuery
                ->orderByDesc('orders.created_at')
                ->orderByDesc('orders.id')
                ->limit($limit)
                ->select('orders.*')
                ->get();

            if ($orders->isEmpty()) {
                return [];
            }

            $orderIds = $orders->pluck('id')->map(static fn ($id): string => (string) $id)->all();
            $storeIds = $orders->pluck('store_id')->filter()->map(static fn ($id): string => (string) $id)->unique()->all();

            $storesById = $storeIds === []
                ? collect()
                : Store::query()->withoutGlobalScopes()->whereIn('id', $storeIds)->get()->keyBy('id');

            $linesByOrder = DB::table('order_lines')
                ->leftJoin('store_items', 'store_items.id', '=', 'order_lines.store_item_id')
                ->whereIn('order_lines.order_id', $orderIds)
                ->get([
                    'order_lines.id',
                    'order_lines.order_id',
                    'order_lines.store_item_id',
                    'order_lines.name_snapshot',
                    'order_lines.qty',
                    'order_lines.unit_price_paise',
                    'store_items.image',
                    'store_items.image_url',
                    'store_items.details',
                ])
                ->groupBy('order_id');

            $deliveriesByOrder = Schema::hasTable('deliveries')
                ? DB::table('deliveries')->whereIn('order_id', $orderIds)->get()->keyBy('order_id')
                : collect();

            $latestReturnByOrder = Schema::hasTable('order_returns')
                ? DB::table('order_returns')
                    ->whereIn('order_id', $orderIds)
                    ->orderByDesc('created_at')
                    ->get(['order_id', 'status'])
                    ->unique('order_id')
                    ->keyBy('order_id')
                : collect();

            $telemetryByOrder = DriverTelemetryResolver::forOrders($orders);
            $ratingsByOrder = OrderFeedbackResolver::forOrderIds($orderIds);

            return $orders->map(function (object $order) use ($storesById, $linesByOrder, $deliveriesByOrder, $latestReturnByOrder, $telemetryByOrder, $ratingsByOrder): array {
                $orderId = (string) $order->id;
                $tenantId = (string) $order->tenant_id;
                /** @var Store|null $store */
                $store = $storesById->get((string) $order->store_id);
                $storeSettings = ($store && is_array($store->settings)) ? $store->settings : [];
                $onlineBasics = is_array($storeSettings['online_store']['basics'] ?? null)
                    ? $storeSettings['online_store']['basics']
                    : [];

                $customPath = trim((string) ($onlineBasics['storeUrlPath'] ?? ''));
                $storeSlug = $customPath !== '' ? $customPath : ($store?->public_slug ?? 'store');
                $storeDisplayName = $onlineBasics['storeName']
                    ?? ($storeSettings['tenant']['tradeName'] ?? ($store?->name ?? 'Local Store'));
                $storeLogoUrl = $storeSettings['online_store']['branding']['logoUrl']
                    ?? ($storeSettings['online_store']['theme']['logoUrl']
                        ?? ($storeSettings['logo_url']
                            ?? ($storeSettings['tenant']['logoUrl'] ?? null)));

                $items = ($linesByOrder[$orderId] ?? collect())->map(static function (object $l): array {
                    $rawDetails = [];
                    if (! empty($l->details)) {
                        $rawDetails = is_string($l->details)
                            ? (json_decode($l->details, true) ?: [])
                            : (array) $l->details;
                    }
                    $img = $l->image_url
                        ?: ($l->image ?: ($rawDetails['images'][0] ?? ($rawDetails['image'] ?? null)));
                    $qty = (float) $l->qty;
                    $unitPrice = (int) $l->unit_price_paise;

                    return [
                        'id' => (string) $l->id,
                        'store_item_id' => $l->store_item_id ? (string) $l->store_item_id : null,
                        'name' => (string) $l->name_snapshot,
                        'qty' => $qty,
                        'unit_price_paise' => $unitPrice,
                        'total_paise' => (int) round($qty * $unitPrice),
                        'image_url' => $img,
                    ];
                })->values()->all();

                $itemCount = $items === []
                    ? 1
                    : array_reduce($items, static fn (int $carry, array $it): int => $carry + (int) ceil((float) $it['qty']), 0);

                // Decrypt active delivery OTP safely for the authenticated order owner
                $deliveryOtp = null;
                $isActiveOrder = ! in_array((string) $order->status, ['delivered', 'completed', 'picked_up', 'cancelled', 'rejected', 'voided'], true);
                if ($isActiveOrder && ($order->fulfillment ?? 'delivery') === 'delivery') {
                    $deliveryRow = $deliveriesByOrder->get($orderId);
                    if ($deliveryRow && ! empty($deliveryRow->otp_hash)) {
                        $encryptedOtp = Cache::get("delivery_otp:{$orderId}");
                        if (
                            (! is_string($encryptedOtp) || $encryptedOtp === '')
                            && property_exists($deliveryRow, 'otp_encrypted')
                            && is_string($deliveryRow->otp_encrypted)
                            && $deliveryRow->otp_encrypted !== ''
                        ) {
                            $encryptedOtp = $deliveryRow->otp_encrypted;
                        }
                        if (is_string($encryptedOtp) && $encryptedOtp !== '') {
                            try {
                                $plainOtp = Crypt::decryptString($encryptedOtp);
                                if ($plainOtp !== '' && hash_equals((string) $deliveryRow->otp_hash, hash_hmac('sha256', $plainOtp, (string) config('app.key')))) {
                                    $deliveryOtp = $plainOtp;
                                }
                            } catch (\Throwable) {
                                $deliveryOtp = null;
                            }
                        }
                    }
                }

                $driverMeta = $telemetryByOrder[$orderId] ?? null;
                $trackingToken = $this->auth->makeOrderTrackingToken($orderId, $tenantId);
                $invoiceTrackingToken = InvoicePdfController::trackingTokenForOrder($orderId, (string) $order->number);
                $rawToken = isset($order->token_number) && $order->token_number !== null ? (int) $order->token_number : null;
                $tokenDisplay = OrderNumberGenerator::formatToken($rawToken, (string) $order->number);

                $etaMinutes = null;
                if ($isActiveOrder && $store) {
                    $promiseCfg = $this->deliveryPromise->configForStore($store);
                    if ($promiseCfg['mode'] === 'minutes') {
                        $etaMinutes = (int) $promiseCfg['max_minutes'];
                    }
                }

                $latestReturn = $latestReturnByOrder->get($orderId);

                return [
                    'id' => $orderId,
                    'number' => (string) $order->number,
                    'order_number' => (string) $order->number,
                    'token_number' => $rawToken ?? (int) ltrim($tokenDisplay, '0'),
                    'token_display' => $tokenDisplay,
                    'tenant_id' => $tenantId,
                    'store_id' => (string) $order->store_id,
                    'store_slug' => (string) $storeSlug,
                    'store_name' => is_string($storeDisplayName) && trim($storeDisplayName) !== '' ? trim($storeDisplayName) : 'Local Store',
                    'store_logo_url' => $storeLogoUrl,
                    'status' => (string) $order->status,
                    'fulfillment' => (string) ($order->fulfillment ?? 'delivery'),
                    'payment_method' => (string) ($order->payment_method ?? 'cod'),
                    'payment_status' => (string) ($order->payment_status ?? 'unpaid'),
                    'refund_status' => (string) ($order->refund_status ?? 'none'),
                    'refunded_paise' => (int) ($order->refunded_paise ?? 0),
                    'subtotal_paise' => (int) ($order->subtotal_paise ?? 0),
                    'delivery_fee_paise' => (int) ($order->delivery_fee_paise ?? 0),
                    'tip_paise' => (int) ($order->tip_paise ?? 0),
                    'discount_paise' => (int) ($order->discount_paise ?? 0),
                    'total_paise' => (int) ($order->total_paise ?? 0),
                    'item_count' => $itemCount,
                    'estimated_delivery_label' => $order->estimated_delivery_label ?? null,
                    'eta_minutes' => $etaMinutes,
                    'delivery_otp' => $deliveryOtp,
                    'delivery_otp_hint' => $deliveryOtp,
                    'tracking_token' => $trackingToken,
                    'invoice_url' => "/api/v1/public/stores/{$storeSlug}/orders/{$orderId}/invoice-pdf?tracking_token={$invoiceTrackingToken}",
                    'delivery_status' => $driverMeta['delivery_status'] ?? ($order->delivery_status ?? (($order->fulfillment ?? 'delivery') === 'delivery' ? 'unassigned' : 'not_applicable')),
                    'delivery_staff_name' => $driverMeta['delivery_staff_name'] ?? ($order->delivery_staff_name ?? null),
                    'delivery_staff_phone' => $driverMeta ? $driverMeta['delivery_staff_phone'] : null,
                    'masked_calling_enabled' => (bool) ($driverMeta['masked_calling_enabled'] ?? false),
                    'can_call_driver' => (bool) ($driverMeta['can_call_driver'] ?? false),
                    'brand_caller_id' => $driverMeta['brand_caller_id'] ?? null,
                    'delivery_vehicle_type' => $driverMeta['delivery_vehicle_type'] ?? null,
                    'delivery_vehicle_number' => $driverMeta['delivery_vehicle_number'] ?? null,
                    'driver_lat' => $driverMeta['driver_lat'] ?? null,
                    'driver_lng' => $driverMeta['driver_lng'] ?? null,
                    'return_status' => $latestReturn ? (string) $latestReturn->status : null,
                    'delivery_rating' => $ratingsByOrder[$orderId] ?? null,
                    'items' => $items,
                    'lines' => $items,
                    'created_at' => $order->created_at
                        ? Carbon::parse((string) $order->created_at, config('app.timezone', 'UTC'))->utc()->toIso8601String()
                        : null,
                ];
            })->values()->all();
        });

        return ApiResponse::ok(['orders' => $out]);
    }

    public function rewards(Request $request): JsonResponse
    {
        $resolved = $this->auth->resolveGlobalShopper($request);
        if (! $resolved) {
            return ApiResponse::error('auth.unauthenticated', 'Please sign in to view your rewards.', 401);
        }

        $shopper = $resolved['shopper'];

        $summary = app(TenantContext::class)->withoutTenantScope(function () use ($shopper): array {
            $linkedCustomers = $this->auth->findLinkedTenantCustomersForGlobalShopper($shopper);
            if ($linkedCustomers->isEmpty()) {
                return [
                    'total_points' => 0,
                    'total_points_value_paise' => 0,
                    'stores' => [],
                ];
            }

            $tenantIds = $linkedCustomers->pluck('tenant_id')->map(static fn ($id): string => (string) $id)->unique()->all();

            $storesByTenant = Store::query()
                ->withoutGlobalScopes()
                ->whereIn('tenant_id', $tenantIds)
                ->where('status', 'active')
                ->whereNull('deleted_at')
                ->where(function ($q): void {
                    $q->whereNull('location_role')->orWhereNotIn('location_role', ['warehouse', 'dark_store']);
                })
                ->orderByDesc('is_default')
                ->orderBy('created_at')
                ->get()
                ->unique('tenant_id')
                ->keyBy('tenant_id');

            $totalPoints = 0;
            $totalPointsValuePaise = 0;
            $cards = [];

            foreach ($linkedCustomers as $cust) {
                $tenantId = (string) $cust->tenant_id;
                /** @var Store|null $store */
                $store = $storesByTenant->get($tenantId);
                if (! $store) {
                    continue;
                }

                $storeSettings = is_array($store->settings) ? $store->settings : [];
                $onlineBasics = is_array($storeSettings['online_store']['basics'] ?? null)
                    ? $storeSettings['online_store']['basics']
                    : [];
                $customPath = trim((string) ($onlineBasics['storeUrlPath'] ?? ''));
                $storeSlug = $customPath !== '' ? $customPath : (string) $store->public_slug;
                $storeName = $onlineBasics['storeName']
                    ?? ($storeSettings['tenant']['tradeName'] ?? (string) $store->name);
                $storeLogoUrl = $storeSettings['online_store']['branding']['logoUrl']
                    ?? ($storeSettings['online_store']['theme']['logoUrl']
                        ?? ($storeSettings['logo_url'] ?? ($storeSettings['tenant']['logoUrl'] ?? null)));

                $program = $this->loyalty->effectiveOnlineProgram($store);
                $avail = app(FulfillmentRouter::class)->evaluatePoolAvailability($store);
                $isOpenNow = (bool) ($avail['open_now'] ?? true);
                $paisePerPoint = max(1, (int) ($program['redeemPaisePerPoint'] ?? 100));
                $points = max(0, (int) ($cust->loyalty_points ?? 0));
                $pointsValuePaise = $points * $paisePerPoint;
                $enrolled = ! empty($cust->loyalty_enrolled_at);

                $totalPoints += $points;
                $totalPointsValuePaise += $pointsValuePaise;

                $cards[] = [
                    'store_id' => (string) $store->id,
                    'tenant_id' => $tenantId,
                    'store_slug' => $storeSlug,
                    'store_name' => is_string($storeName) && trim($storeName) !== '' ? trim($storeName) : (string) $store->name,
                    'store_logo_url' => $storeLogoUrl,
                    'open_now' => $isOpenNow,
                    'is_open' => $isOpenNow,
                    'next_open_label' => $avail['next_open_label'] ?? null,
                    'hours_label' => $avail['hours_label'] ?? null,
                    'closed_message' => $avail['closed_message'] ?? null,
                    'allow_scheduled_orders_when_closed' => (bool) ($avail['allow_scheduled_orders_when_closed'] ?? false),
                    'points' => $points,
                    'points_balance' => $points,
                    'points_value_paise' => $pointsValuePaise,
                    'redeem_paise_per_point' => $paisePerPoint,
                    'tier_name' => $enrolled ? 'Member' : null,
                    'enrolled' => $enrolled,
                    'loyalty_enabled' => ! empty($program['enabled']) && ! empty($program['onlineEnabled']),
                ];
            }

            return [
                'total_points' => $totalPoints,
                'total_points_value_paise' => $totalPointsValuePaise,
                'stores' => $cards,
            ];
        });

        return ApiResponse::ok($summary);
    }

    public function registerPushToken(Request $request): JsonResponse
    {
        $resolved = $this->auth->resolveGlobalShopper($request);
        if (! $resolved) {
            return ApiResponse::error('auth.unauthenticated', 'Please sign in to register push notifications.', 401);
        }

        $data = $request->validate([
            'token' => ['required', 'string', 'min:10', 'max:512'],
            'platform' => ['required', 'string', 'in:android,ios,web'],
        ]);

        $shopperId = (string) $resolved['shopper']->id;
        $token = trim($data['token']);
        $platform = $data['platform'];
        $now = now();

        $existing = DB::table('global_shopper_push_tokens')->where('token', $token)->first();
        if ($existing) {
            DB::table('global_shopper_push_tokens')->where('id', $existing->id)->update([
                'shopper_id' => $shopperId,
                'platform' => $platform,
                'last_seen_at' => $now,
                'updated_at' => $now,
            ]);
            $recordId = (string) $existing->id;
        } else {
            $recordId = (string) Str::uuid7();
            DB::table('global_shopper_push_tokens')->insert([
                'id' => $recordId,
                'shopper_id' => $shopperId,
                'token' => $token,
                'platform' => $platform,
                'last_seen_at' => $now,
                'created_at' => $now,
                'updated_at' => $now,
            ]);
        }

        return ApiResponse::ok([
            'id' => $recordId,
            'platform' => $platform,
            'registered' => true,
        ], 201);
    }

    public function unregisterPushToken(Request $request): JsonResponse
    {
        $resolved = $this->auth->resolveGlobalShopper($request);
        if (! $resolved) {
            return ApiResponse::error('auth.unauthenticated', 'Please sign in to manage push notifications.', 401);
        }

        $data = $request->validate([
            'token' => ['required', 'string', 'max:512'],
        ]);

        DB::table('global_shopper_push_tokens')
            ->where('shopper_id', (string) $resolved['shopper']->id)
            ->where('token', trim($data['token']))
            ->delete();

        return ApiResponse::ok(['unregistered' => true]);
    }

    public function getDeletionRequest(Request $request): JsonResponse
    {
        $resolved = $this->auth->resolveGlobalShopper($request);
        if (! $resolved) {
            return ApiResponse::error('auth.unauthenticated', 'Please sign in to view account deletion status.', 401);
        }

        $payload = $this->buildGlobalDeletionStatus($resolved['shopper']);

        return ApiResponse::ok($payload);
    }

    public function submitDeletionRequest(Request $request): JsonResponse
    {
        $resolved = $this->auth->resolveGlobalShopper($request);
        if (! $resolved) {
            return ApiResponse::error('auth.unauthenticated', 'Please sign in to submit an account deletion request.', 401);
        }

        $data = $request->validate([
            'reason' => ['nullable', 'string', 'max:1000'],
        ]);

        $shopper = $resolved['shopper'];
        $cleanReason = isset($data['reason']) && trim((string) $data['reason']) !== ''
            ? trim((string) $data['reason'])
            : null;

        $alreadyPending = ! empty($shopper->deletion_requested_at);
        $now = now();
        $scheduledFor = $alreadyPending && ! empty($shopper->deletion_scheduled_for)
            ? Carbon::parse((string) $shopper->deletion_scheduled_for)
            : $now->copy()->addDays(30);

        // Propagate deletion requests across all linked tenant customer accounts safely inside each tenant context
        $linkedCustomers = $this->auth->findLinkedTenantCustomersForGlobalShopper($shopper);
        foreach ($linkedCustomers as $cust) {
            $tenantId = (string) $cust->tenant_id;
            app(TenantContext::class)->actingAsTenant($tenantId, function () use ($tenantId, $cust, $cleanReason): void {
                if (Schema::hasTable('customer_deletion_requests')) {
                    $this->deletionService->submitRequest($tenantId, $cust, 'user_app', $cleanReason);
                }
            });
        }

        if (! $alreadyPending) {
            DB::table('global_shoppers')->where('id', $shopper->id)->update([
                'deletion_requested_at' => $now,
                'deletion_scheduled_for' => $scheduledFor,
                'deletion_reason' => $cleanReason,
                'updated_at' => $now,
            ]);
        } elseif ($cleanReason !== null && empty($shopper->deletion_reason)) {
            DB::table('global_shoppers')->where('id', $shopper->id)->update([
                'deletion_reason' => $cleanReason,
                'updated_at' => $now,
            ]);
        }

        $freshShopper = DB::table('global_shoppers')->where('id', $shopper->id)->first();
        $payload = $this->buildGlobalDeletionStatus($freshShopper);
        $payload['already_pending'] = $alreadyPending;

        return ApiResponse::ok($payload, $alreadyPending ? 200 : 201);
    }

    public function cancelDeletionRequest(Request $request): JsonResponse
    {
        $resolved = $this->auth->resolveGlobalShopper($request);
        if (! $resolved) {
            return ApiResponse::error('auth.unauthenticated', 'Please sign in to cancel your account deletion request.', 401);
        }

        $shopper = $resolved['shopper'];
        $linkedCustomers = $this->auth->findLinkedTenantCustomersForGlobalShopper($shopper);

        $cancelledAny = ! empty($shopper->deletion_requested_at);
        foreach ($linkedCustomers as $cust) {
            $tenantId = (string) $cust->tenant_id;
            $res = app(TenantContext::class)->actingAsTenant($tenantId, function () use ($tenantId, $cust): ?object {
                if (! Schema::hasTable('customer_deletion_requests')) {
                    return null;
                }

                return $this->deletionService->cancelRequest($tenantId, (string) $cust->id);
            });
            if ($res !== null) {
                $cancelledAny = true;
            }
        }

        if (! $cancelledAny) {
            return ApiResponse::error('resource.not_found', 'No active account deletion request found to cancel.', 404);
        }

        DB::table('global_shoppers')->where('id', $shopper->id)->update([
            'deletion_requested_at' => null,
            'deletion_scheduled_for' => null,
            'deletion_reason' => null,
            'updated_at' => now(),
        ]);

        $freshShopper = DB::table('global_shoppers')->where('id', $shopper->id)->first();
        $payload = $this->buildGlobalDeletionStatus($freshShopper);
        $payload['cancelled'] = true;
        $payload['status'] = 'cancelled';

        return ApiResponse::ok($payload);
    }

    /**
     * @return array<string, mixed>
     */
    private function buildGlobalDeletionStatus(object $shopper): array
    {
        $linkedCustomers = $this->auth->findLinkedTenantCustomersForGlobalShopper($shopper);

        $blockerMessages = [];
        $storeBlockers = [];
        $anyPendingTenantRequest = false;
        $earliestRequestedAt = ! empty($shopper->deletion_requested_at)
            ? Carbon::parse((string) $shopper->deletion_requested_at)->toIso8601String()
            : null;

        app(TenantContext::class)->withoutTenantScope(function () use ($linkedCustomers, &$blockerMessages, &$storeBlockers, &$anyPendingTenantRequest, &$earliestRequestedAt): void {
            $tenantIds = $linkedCustomers->pluck('tenant_id')->map(static fn ($id): string => (string) $id)->unique()->all();
            $storesByTenant = $tenantIds === []
                ? collect()
                : DB::table('stores')
                    ->whereIn('tenant_id', $tenantIds)
                    ->where('status', 'active')
                    ->whereNull('deleted_at')
                    ->orderByDesc('is_default')
                    ->get(['id', 'tenant_id', 'name', 'public_slug'])
                    ->unique('tenant_id')
                    ->keyBy('tenant_id');

            foreach ($linkedCustomers as $cust) {
                $tenantId = (string) $cust->tenant_id;
                $store = $storesByTenant->get($tenantId);
                $storeLabel = $store ? (string) $store->name : 'Store';

                $blockers = $this->deletionService->evaluateBlockers($tenantId, $cust);
                $latestReq = $this->deletionService->getLatestRequest($tenantId, (string) $cust->id);
                if ($latestReq && (string) ($latestReq->status ?? '') === 'pending') {
                    $anyPendingTenantRequest = true;
                    if (! $earliestRequestedAt && ! empty($latestReq->requested_at)) {
                        $earliestRequestedAt = Carbon::parse((string) $latestReq->requested_at)->toIso8601String();
                    }
                }

                $storeBlockers[] = [
                    'tenant_id' => $tenantId,
                    'store_name' => $storeLabel,
                    'store_slug' => $store ? (string) $store->public_slug : null,
                    'blockers' => $blockers,
                    'request_status' => $latestReq ? (string) $latestReq->status : null,
                ];

                if (! empty($blockers['open_orders_count'])) {
                    $blockerMessages[] = "{$storeLabel}: {$blockers['open_orders_count']} active order(s) in progress";
                }
                if (! empty($blockers['open_returns_count'])) {
                    $blockerMessages[] = "{$storeLabel}: {$blockers['open_returns_count']} open return request(s)";
                }
            }
        });

        $pending = ! empty($shopper->deletion_requested_at) || $anyPendingTenantRequest;
        $scheduledFor = ! empty($shopper->deletion_scheduled_for)
            ? Carbon::parse((string) $shopper->deletion_scheduled_for)->toIso8601String()
            : ($pending && $earliestRequestedAt ? Carbon::parse($earliestRequestedAt)->addDays(30)->toIso8601String() : null);
        $status = $pending ? 'pending' : 'none';

        return [
            'pending' => $pending,
            'status' => $status,
            'requested_at' => $earliestRequestedAt,
            'scheduled_for' => $scheduledFor,
            'reason' => $shopper->deletion_reason ?? null,
            'blockers' => $blockerMessages,
            'store_blockers' => $storeBlockers,
            'can_request' => $blockerMessages === [] && ! $pending,
            'request' => $pending ? [
                'status' => 'pending',
                'pending' => true,
                'requested_at' => $earliestRequestedAt,
                'scheduled_for' => $scheduledFor,
                'reason' => $shopper->deletion_reason ?? null,
            ] : null,
        ];
    }

    /**
     * @return array<string, mixed>
     */
    private function formatShopper(object $shopper): array
    {
        $deletionPending = ! empty($shopper->deletion_requested_at);
        $deletionScheduledFor = ! empty($shopper->deletion_scheduled_for)
            ? Carbon::parse((string) $shopper->deletion_scheduled_for)->toIso8601String()
            : null;

        return [
            'id' => (string) $shopper->id,
            'name' => (string) ($shopper->name ?: 'Shopper'),
            'email' => $shopper->email ? (string) $shopper->email : null,
            'phone' => $shopper->phone_e164 ? $this->auth->normalizePhone10((string) $shopper->phone_e164) : null,
            'phone_e164' => $shopper->phone_e164 ? (string) $shopper->phone_e164 : null,
            'avatar_url' => $shopper->avatar_url ? (string) $shopper->avatar_url : null,
            'google_linked' => ! empty($shopper->google_sub),
            'apple_linked' => property_exists($shopper, 'apple_sub') && ! empty($shopper->apple_sub),
            'phone_verified' => property_exists($shopper, 'phone_verified_at') && ! empty($shopper->phone_verified_at),
            'email_verified' => property_exists($shopper, 'email_verified_at') && ! empty($shopper->email_verified_at),
            'has_password' => ! empty($shopper->password_hash),
            'deletion_pending' => $deletionPending,
            'deletion_scheduled_for' => $deletionScheduledFor,
            'created_at' => ! empty($shopper->created_at)
                ? Carbon::parse((string) $shopper->created_at, config('app.timezone', 'UTC'))->utc()->toIso8601String()
                : null,
        ];
    }

    private function verifyAndConsumePhoneOtp(string $phoneE164, string $rawCode): ?JsonResponse
    {
        return $this->consumePhoneOtpAtomic(
            $phoneE164,
            $rawCode,
            'auth.otp_expired',
            'auth.otp_locked',
            'auth.otp_invalid',
        );
    }

    /**
     * CRIT-06: Atomic locked OTP verification/consumption preventing TOCTOU concurrent replay or attempt-limit bypass.
     */
    private function consumePhoneOtpAtomic(
        string $phoneE164,
        string $rawCode,
        string $expiredCode,
        string $lockedCode,
        string $invalidCode,
    ): ?JsonResponse {
        $cleanCode = trim($rawCode);
        if (strlen($cleanCode) !== 6) {
            return ApiResponse::error('validation.failed', 'Enter a 6-digit OTP code.', 422);
        }

        return DB::transaction(function () use ($phoneE164, $cleanCode, $expiredCode, $lockedCode, $invalidCode): ?JsonResponse {
            $row = DB::table('global_shopper_otps')
                ->where('phone_e164', $phoneE164)
                ->whereNull('consumed_at')
                ->orderByDesc('created_at')
                ->lockForUpdate()
                ->first();

            if (! $row || Carbon::parse((string) $row->expires_at)->isPast()) {
                return ApiResponse::error($expiredCode, 'That OTP code is invalid or has expired.', 422);
            }

            if ((int) $row->attempts >= 5) {
                return ApiResponse::error($lockedCode, 'Too many invalid attempts. Please request a new OTP.', 423);
            }

            $expectedHash = hash_hmac('sha256', $cleanCode, (string) config('app.key'));
            if (! hash_equals((string) $row->code_hash, $expectedHash)) {
                DB::table('global_shopper_otps')
                    ->where('id', $row->id)
                    ->whereNull('consumed_at')
                    ->increment('attempts', 1, ['updated_at' => now()]);

                return ApiResponse::error($invalidCode, 'That OTP code is not valid.', 422);
            }

            $consumed = DB::table('global_shopper_otps')
                ->where('id', $row->id)
                ->whereNull('consumed_at')
                ->where('attempts', '<', 5)
                ->update([
                    'consumed_at' => now(),
                    'updated_at' => now(),
                ]);

            if ($consumed !== 1) {
                return ApiResponse::error($expiredCode, 'That OTP code has already been used.', 422);
            }

            return null;
        });
    }

    /**
     * Verify an Apple Sign-In identity JWT against Apple's published JWKS (RS256).
     *
     * @param  list<string>  $allowedAudiences
     * @return array<string, mixed>
     */
    private function verifyAppleIdentityToken(string $jwt, array $allowedAudiences): array
    {
        $parts = explode('.', trim($jwt));
        if (count($parts) !== 3) {
            return ['error' => 'auth.apple_invalid', 'message' => 'Malformed Apple identity token.'];
        }

        [$headerB64, $payloadB64, $sigB64] = $parts;
        $headerJson = $this->base64UrlDecode($headerB64);
        $payloadJson = $this->base64UrlDecode($payloadB64);
        $sigBytes = $this->base64UrlDecode($sigB64);

        $header = is_string($headerJson) ? json_decode($headerJson, true) : null;
        $payload = is_string($payloadJson) ? json_decode($payloadJson, true) : null;

        if (! is_array($header) || ! is_array($payload) || ! is_string($sigBytes) || $sigBytes === '') {
            return ['error' => 'auth.apple_invalid', 'message' => 'Invalid Apple identity token encoding.'];
        }

        $alg = (string) ($header['alg'] ?? '');
        $kid = trim((string) ($header['kid'] ?? ''));
        if ($alg !== 'RS256' || $kid === '') {
            return ['error' => 'auth.apple_invalid', 'message' => 'Unsupported Apple identity token signature algorithm.'];
        }

        $jwk = $this->findAppleJwk($kid, false) ?? $this->findAppleJwk($kid, true);
        if (! $jwk) {
            return ['error' => 'auth.apple_invalid', 'message' => 'Unable to match Apple signing key.'];
        }

        $pem = $this->rsaJwkToPem((string) ($jwk['n'] ?? ''), (string) ($jwk['e'] ?? ''));
        if ($pem === null) {
            return ['error' => 'auth.apple_invalid', 'message' => 'Invalid Apple signing key material.'];
        }

        $verified = openssl_verify("{$headerB64}.{$payloadB64}", $sigBytes, $pem, OPENSSL_ALGO_SHA256);
        if ($verified !== 1) {
            return ['error' => 'auth.apple_invalid', 'message' => 'Apple identity token signature verification failed.'];
        }

        if ((string) ($payload['iss'] ?? '') !== 'https://appleid.apple.com') {
            return ['error' => 'auth.apple_invalid', 'message' => 'Apple token issuer mismatch.'];
        }

        $aud = $payload['aud'] ?? null;
        $audList = is_array($aud) ? array_map('strval', $aud) : (is_string($aud) ? [$aud] : []);
        if (array_intersect($audList, $allowedAudiences) === []) {
            return ['error' => 'auth.apple_invalid', 'message' => 'Apple token audience mismatch.'];
        }

        $exp = (int) ($payload['exp'] ?? 0);
        if ($exp <= (time() - 60)) {
            return ['error' => 'auth.apple_expired', 'message' => 'Apple identity token has expired.'];
        }

        if (trim((string) ($payload['sub'] ?? '')) === '') {
            return ['error' => 'auth.apple_invalid', 'message' => 'Apple identity token missing subject.'];
        }

        return $payload;
    }

    /**
     * @return array<string, mixed>|null
     */
    private function findAppleJwk(string $kid, bool $forceRefresh): ?array
    {
        $cacheKey = 'apple_auth_jwks:v1';
        $keys = $forceRefresh ? null : Cache::get($cacheKey);

        if (! is_array($keys)) {
            $resp = Http::timeout(8)->get('https://appleid.apple.com/auth/keys');
            if (! $resp->ok()) {
                return null;
            }
            $json = $resp->json();
            $keys = is_array($json['keys'] ?? null) ? $json['keys'] : [];
            if ($keys !== []) {
                Cache::put($cacheKey, $keys, now()->addHours(6));
            }
        }

        foreach ($keys as $key) {
            if (is_array($key) && (string) ($key['kid'] ?? '') === $kid && (string) ($key['kty'] ?? '') === 'RSA') {
                return $key;
            }
        }

        return null;
    }

    private function rsaJwkToPem(string $nB64, string $eB64): ?string
    {
        $modulus = $this->base64UrlDecode($nB64);
        $exponent = $this->base64UrlDecode($eB64);
        if (! is_string($modulus) || $modulus === '' || ! is_string($exponent) || $exponent === '') {
            return null;
        }

        $rsaPublicKey = $this->derSequence(
            $this->derInteger($modulus).$this->derInteger($exponent)
        );
        // AlgorithmIdentifier: OID 1.2.840.113549.1.1.1 (rsaEncryption) + NULL
        $algorithmId = hex2bin('300d06092a864886f70d0101010500');
        $bitString = "\x03".$this->derLength(strlen($rsaPublicKey) + 1)."\x00".$rsaPublicKey;
        $spki = $this->derSequence($algorithmId.$bitString);

        return "-----BEGIN PUBLIC KEY-----\n"
            .chunk_split(base64_encode($spki), 64, "\n")
            ."-----END PUBLIC KEY-----\n";
    }

    private function derSequence(string $content): string
    {
        return "\x30".$this->derLength(strlen($content)).$content;
    }

    private function derInteger(string $bytes): string
    {
        $bytes = ltrim($bytes, "\x00");
        if ($bytes === '') {
            $bytes = "\x00";
        }
        if ((ord($bytes[0]) & 0x80) !== 0) {
            $bytes = "\x00".$bytes;
        }

        return "\x02".$this->derLength(strlen($bytes)).$bytes;
    }

    private function derLength(int $length): string
    {
        if ($length < 0x80) {
            return chr($length);
        }
        $encoded = '';
        $n = $length;
        while ($n > 0) {
            $encoded = chr($n & 0xFF).$encoded;
            $n >>= 8;
        }

        return chr(0x80 | strlen($encoded)).$encoded;
    }

    private function base64UrlDecode(string $data): string|false
    {
        $remainder = strlen($data) % 4;
        if ($remainder !== 0) {
            $data .= str_repeat('=', 4 - $remainder);
        }

        return base64_decode(strtr($data, '-_', '+/'), true);
    }

    /**
     * @return list<array<string, mixed>>
     */
    private function fetchShopperAddresses(string $shopperId): array
    {
        return DB::table('global_shopper_addresses')
            ->where('shopper_id', $shopperId)
            ->whereNull('deleted_at')
            ->orderByDesc('is_default')
            ->orderByDesc('updated_at')
            ->get()
            ->map(fn (object $a): array => $this->formatAddress($a))
            ->values()
            ->all();
    }

    /**
     * @return array<string, mixed>
     */
    private function formatAddress(object $address): array
    {
        $phone = $address->recipient_phone ? (string) $address->recipient_phone : null;
        $lat = $address->latitude !== null ? (float) $address->latitude : null;
        $lng = $address->longitude !== null ? (float) $address->longitude : null;

        return [
            'id' => (string) $address->id,
            'label' => (string) ($address->label ?: 'Home'),
            'recipient_name' => $address->recipient_name ? (string) $address->recipient_name : null,
            'recipient_phone' => $phone,
            'phone' => $phone,
            'line1' => (string) ($address->line1 ?? ''),
            'line2' => $address->line2 ? (string) $address->line2 : null,
            'landmark' => $address->landmark ? (string) $address->landmark : null,
            'city' => $address->city ? (string) $address->city : null,
            'state' => $address->state ? (string) $address->state : null,
            'pincode' => $address->pincode ? (string) $address->pincode : null,
            'latitude' => $lat,
            'longitude' => $lng,
            'lat' => $lat,
            'lng' => $lng,
            'is_default' => (bool) $address->is_default,
            'full_address' => implode(', ', array_values(array_filter([
                trim((string) ($address->line1 ?? '')),
                trim((string) ($address->line2 ?? '')),
                trim((string) ($address->landmark ?? '')),
                trim((string) ($address->city ?? '')),
                trim((string) ($address->state ?? '')),
                trim((string) ($address->pincode ?? '')),
            ]))),
        ];
    }

    /**
     * @return array<string, mixed>
     */
    private function validateAddress(Request $request, bool $partial): array
    {
        $req = $partial ? 'sometimes' : 'required';

        $raw = $request->validate([
            'label' => ['sometimes', 'string', 'max:32'],
            'recipient_name' => ['nullable', 'string', 'max:120'],
            'recipient_phone' => ['nullable', 'string', 'max:32'],
            'phone' => ['nullable', 'string', 'max:32'],
            'line1' => [$req, 'string', 'max:255'],
            'line2' => ['nullable', 'string', 'max:255'],
            'landmark' => ['nullable', 'string', 'max:180'],
            'city' => ['nullable', 'string', 'max:100'],
            'state' => ['nullable', 'string', 'max:100'],
            'pincode' => ['nullable', 'string', 'max:16'],
            'latitude' => ['nullable', 'numeric', 'between:-90,90'],
            'longitude' => ['nullable', 'numeric', 'between:-180,180'],
            'lat' => ['nullable', 'numeric', 'between:-90,90'],
            'lng' => ['nullable', 'numeric', 'between:-180,180'],
            'is_default' => ['sometimes', 'boolean'],
        ]);

        $out = [];
        if (array_key_exists('label', $raw)) {
            $out['label'] = trim((string) $raw['label']) ?: 'Home';
        }
        if (array_key_exists('recipient_name', $raw)) {
            $out['recipient_name'] = $raw['recipient_name'] !== null ? trim((string) $raw['recipient_name']) : null;
        }
        if (array_key_exists('recipient_phone', $raw) || array_key_exists('phone', $raw)) {
            $p = trim((string) ($raw['recipient_phone'] ?? $raw['phone'] ?? ''));
            $out['recipient_phone'] = $p !== '' ? $p : null;
        }
        if (array_key_exists('line1', $raw)) {
            $out['line1'] = trim((string) $raw['line1']);
        }
        if (array_key_exists('line2', $raw)) {
            $out['line2'] = $raw['line2'] !== null && trim((string) $raw['line2']) !== '' ? trim((string) $raw['line2']) : null;
        }
        if (array_key_exists('landmark', $raw)) {
            $out['landmark'] = $raw['landmark'] !== null && trim((string) $raw['landmark']) !== '' ? trim((string) $raw['landmark']) : null;
        }
        if (array_key_exists('city', $raw)) {
            $out['city'] = $raw['city'] !== null && trim((string) $raw['city']) !== '' ? trim((string) $raw['city']) : null;
        }
        if (array_key_exists('state', $raw)) {
            $out['state'] = $raw['state'] !== null && trim((string) $raw['state']) !== '' ? trim((string) $raw['state']) : null;
        }
        if (array_key_exists('pincode', $raw)) {
            $out['pincode'] = $raw['pincode'] !== null && trim((string) $raw['pincode']) !== '' ? trim((string) $raw['pincode']) : null;
        }
        if (array_key_exists('latitude', $raw) || array_key_exists('lat', $raw)) {
            $latVal = $raw['latitude'] ?? $raw['lat'] ?? null;
            $out['latitude'] = $latVal !== null ? (float) $latVal : null;
        }
        if (array_key_exists('longitude', $raw) || array_key_exists('lng', $raw)) {
            $lngVal = $raw['longitude'] ?? $raw['lng'] ?? null;
            $out['longitude'] = $lngVal !== null ? (float) $lngVal : null;
        }
        if (array_key_exists('is_default', $raw)) {
            $out['is_default'] = (bool) $raw['is_default'];
        }

        return $out;
    }
}
