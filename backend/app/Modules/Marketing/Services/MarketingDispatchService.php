<?php

declare(strict_types=1);

namespace App\Modules\Marketing\Services;

use App\Modules\Notifications\Services\TenantNotificationService;
use App\Support\Tenancy\TenantContext;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

/**
 * Production Marketing Dispatch, Personalization, Click Tracking, Revenue Attribution & Lifecycle Automation Engine.
 */
class MarketingDispatchService
{
    public function __construct(
        private SegmentAudienceResolver $segments,
        private TenantNotificationService $notifier,
    ) {}

    /**
     * Resolve the real public storefront URL for a tenant (never a broken fake subdomain).
     */
    public function resolveStorefrontUrl(string $tenantId): array
    {
        $tenant = DB::table('tenants')->where('id', $tenantId)->first();
        $store = DB::table('stores')
            ->where('tenant_id', $tenantId)
            ->whereNull('deleted_at')
            ->orderByDesc('is_default')
            ->first();

        $storeName = trim((string) ($store?->name ?? $tenant?->name ?? 'Our Store'));
        $slug = trim((string) ($store?->slug ?? $tenant?->slug ?? 'store'));
        $primaryDomain = trim((string) config('brand.primary_domain', 'retail.sirixo.com'));
        $scheme = str_contains($primaryDomain, 'localhost') ? 'http' : 'https';

        $settings = is_string($tenant?->settings ?? null)
            ? (json_decode((string) $tenant->settings, true) ?: [])
            : (is_array($tenant?->settings ?? null) ? $tenant->settings : []);
        $domainCfg = is_array($settings['domains'] ?? null) ? $settings['domains'] : [];
        $accessMethod = (string) ($domainCfg['access_method'] ?? 'subfolder');

        if ($accessMethod === 'custom_domain' && ! empty($domainCfg['custom_domain'])) {
            $url = 'https://'.trim((string) $domainCfg['custom_domain']).'/';
        } elseif ($accessMethod === 'subdomain' && ! empty($domainCfg['subdomain'])) {
            $url = "{$scheme}://".trim((string) $domainCfg['subdomain']).".{$primaryDomain}/";
        } else {
            $url = "{$scheme}://{$primaryDomain}/store/{$slug}";
        }

        return [
            'store_name' => $storeName,
            'store_url' => $url,
            'slug' => $slug,
            'store_id' => $store?->id ? (string) $store->id : null,
            'api_base' => "{$scheme}://{$primaryDomain}",
        ];
    }

    /**
     * @return array<string, mixed>
     */
    public function getGuardrails(string $tenantId): array
    {
        $tenant = DB::table('tenants')->where('id', $tenantId)->first();
        $settings = is_string($tenant?->settings ?? null)
            ? (json_decode((string) $tenant->settings, true) ?: [])
            : [];
        $g = is_array($settings['marketing_guardrails'] ?? null) ? $settings['marketing_guardrails'] : [];

        return [
            'quiet_hours_enabled' => (bool) ($g['quiet_hours_enabled'] ?? false),
            'quiet_hours_start' => (string) ($g['quiet_hours_start'] ?? '21:00'),
            'quiet_hours_end' => (string) ($g['quiet_hours_end'] ?? '09:00'),
            'daily_cap_per_customer' => max(1, min(50, (int) ($g['daily_cap_per_customer'] ?? 3))),
            'auto_append_optout' => (bool) ($g['auto_append_optout'] ?? true),
            'track_clicks' => (bool) ($g['track_clicks'] ?? true),
            'attribution_window_days' => max(1, min(30, (int) ($g['attribution_window_days'] ?? 7))),
        ];
    }

    /**
     * Check whether the tenant's local clock is currently inside configured quiet hours (`FLOW-35`).
     *
     * @param  array<string, mixed>|null  $guardrails
     */
    public function isWithinQuietHours(string $tenantId, ?array $guardrails = null): bool
    {
        $g = $guardrails ?? $this->getGuardrails($tenantId);
        if (empty($g['quiet_hours_enabled'])) {
            return false;
        }
        $rawTz = (string) (DB::table('tenants')->where('id', $tenantId)->value('timezone') ?: 'Asia/Kolkata');
        $candidateTz = trim(explode(' ', trim($rawTz))[0] ?: 'Asia/Kolkata');
        try {
            new \DateTimeZone($candidateTz);
            $tz = $candidateTz;
        } catch (\Throwable) {
            $tz = 'Asia/Kolkata';
        }
        $nowHhMm = now()->setTimezone($tz)->format('H:i');
        $start = str_pad((string) ($g['quiet_hours_start'] ?? '21:00'), 5, '0', STR_PAD_LEFT);
        $end = str_pad((string) ($g['quiet_hours_end'] ?? '09:00'), 5, '0', STR_PAD_LEFT);

        if ($start === $end) {
            return false;
        }
        if ($start < $end) {
            return $nowHhMm >= $start && $nowHhMm < $end;
        }

        // Overnight quiet window (e.g., 21:00 -> 09:00)
        return $nowHhMm >= $start || $nowHhMm < $end;
    }

    /**
     * Execute full personalized dispatch for a campaign and record per-recipient logs.
     *
     * @return array{sent: int, failed: int, skipped: int, target_count: int, status: string}
     */
    public function dispatchCampaign(string $tenantId, string $campaignId): array
    {
        $campaign = DB::table('marketing_campaigns')
            ->where('id', $campaignId)
            ->where('tenant_id', $tenantId)
            ->first();

        if (! $campaign) {
            return ['sent' => 0, 'failed' => 0, 'skipped' => 0, 'target_count' => 0, 'status' => 'failed'];
        }

        $channel = (string) $campaign->channel;
        $audience = $this->segments->resolveAudience($tenantId, (string) $campaign->target_segment, $channel);
        $storeInfo = $this->resolveStorefrontUrl($tenantId);
        $guardrails = $this->getGuardrails($tenantId);

        // Resolve DLT template ID from campaign or linked template
        $dltTemplateId = trim((string) ($campaign->dlt_template_id ?? ''));
        $templateMeta = null;
        if (! empty($campaign->template_id)) {
            $tpl = DB::table('marketing_templates')
                ->where('id', $campaign->template_id)
                ->where('tenant_id', $tenantId)
                ->first();
            if ($tpl && $tpl->meta_payload) {
                $templateMeta = json_decode((string) $tpl->meta_payload, true);
                if ($dltTemplateId === '' && is_array($templateMeta) && ! empty($templateMeta['dlt_template_id'])) {
                    $dltTemplateId = trim((string) $templateMeta['dlt_template_id']);
                }
            }
        }

        // Resolve attached coupon code
        $couponCode = trim((string) ($campaign->coupon_code ?? ''));
        if ($couponCode === '' && ! empty($campaign->coupon_id)) {
            $couponCode = (string) (DB::table('coupons')->where('id', $campaign->coupon_id)->value('code') ?? '');
        }

        $sent = 0;
        $failed = 0;
        $skipped = 0;
        $dailyCap = (int) $guardrails['daily_cap_per_customer'];
        $todayStart = now()->startOfDay();

        foreach ($audience as $recipient) {
            $contact = (string) $recipient['contact'];

            // Enforce per-customer daily cap
            $sentToday = DB::table('marketing_campaign_recipients')
                ->where('tenant_id', $tenantId)
                ->where('destination', $contact)
                ->whereIn('status', ['sent', 'clicked', 'converted'])
                ->where('sent_at', '>=', $todayStart)
                ->count();

            if ($sentToday >= $dailyCap) {
                $skipped++;

                continue;
            }

            $trackingToken = 'm'.strtolower(Str::random(18));
            $trackedUrl = $guardrails['track_clicks']
                ? rtrim($storeInfo['api_base'], '/').'/api/v1/public/m/'.$trackingToken
                : $storeInfo['store_url'];

            $personalizedBody = $this->interpolate(
                (string) $campaign->message_body,
                [
                    'customer_name' => $recipient['name'],
                    'store_name' => $storeInfo['store_name'],
                    'store_url' => $trackedUrl,
                    'coupon_code' => $couponCode !== '' ? $couponCode : 'WELCOME',
                    'points_balance' => (string) $recipient['loyalty_points'],
                ],
            );

            if ($guardrails['auto_append_optout'] && $channel !== 'email' && ! str_contains(strtolower($personalizedBody), 'stop')) {
                $personalizedBody .= "\nReply STOP to opt out.";
            }

            $personalizedSubject = $this->interpolate(
                (string) ($campaign->subject ?: $campaign->name),
                [
                    'customer_name' => $recipient['name'],
                    'store_name' => $storeInfo['store_name'],
                    'store_url' => $trackedUrl,
                    'coupon_code' => $couponCode !== '' ? $couponCode : 'WELCOME',
                    'points_balance' => (string) $recipient['loyalty_points'],
                ],
            );

            $result = $this->sendSingle(
                $tenantId,
                $channel,
                $contact,
                $personalizedBody,
                $personalizedSubject,
                [
                    'store_id' => $storeInfo['store_id'],
                    'reference_id' => $campaignId,
                    'dlt_template_id' => $dltTemplateId,
                ],
            );

            $ok = ($result['status'] ?? '') === 'sent';
            if ($ok) {
                $sent++;
            } else {
                $failed++;
            }

            DB::table('marketing_campaign_recipients')->insert([
                'id' => (string) Str::uuid7(),
                'tenant_id' => $tenantId,
                'campaign_id' => $campaignId,
                'customer_id' => $recipient['customer_id'],
                'recipient_name' => $recipient['name'],
                'channel' => $channel,
                'destination' => $contact,
                'status' => $ok ? 'sent' : 'failed',
                'error_message' => $ok ? null : Str::limit((string) ($result['detail'] ?? 'Delivery rejected by provider'), 240, ''),
                'tracking_token' => $trackingToken,
                'sent_at' => $ok ? now() : null,
                'clicked_at' => null,
                'converted_order_id' => null,
                'revenue_paise' => 0,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }

        $status = $sent > 0
            ? ($failed > 0 ? 'partial' : 'sent')
            : 'failed';

        $existingMetrics = is_string($campaign->metrics) ? (json_decode($campaign->metrics, true) ?: []) : [];
        $metrics = [
            'delivered' => (int) ($existingMetrics['delivered'] ?? 0) + $sent,
            'failed' => (int) ($existingMetrics['failed'] ?? 0) + $failed,
            'skipped_cap' => (int) ($existingMetrics['skipped_cap'] ?? 0) + $skipped,
            'clicks' => (int) ($existingMetrics['clicks'] ?? 0),
            'conversions' => (int) ($existingMetrics['conversions'] ?? 0),
            'estimated_revenue_paise' => (int) ($existingMetrics['estimated_revenue_paise'] ?? 0),
        ];

        DB::table('marketing_campaigns')
            ->where('id', $campaignId)
            ->where('tenant_id', $tenantId)
            ->update([
                'status' => $status,
                'target_count' => count($audience),
                'sent_count' => (int) $campaign->sent_count + $sent,
                'failed_count' => (int) $campaign->failed_count + $failed,
                'sent_at' => $sent > 0 ? now() : $campaign->sent_at,
                'metrics' => json_encode($metrics),
                'updated_at' => now(),
            ]);

        return [
            'sent' => $sent,
            'failed' => $failed,
            'skipped' => $skipped,
            'target_count' => count($audience),
            'status' => $status,
        ];
    }

    /**
     * Send a single message through TenantNotificationService with proper HTML email & DLT support.
     *
     * @param  array{store_id?: ?string, reference_id?: ?string, dlt_template_id?: string}  $opts
     * @return array{status: string, detail: string}
     */
    public function sendSingle(
        string $tenantId,
        string $channel,
        string $contact,
        string $body,
        string $subject,
        array $opts = []
    ): array {
        try {
            if ($channel === 'sms') {
                return $this->notifier->sendSms($tenantId, $contact, $body, array_filter([
                    'event_key' => 'marketing.sms',
                    'store_id' => $opts['store_id'] ?? null,
                    'reference_id' => $opts['reference_id'] ?? null,
                    'dlt_template_id' => $opts['dlt_template_id'] ?? null,
                ], fn ($v) => $v !== null && $v !== ''));
            }

            if ($channel === 'email') {
                if (! filter_var($contact, FILTER_VALIDATE_EMAIL)) {
                    return ['status' => 'failed', 'detail' => 'Invalid email address.'];
                }
                $html = $this->prepareEmailHtml($body);

                return $this->notifier->sendEmail(
                    $tenantId,
                    $contact,
                    $subject !== '' ? $subject : 'Update from our store',
                    $html,
                    array_filter([
                        'event_key' => 'marketing.email',
                        'store_id' => $opts['store_id'] ?? null,
                        'reference_id' => $opts['reference_id'] ?? null,
                    ], fn ($v) => $v !== null && $v !== ''),
                );
            }

            if ($channel === 'whatsapp') {
                return $this->notifier->sendWhatsAppText($tenantId, $contact, $body, array_filter([
                    'event_key' => 'marketing.whatsapp',
                    'store_id' => $opts['store_id'] ?? null,
                    'reference_id' => $opts['reference_id'] ?? null,
                ], fn ($v) => $v !== null && $v !== ''));
            }

            return ['status' => 'failed', 'detail' => "Unsupported channel: {$channel}"];
        } catch (\Throwable $e) {
            return ['status' => 'failed', 'detail' => Str::limit($e->getMessage(), 220, '')];
        }
    }

    /**
     * Record a verified recipient click and return the safe tenant storefront redirect URL.
     */
    public function recordClick(string $trackingToken): ?string
    {
        return app(TenantContext::class)->withoutTenantScope(function () use ($trackingToken) {
            $rec = DB::table('marketing_campaign_recipients')
                ->where('tracking_token', $trackingToken)
                ->first();

            if (! $rec) {
                return null;
            }

            $firstClick = $rec->clicked_at === null;
            if ($firstClick) {
                DB::table('marketing_campaign_recipients')
                    ->where('id', $rec->id)
                    ->update([
                        'clicked_at' => now(),
                        'status' => $rec->status === 'converted' ? 'converted' : 'clicked',
                        'updated_at' => now(),
                    ]);

                $camp = DB::table('marketing_campaigns')->where('id', $rec->campaign_id)->first();
                if ($camp) {
                    $metrics = is_string($camp->metrics) ? (json_decode($camp->metrics, true) ?: []) : [];
                    $metrics['clicks'] = (int) ($metrics['clicks'] ?? 0) + 1;
                    DB::table('marketing_campaigns')->where('id', $camp->id)->update([
                        'metrics' => json_encode($metrics),
                        'updated_at' => now(),
                    ]);
                }
            }

            $storeInfo = $this->resolveStorefrontUrl((string) $rec->tenant_id);
            $url = $storeInfo['store_url'];
            $sep = str_contains($url, '?') ? '&' : '?';

            return $url.$sep.'utm_source=selfx_marketing&utm_medium='.urlencode((string) $rec->channel).'&utm_campaign='.urlencode((string) $rec->campaign_id);
        });
    }

    /**
     * Attribute a completed online order or POS sale back to a recent marketing campaign
     * via either (1) attached campaign coupon code OR (2) recipient click/send within attribution window.
     */
    public function attributeOrder(
        string $tenantId,
        string $orderId,
        ?string $customerPhone,
        ?string $couponCode,
        int $totalPaise
    ): void {
        if ($totalPaise <= 0) {
            return;
        }

        try {
            $guardrails = $this->getGuardrails($tenantId);
            $windowStart = now()->subDays((int) $guardrails['attribution_window_days']);
            $cleanCoupon = strtoupper(trim((string) ($couponCode ?? '')));
            $cleanPhone = preg_replace('/\D+/', '', (string) ($customerPhone ?? '')) ?? '';
            $phone10 = strlen($cleanPhone) >= 10 ? substr($cleanPhone, -10) : $cleanPhone;

            $recipient = null;

            // Priority 1: Direct coupon-code campaign attribution
            if ($cleanCoupon !== '') {
                $camp = DB::table('marketing_campaigns')
                    ->where('tenant_id', $tenantId)
                    ->whereRaw('UPPER(coupon_code) = ?', [$cleanCoupon])
                    ->whereIn('status', ['sent', 'partial'])
                    ->orderByDesc('sent_at')
                    ->first();

                if ($camp) {
                    if ($phone10 !== '') {
                        $recipient = DB::table('marketing_campaign_recipients')
                            ->where('tenant_id', $tenantId)
                            ->where('campaign_id', $camp->id)
                            ->where('destination', 'like', '%'.$phone10)
                            ->whereNull('converted_order_id')
                            ->orderByDesc('sent_at')
                            ->first();
                    }

                    // Even if shopper wasn't matched by phone (e.g. forwarded coupon), attribute revenue to campaign
                    if (! $recipient) {
                        $this->incrementCampaignConversion($camp->id, $totalPaise);

                        return;
                    }
                }
            }

            // Priority 2: Recent recipient click/send within attribution window
            if (! $recipient && $phone10 !== '') {
                $recipient = DB::table('marketing_campaign_recipients')
                    ->where('tenant_id', $tenantId)
                    ->where('destination', 'like', '%'.$phone10)
                    ->whereIn('status', ['clicked', 'sent'])
                    ->whereNull('converted_order_id')
                    ->where('sent_at', '>=', $windowStart)
                    ->orderByRaw('CASE WHEN clicked_at IS NOT NULL THEN 0 ELSE 1 END')
                    ->orderByDesc('sent_at')
                    ->first();
            }

            if ($recipient) {
                DB::table('marketing_campaign_recipients')
                    ->where('id', $recipient->id)
                    ->update([
                        'status' => 'converted',
                        'converted_order_id' => $orderId,
                        'revenue_paise' => $totalPaise,
                        'updated_at' => now(),
                    ]);
                $this->incrementCampaignConversion((string) $recipient->campaign_id, $totalPaise);
            }
        } catch (\Throwable) {
            // Attribution is non-blocking and must never break checkout.
        }
    }

    /**
     * Dispatch all due scheduled campaigns across active tenants (called by scheduler every minute).
     */
    public function runDueScheduledCampaigns(): int
    {
        return app(TenantContext::class)->withoutTenantScope(function () {
            $due = DB::table('marketing_campaigns')
                ->where('status', 'scheduled')
                ->whereNotNull('scheduled_at')
                ->where('scheduled_at', '<=', now())
                ->orderBy('scheduled_at')
                ->limit(50)
                ->get(['id', 'tenant_id']);

            $processed = 0;
            foreach ($due as $row) {
                $tId = (string) $row->tenant_id;
                // FLOW-35: Respect quiet hours for scheduled blasts
                if ($this->isWithinQuietHours($tId)) {
                    continue;
                }
                // FLOW-35: Atomic claim prevents overlapping cron runs from double-sending
                $claimed = DB::table('marketing_campaigns')
                    ->where('id', $row->id)
                    ->where('status', 'scheduled')
                    ->update(['status' => 'sending', 'updated_at' => now()]);
                if ($claimed !== 1) {
                    continue;
                }
                $this->dispatchCampaign($tId, (string) $row->id);
                $processed++;
            }

            return $processed;
        });
    }

    /**
     * Execute enabled Automated Lifecycle Triggers for a tenant (or all tenants when $tenantId is null).
     *
     * @return array{evaluated: int, sent: int}
     */
    public function runAutomations(?string $tenantId = null): array
    {
        return app(TenantContext::class)->withoutTenantScope(function () use ($tenantId) {
            $query = DB::table('marketing_automations')->where('is_enabled', true);
            if ($tenantId !== null) {
                $query->where('tenant_id', $tenantId);
            }
            $automations = $query->get();

            $evaluated = 0;
            $sentTotal = 0;

            foreach ($automations as $auto) {
                $tId = (string) $auto->tenant_id;
                // FLOW-35: Respect tenant quiet hours on automated lifecycle triggers
                if ($this->isWithinQuietHours($tId)) {
                    continue;
                }
                $storeInfo = $this->resolveStorefrontUrl($tId);
                $channel = (string) $auto->channel;
                $couponCode = trim((string) ($auto->coupon_code ?? ''));
                if ($couponCode === '' && ! empty($auto->coupon_id)) {
                    $couponCode = (string) (DB::table('coupons')->where('id', $auto->coupon_id)->value('code') ?? '');
                }

                $targets = [];
                if ($auto->trigger_key === 'welcome_new_customer') {
                    $recentCustomers = DB::table('customers')
                        ->where('tenant_id', $tId)
                        ->whereNull('deleted_at')
                        ->where('created_at', '>=', now()->subDays(2))
                        ->get(['id', 'name', 'phone_e164', 'email', 'loyalty_points']);

                    foreach ($recentCustomers as $c) {
                        $contact = $channel === 'email' ? $c->email : $c->phone_e164;
                        if ($contact) {
                            $targets[] = [
                                'customer_id' => (string) $c->id,
                                'name' => (string) ($c->name ?: 'Customer'),
                                'contact' => (string) $contact,
                                'points' => (int) ($c->loyalty_points ?? 0),
                                'ref_key' => 'welcome:'.$c->id,
                            ];
                        }
                    }
                } elseif ($auto->trigger_key === 'winback_30d') {
                    $days = max(7, (int) ($auto->inactivity_days ?: 30));
                    $inactive = $this->segments->resolveAudience($tId, 'inactive', $channel, [
                        'criteria' => 'inactive',
                        'inactive_days' => $days,
                    ]);
                    $bucket = now()->format('Y-m');
                    foreach ($inactive as $rec) {
                        $targets[] = [
                            'customer_id' => $rec['customer_id'],
                            'name' => $rec['name'],
                            'contact' => $rec['contact'],
                            'points' => $rec['loyalty_points'],
                            'ref_key' => 'winback:'.$bucket.':'.strtolower($rec['contact']),
                        ];
                    }
                } elseif ($auto->trigger_key === 'post_purchase_thank_you') {
                    $delayHours = max(0, (int) ($auto->delay_hours ?? 0));
                    $cutoff = now()->subHours($delayHours);
                    $orders = DB::table('orders')
                        ->where('tenant_id', $tId)
                        ->whereIn('status', ['completed', 'delivered'])
                        ->where('updated_at', '>=', now()->subDays(2))
                        ->where('updated_at', '<=', $cutoff)
                        ->get(['id', 'customer_id', 'customer_name', 'customer_phone', 'address_snapshot']);

                    $custIds = $orders->pluck('customer_id')->filter()->unique()->values()->all();
                    $custById = $custIds !== []
                        ? DB::table('customers')->where('tenant_id', $tId)->whereIn('id', $custIds)->get(['id', 'email', 'loyalty_points'])->keyBy('id')
                        : collect();

                    foreach ($orders as $o) {
                        $cust = ! empty($o->customer_id) ? $custById->get($o->customer_id) : null;
                        $contact = null;
                        if ($channel === 'email') {
                            $snap = is_string($o->address_snapshot ?? null)
                                ? (json_decode((string) $o->address_snapshot, true) ?: [])
                                : (is_array($o->address_snapshot ?? null) ? $o->address_snapshot : []);
                            $contact = trim((string) ($cust?->email ?? $snap['email'] ?? ''));
                        } else {
                            $contact = trim((string) ($o->customer_phone ?? ''));
                        }
                        if ($contact === '') {
                            continue;
                        }
                        $targets[] = [
                            'customer_id' => ! empty($o->customer_id) ? (string) $o->customer_id : null,
                            'name' => (string) ($o->customer_name ?: 'Customer'),
                            'contact' => $contact,
                            'points' => (int) ($cust?->loyalty_points ?? 0),
                            'ref_key' => 'order:'.$o->id,
                        ];
                    }
                }

                $autoSent = 0;
                foreach ($targets as $t) {
                    $evaluated++;
                    $alreadySent = DB::table('marketing_automation_logs')
                        ->where('tenant_id', $tId)
                        ->where('automation_id', $auto->id)
                        ->where('reference_key', $t['ref_key'])
                        ->exists();
                    if ($alreadySent) {
                        continue;
                    }

                    $body = $this->interpolate((string) $auto->message_body, [
                        'customer_name' => $t['name'],
                        'store_name' => $storeInfo['store_name'],
                        'store_url' => $storeInfo['store_url'],
                        'coupon_code' => $couponCode !== '' ? $couponCode : 'WELCOME',
                        'points_balance' => (string) $t['points'],
                    ]);
                    $subject = $this->interpolate((string) ($auto->subject ?: $auto->name), [
                        'customer_name' => $t['name'],
                        'store_name' => $storeInfo['store_name'],
                        'store_url' => $storeInfo['store_url'],
                        'coupon_code' => $couponCode !== '' ? $couponCode : 'WELCOME',
                        'points_balance' => (string) $t['points'],
                    ]);

                    $res = $this->sendSingle($tId, $channel, $t['contact'], $body, $subject, [
                        'store_id' => $storeInfo['store_id'],
                        'reference_id' => (string) $auto->id,
                    ]);

                    $ok = ($res['status'] ?? '') === 'sent';
                    DB::table('marketing_automation_logs')->insertOrIgnore([
                        'id' => (string) Str::uuid7(),
                        'tenant_id' => $tId,
                        'automation_id' => $auto->id,
                        'customer_id' => $t['customer_id'],
                        'destination' => $t['contact'],
                        'reference_key' => $t['ref_key'],
                        'status' => $ok ? 'sent' : 'failed',
                        'created_at' => now(),
                    ]);
                    if ($ok) {
                        $autoSent++;
                        $sentTotal++;
                    }
                }

                DB::table('marketing_automations')->where('id', $auto->id)->update([
                    'sent_count' => (int) $auto->sent_count + $autoSent,
                    'last_run_at' => now(),
                    'updated_at' => now(),
                ]);
            }

            return ['evaluated' => $evaluated, 'sent' => $sentTotal];
        });
    }

    /**
     * @param  array<string, string>  $vars
     */
    public function interpolate(string $template, array $vars): string
    {
        $search = [];
        $replace = [];
        foreach ($vars as $k => $v) {
            $search[] = '{{'.$k.'}}';
            $replace[] = $v;
            $search[] = '{{ '.$k.' }}';
            $replace[] = $v;
        }

        return str_replace($search, $replace, $template);
    }

    private function prepareEmailHtml(string $body): string
    {
        $trimmed = trim($body);
        $looksHtml = (bool) preg_match('/<\s*(p|div|table|h1|h2|h3|br|a|strong|b|ul|li|span|img)\b/i', $trimmed);
        if ($looksHtml) {
            // Strip dangerous script/iframe/style event handlers while preserving responsive HTML formatting
            $clean = preg_replace('/<\s*(script|iframe|object|embed|form)\b[^>]*>.*?<\s*\/\s*\1\s*>/is', '', $trimmed) ?? $trimmed;
            $clean = preg_replace('/\son[a-z]+\s*=\s*(?:"[^"]*"|\'[^\']*\'|[^\s>]+)/i', '', $clean) ?? $clean;

            return '<div style="font-family:Plus Jakarta Sans,Inter,sans-serif;font-size:14px;line-height:1.6;color:#0f172a;">'.$clean.'</div>';
        }

        return '<div style="font-family:Plus Jakarta Sans,Inter,sans-serif;font-size:14px;line-height:1.6;color:#0f172a;">'
            .nl2br(htmlspecialchars($trimmed, ENT_QUOTES, 'UTF-8')).'</div>';
    }

    private function incrementCampaignConversion(string $campaignId, int $revenuePaise): void
    {
        $camp = DB::table('marketing_campaigns')->where('id', $campaignId)->first();
        if (! $camp) {
            return;
        }
        $metrics = is_string($camp->metrics) ? (json_decode($camp->metrics, true) ?: []) : [];
        $metrics['conversions'] = (int) ($metrics['conversions'] ?? 0) + 1;
        $metrics['estimated_revenue_paise'] = (int) ($metrics['estimated_revenue_paise'] ?? 0) + $revenuePaise;
        DB::table('marketing_campaigns')->where('id', $campaignId)->update([
            'metrics' => json_encode($metrics),
            'updated_at' => now(),
        ]);
    }
}
