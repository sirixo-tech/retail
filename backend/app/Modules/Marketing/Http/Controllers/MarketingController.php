<?php

declare(strict_types=1);

namespace App\Modules\Marketing\Http\Controllers;

use App\Modules\Integrations\Support\TenantIntegrationStore;
use App\Modules\Marketing\Jobs\DispatchMarketingCampaignJob;
use App\Modules\Marketing\Services\MarketingDispatchService;
use App\Modules\Marketing\Services\SegmentAudienceResolver;
use App\Support\ApiResponse;
use App\Support\AuditLog;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\RedirectResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

class MarketingController
{
    public function __construct(
        private SegmentAudienceResolver $segments,
        private MarketingDispatchService $dispatch,
    ) {}

    /**
     * GET /api/v1/marketing/overview
     * Accurate KPI stats, sent_at 6-month trend, channel readiness, automations & recent campaigns.
     */
    public function dashboard(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $this->segments->ensureDefaults($tenantId);

        $campaigns = DB::table('marketing_campaigns')
            ->where('tenant_id', $tenantId)
            ->get();

        $totalCampaigns = $campaigns->count();
        $totalSent = (int) $campaigns->sum('sent_count');
        $totalFailed = (int) $campaigns->sum('failed_count');
        $totalAttempted = $totalSent + $totalFailed;
        $deliveryRatePct = $totalAttempted > 0 ? round(($totalSent / $totalAttempted) * 100, 1) : 0.0;

        $whatsappSent = (int) $campaigns->where('channel', 'whatsapp')->sum('sent_count');
        $smsSent = (int) $campaigns->where('channel', 'sms')->sum('sent_count');
        $emailSent = (int) $campaigns->where('channel', 'email')->sum('sent_count');

        $totalClicks = 0;
        $totalConversions = 0;
        $totalRevenuePaise = 0;
        foreach ($campaigns as $c) {
            $m = is_string($c->metrics) ? (json_decode($c->metrics, true) ?: []) : [];
            $totalClicks += (int) ($m['clicks'] ?? 0);
            $totalConversions += (int) ($m['conversions'] ?? 0);
            $totalRevenuePaise += (int) ($m['estimated_revenue_paise'] ?? 0);
        }

        $totalCustomers = DB::table('customers')->where('tenant_id', $tenantId)->whereNull('deleted_at')->count();
        $onlineBuyers = DB::table('orders')->where('tenant_id', $tenantId)->distinct('customer_phone')->count('customer_phone');
        $totalAudience = max($totalCustomers, $onlineBuyers);

        // Last 6 months bucketed strictly by sent_at (falling back to created_at only if sent_at is null)
        $months = [];
        for ($i = 5; $i >= 0; $i--) {
            $monthDate = Carbon::now()->subMonths($i);
            $monthKey = $monthDate->format('M Y');
            $mStart = $monthDate->copy()->startOfMonth();
            $mEnd = $monthDate->copy()->endOfMonth();

            $mCampaigns = $campaigns->filter(function ($c) use ($mStart, $mEnd) {
                if ((int) $c->sent_count <= 0) {
                    return false;
                }
                $ts = Carbon::parse((string) ($c->sent_at ?? $c->created_at));

                return $ts->between($mStart, $mEnd);
            });

            $months[] = [
                'month' => $monthKey,
                'sms' => (int) $mCampaigns->where('channel', 'sms')->sum('sent_count'),
                'email' => (int) $mCampaigns->where('channel', 'email')->sum('sent_count'),
                'whatsapp' => (int) $mCampaigns->where('channel', 'whatsapp')->sum('sent_count'),
            ];
        }

        $byStatus = [
            'sent' => $campaigns->whereIn('status', ['sent', 'partial'])->count(),
            'scheduled' => $campaigns->where('status', 'scheduled')->count(),
            'draft' => $campaigns->where('status', 'draft')->count(),
            'failed' => $campaigns->where('status', 'failed')->count(),
        ];

        $recent = DB::table('marketing_campaigns')
            ->where('tenant_id', $tenantId)
            ->orderByDesc('created_at')
            ->limit(10)
            ->get()
            ->map(function ($row) {
                $row->metrics = $row->metrics ? json_decode((string) $row->metrics, true) : null;

                return $row;
            });

        $automations = DB::table('marketing_automations')
            ->where('tenant_id', $tenantId)
            ->orderBy('created_at')
            ->get();

        $channels = TenantIntegrationStore::channelStatus($tenantId);

        return ApiResponse::ok([
            'stats' => [
                'total_campaigns' => $totalCampaigns,
                'total_messages_sent' => $totalSent,
                'total_emails_sent' => $emailSent,
                'total_whatsapp_sent' => $whatsappSent,
                'total_sms_sent' => $smsSent,
                'failed_messages' => $totalFailed,
                'delivery_rate_pct' => $deliveryRatePct,
                'total_clicks' => $totalClicks,
                'total_conversions' => $totalConversions,
                'attributed_revenue_paise' => $totalRevenuePaise,
                'total_audience_reach' => $totalAudience,
                'online_customers_count' => $onlineBuyers,
            ],
            'chart_data' => $months,
            'campaigns_by_status' => $byStatus,
            'recent_campaigns' => $recent,
            'automations' => $automations,
            'channels' => $channels,
        ]);
    }

    /**
     * GET /api/v1/marketing/campaigns
     */
    public function campaigns(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $this->segments->ensureDefaults($tenantId);

        $channel = $request->query('channel');
        $status = $request->query('status');
        $search = $request->query('search');

        $query = DB::table('marketing_campaigns')
            ->where('tenant_id', $tenantId)
            ->orderByDesc('created_at');

        if ($channel && in_array($channel, ['whatsapp', 'sms', 'email'], true)) {
            $query->where('channel', $channel);
        }

        if ($status && in_array($status, ['draft', 'scheduled', 'sent', 'partial', 'failed'], true)) {
            if ($status === 'sent') {
                $query->whereIn('status', ['sent', 'partial']);
            } else {
                $query->where('status', $status);
            }
        }

        if ($search) {
            $query->whereRaw('LOWER(name) LIKE ?', ['%'.strtolower((string) $search).'%']);
        }

        $items = $query->get()->map(function ($row) {
            $row->metrics = $row->metrics ? json_decode((string) $row->metrics, true) : null;

            return $row;
        });

        return ApiResponse::ok($items);
    }

    /**
     * POST /api/v1/marketing/campaigns
     */
    public function storeCampaign(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $this->segments->ensureDefaults($tenantId);

        $data = $request->validate([
            'name' => ['required', 'string', 'max:160'],
            'channel' => ['required', 'string', 'in:whatsapp,sms,email'],
            'target_segment' => ['required', 'string', 'max:120'],
            'subject' => ['nullable', 'string', 'max:200'],
            'message_body' => ['required', 'string'],
            'template_id' => ['nullable', 'uuid'],
            'coupon_id' => ['nullable', 'uuid'],
            'coupon_code' => ['nullable', 'string', 'max:40'],
            'dlt_template_id' => ['nullable', 'string', 'max:80'],
            'scheduled_at' => ['nullable', 'date'],
            'send_now' => ['nullable', 'boolean'],
        ]);

        $channel = (string) $data['channel'];
        $segment = (string) $data['target_segment'];
        $audience = $this->segments->resolveAudience($tenantId, $segment, $channel);

        $couponId = ! empty($data['coupon_id']) ? (string) $data['coupon_id'] : null;
        $couponCode = strtoupper(trim((string) ($data['coupon_code'] ?? '')));
        if ($couponId !== null && $couponCode === '') {
            $couponCode = (string) (DB::table('coupons')->where('tenant_id', $tenantId)->where('id', $couponId)->value('code') ?? '');
        }

        $sendNow = ! empty($data['send_now']);
        $status = ! empty($data['scheduled_at']) ? 'scheduled' : 'draft';
        $id = (string) Str::uuid7();
        $now = now();

        $metrics = [
            'delivered' => 0,
            'failed' => 0,
            'clicks' => 0,
            'conversions' => 0,
            'estimated_revenue_paise' => 0,
        ];

        DB::table('marketing_campaigns')->insert([
            'id' => $id,
            'tenant_id' => $tenantId,
            'name' => trim($data['name']),
            'channel' => $channel,
            'target_segment' => $segment,
            'target_count' => count($audience),
            'sent_count' => 0,
            'failed_count' => 0,
            'status' => $status,
            'subject' => $data['subject'] ?? null,
            'message_body' => $data['message_body'],
            'template_id' => $data['template_id'] ?? null,
            'coupon_id' => $couponId,
            'coupon_code' => $couponCode !== '' ? $couponCode : null,
            'dlt_template_id' => ! empty($data['dlt_template_id']) ? trim((string) $data['dlt_template_id']) : null,
            'scheduled_at' => ! empty($data['scheduled_at']) ? Carbon::parse($data['scheduled_at']) : null,
            'queued_at' => $sendNow ? $now : null,
            'sent_at' => null,
            'metrics' => json_encode($metrics),
            'created_at' => $now,
            'updated_at' => $now,
        ]);

        AuditLog::write($tenantId, $request->user()?->id, 'marketing.campaign_created', $data['name']);

        $dispatchSummary = null;
        if ($sendNow) {
            if (config('queue.default') === 'sync') {
                $dispatchSummary = $this->dispatch->dispatchCampaign($tenantId, $id);
            } else {
                DispatchMarketingCampaignJob::dispatch($tenantId, $id);
                $dispatchSummary = ['queued' => true, 'target_count' => count($audience)];
            }
        }

        $campaign = DB::table('marketing_campaigns')->where('id', $id)->first();
        $campaign->metrics = $campaign->metrics ? json_decode((string) $campaign->metrics, true) : null;
        $campaign->dispatch_summary = $dispatchSummary;

        return ApiResponse::ok($campaign, 201);
    }

    /**
     * PUT /api/v1/marketing/campaigns/{id}
     */
    public function updateCampaign(Request $request, string $id): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $existing = DB::table('marketing_campaigns')->where('id', $id)->where('tenant_id', $tenantId)->first();
        if (! $existing) {
            return ApiResponse::error('resource.not_found', 'Campaign not found.', 404);
        }
        if (in_array($existing->status, ['sent', 'partial'], true)) {
            return ApiResponse::error('validation.failed', 'Already dispatched campaigns cannot be edited.', 422);
        }

        $data = $request->validate([
            'name' => ['sometimes', 'required', 'string', 'max:160'],
            'channel' => ['sometimes', 'required', 'string', 'in:whatsapp,sms,email'],
            'target_segment' => ['sometimes', 'required', 'string', 'max:120'],
            'subject' => ['nullable', 'string', 'max:200'],
            'message_body' => ['sometimes', 'required', 'string'],
            'template_id' => ['nullable', 'uuid'],
            'coupon_id' => ['nullable', 'uuid'],
            'coupon_code' => ['nullable', 'string', 'max:40'],
            'dlt_template_id' => ['nullable', 'string', 'max:80'],
            'scheduled_at' => ['nullable', 'date'],
        ]);

        $channel = (string) ($data['channel'] ?? $existing->channel);
        $segment = (string) ($data['target_segment'] ?? $existing->target_segment);
        $audience = $this->segments->resolveAudience($tenantId, $segment, $channel);

        $updates = [
            'name' => trim((string) ($data['name'] ?? $existing->name)),
            'channel' => $channel,
            'target_segment' => $segment,
            'target_count' => count($audience),
            'subject' => array_key_exists('subject', $data) ? $data['subject'] : $existing->subject,
            'message_body' => (string) ($data['message_body'] ?? $existing->message_body),
            'template_id' => array_key_exists('template_id', $data) ? $data['template_id'] : $existing->template_id,
            'coupon_id' => array_key_exists('coupon_id', $data) ? $data['coupon_id'] : $existing->coupon_id,
            'coupon_code' => array_key_exists('coupon_code', $data) ? (strtoupper(trim((string) $data['coupon_code'])) ?: null) : $existing->coupon_code,
            'dlt_template_id' => array_key_exists('dlt_template_id', $data) ? ($data['dlt_template_id'] ? trim((string) $data['dlt_template_id']) : null) : $existing->dlt_template_id,
            'updated_at' => now(),
        ];

        if (array_key_exists('scheduled_at', $data)) {
            $updates['scheduled_at'] = ! empty($data['scheduled_at']) ? Carbon::parse($data['scheduled_at']) : null;
            $updates['status'] = ! empty($data['scheduled_at']) ? 'scheduled' : 'draft';
        }

        DB::table('marketing_campaigns')->where('id', $id)->where('tenant_id', $tenantId)->update($updates);
        $updated = DB::table('marketing_campaigns')->where('id', $id)->first();
        $updated->metrics = $updated->metrics ? json_decode((string) $updated->metrics, true) : null;

        return ApiResponse::ok($updated);
    }

    /**
     * DELETE /api/v1/marketing/campaigns/{id}
     */
    public function deleteCampaign(Request $request, string $id): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        DB::table('marketing_campaign_recipients')->where('tenant_id', $tenantId)->where('campaign_id', $id)->delete();
        $deleted = DB::table('marketing_campaigns')->where('id', $id)->where('tenant_id', $tenantId)->delete();
        if (! $deleted) {
            return ApiResponse::error('resource.not_found', 'Campaign not found.', 404);
        }
        AuditLog::write($tenantId, $request->user()?->id, 'marketing.campaign_deleted', $id);

        return ApiResponse::ok(['deleted' => true]);
    }

    /**
     * POST /api/v1/marketing/campaigns/{id}/dispatch
     */
    public function dispatchCampaign(Request $request, string $id): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');

        $campaign = DB::table('marketing_campaigns')
            ->where('id', $id)
            ->where('tenant_id', $tenantId)
            ->first();

        if (! $campaign) {
            return ApiResponse::error('resource.not_found', 'Campaign not found.', 404);
        }

        $result = $this->dispatch->dispatchCampaign($tenantId, $id);

        if ($result['sent'] < 1) {
            return ApiResponse::error(
                'marketing.not_sent',
                $result['target_count'] === 0
                    ? 'No eligible customers matched this segment for '.strtoupper((string) $campaign->channel).'.'
                    : 'Campaign was not sent. Check your '.strtoupper((string) $campaign->channel).' integration under Integrations.',
                422,
            );
        }

        AuditLog::write($tenantId, $request->user()?->id, 'marketing.campaign_dispatched', (string) $campaign->name, $result);

        $fresh = DB::table('marketing_campaigns')->where('id', $id)->first();

        return ApiResponse::ok([
            'id' => $id,
            'status' => $result['status'],
            'sent_count' => $result['sent'],
            'failed_count' => $result['failed'],
            'skipped_cap' => $result['skipped'],
            'target_count' => $result['target_count'],
            'metrics' => $fresh && $fresh->metrics ? json_decode((string) $fresh->metrics, true) : null,
        ]);
    }

    /**
     * GET /api/v1/marketing/campaigns/{id}/recipients
     */
    public function campaignRecipients(Request $request, string $id): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $rows = DB::table('marketing_campaign_recipients')
            ->where('tenant_id', $tenantId)
            ->where('campaign_id', $id)
            ->orderByDesc('created_at')
            ->limit(200)
            ->get();

        return ApiResponse::ok($rows);
    }

    /**
     * POST /api/v1/marketing/campaigns/test-send
     */
    public function testSend(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');

        $data = $request->validate([
            'channel' => ['required', 'string', 'in:whatsapp,sms,email'],
            'recipient' => ['required', 'string', 'max:120'],
            'message_body' => ['required', 'string'],
            'subject' => ['nullable', 'string', 'max:200'],
            'coupon_code' => ['nullable', 'string', 'max:40'],
            'dlt_template_id' => ['nullable', 'string', 'max:80'],
        ]);

        $storeInfo = $this->dispatch->resolveStorefrontUrl($tenantId);
        $personalized = $this->dispatch->interpolate((string) $data['message_body'], [
            'customer_name' => 'Valued Customer',
            'store_name' => $storeInfo['store_name'],
            'store_url' => $storeInfo['store_url'],
            'coupon_code' => strtoupper(trim((string) ($data['coupon_code'] ?? ''))) ?: 'WELCOME10',
            'points_balance' => '250',
        ]);

        $res = $this->dispatch->sendSingle(
            $tenantId,
            (string) $data['channel'],
            trim((string) $data['recipient']),
            $personalized,
            (string) ($data['subject'] ?? 'Test Broadcast'),
            [
                'store_id' => $storeInfo['store_id'],
                'dlt_template_id' => (string) ($data['dlt_template_id'] ?? ''),
            ],
        );

        $sent = ($res['status'] ?? '') === 'sent';

        return ApiResponse::ok([
            'sent' => $sent,
            'channel' => $data['channel'],
            'recipient' => $data['recipient'],
            'preview_text' => $personalized,
            'message' => $sent
                ? "Test {$data['channel']} message dispatched to {$data['recipient']}."
                : (string) ($res['detail'] ?? 'Test message could not be sent.'),
        ]);
    }

    /**
     * GET /api/v1/marketing/segments
     */
    public function segments(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $this->segments->ensureDefaults($tenantId);

        $rows = DB::table('marketing_segments')
            ->where('tenant_id', $tenantId)
            ->orderBy('created_at')
            ->get()
            ->map(function ($seg) use ($tenantId) {
                $rules = $seg->rules ? json_decode((string) $seg->rules, true) : [];
                $audience = $this->segments->resolveAudience(
                    $tenantId,
                    (string) $seg->name,
                    'any',
                    is_array($rules) ? $rules : [],
                );
                $seg->estimated_count = count($audience);
                $seg->rules = is_array($rules) ? $rules : [];

                return $seg;
            });

        return ApiResponse::ok($rows);
    }

    /**
     * POST /api/v1/marketing/segments
     */
    public function storeSegment(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');

        $data = $request->validate([
            'name' => ['required', 'string', 'max:120'],
            'description' => ['nullable', 'string', 'max:255'],
            'rules' => ['nullable', 'array'],
        ]);

        $rules = is_array($data['rules'] ?? null) ? $data['rules'] : ['criteria' => 'all_customers'];
        $audience = $this->segments->resolveAudience($tenantId, (string) $data['name'], 'any', $rules);
        $id = (string) Str::uuid7();
        $now = now();

        DB::table('marketing_segments')->insert([
            'id' => $id,
            'tenant_id' => $tenantId,
            'name' => trim($data['name']),
            'description' => $data['description'] ?? null,
            'rules' => json_encode($rules),
            'estimated_count' => count($audience),
            'created_at' => $now,
            'updated_at' => $now,
        ]);

        return ApiResponse::ok(['id' => $id, 'estimated_count' => count($audience), 'created' => true], 201);
    }

    /**
     * PUT /api/v1/marketing/segments/{id}
     */
    public function updateSegment(Request $request, string $id): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $existing = DB::table('marketing_segments')->where('id', $id)->where('tenant_id', $tenantId)->first();
        if (! $existing) {
            return ApiResponse::error('resource.not_found', 'Segment not found.', 404);
        }

        $data = $request->validate([
            'name' => ['sometimes', 'required', 'string', 'max:120'],
            'description' => ['nullable', 'string', 'max:255'],
            'rules' => ['nullable', 'array'],
        ]);

        $name = trim((string) ($data['name'] ?? $existing->name));
        $rules = array_key_exists('rules', $data) && is_array($data['rules'])
            ? $data['rules']
            : ($existing->rules ? json_decode((string) $existing->rules, true) : []);
        $audience = $this->segments->resolveAudience($tenantId, $name, 'any', is_array($rules) ? $rules : []);

        DB::table('marketing_segments')->where('id', $id)->where('tenant_id', $tenantId)->update([
            'name' => $name,
            'description' => array_key_exists('description', $data) ? $data['description'] : $existing->description,
            'rules' => json_encode($rules),
            'estimated_count' => count($audience),
            'updated_at' => now(),
        ]);

        return ApiResponse::ok(['id' => $id, 'estimated_count' => count($audience), 'updated' => true]);
    }

    /**
     * DELETE /api/v1/marketing/segments/{id}
     */
    public function deleteSegment(Request $request, string $id): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $deleted = DB::table('marketing_segments')->where('id', $id)->where('tenant_id', $tenantId)->delete();
        if (! $deleted) {
            return ApiResponse::error('resource.not_found', 'Segment not found.', 404);
        }

        return ApiResponse::ok(['deleted' => true]);
    }

    /**
     * GET /api/v1/marketing/segments/{id}/preview
     */
    public function previewSegment(Request $request, string $id): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $seg = DB::table('marketing_segments')->where('id', $id)->where('tenant_id', $tenantId)->first();
        if (! $seg) {
            return ApiResponse::error('resource.not_found', 'Segment not found.', 404);
        }

        $channel = (string) $request->query('channel', 'any');
        $rules = $seg->rules ? json_decode((string) $seg->rules, true) : [];
        $audience = $this->segments->resolveAudience($tenantId, (string) $seg->name, $channel, is_array($rules) ? $rules : []);

        return ApiResponse::ok([
            'segment_id' => $id,
            'name' => $seg->name,
            'total' => count($audience),
            'sample' => array_slice($audience, 0, 50),
        ]);
    }

    /**
     * GET /api/v1/marketing/templates
     */
    public function templates(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $channel = $request->query('channel');

        $query = DB::table('marketing_templates')
            ->where('tenant_id', $tenantId)
            ->where('is_active', true)
            ->orderByDesc('created_at');

        if ($channel && in_array($channel, ['whatsapp', 'sms', 'email'], true)) {
            $query->where('channel', $channel);
        }

        $rows = $query->get()->map(function ($row) {
            $row->variables = $row->variables ? json_decode((string) $row->variables, true) : [];
            $row->meta_payload = $row->meta_payload ? json_decode((string) $row->meta_payload, true) : null;

            return $row;
        });

        return ApiResponse::ok($rows);
    }

    /**
     * POST /api/v1/marketing/templates
     */
    public function storeTemplate(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');

        $data = $request->validate([
            'channel' => ['required', 'string', 'in:whatsapp,sms,email'],
            'name' => ['required', 'string', 'max:140'],
            'category' => ['nullable', 'string', 'max:40'],
            'subject' => ['nullable', 'string', 'max:200'],
            'content' => ['required', 'string'],
            'variables' => ['nullable', 'array'],
            'meta_payload' => ['nullable', 'array'],
        ]);

        $meta = is_array($data['meta_payload'] ?? null) ? $data['meta_payload'] : [];
        if ($data['channel'] === 'whatsapp' && ! isset($meta['meta_status'])) {
            $meta['meta_status'] = 'draft'; // Never fake APPROVED without Meta confirmation!
        }

        $id = (string) Str::uuid7();
        $now = now();

        DB::table('marketing_templates')->insert([
            'id' => $id,
            'tenant_id' => $tenantId,
            'channel' => $data['channel'],
            'name' => trim($data['name']),
            'category' => $data['category'] ?? 'promotional',
            'subject' => $data['subject'] ?? null,
            'content' => $data['content'],
            'variables' => json_encode($data['variables'] ?? ['customer_name', 'store_name', 'store_url', 'coupon_code']),
            'meta_payload' => $meta !== [] ? json_encode($meta) : null,
            'is_active' => true,
            'created_at' => $now,
            'updated_at' => $now,
        ]);

        return ApiResponse::ok(['id' => $id, 'created' => true], 201);
    }

    /**
     * PUT /api/v1/marketing/templates/{id}
     */
    public function updateTemplate(Request $request, string $id): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $existing = DB::table('marketing_templates')->where('id', $id)->where('tenant_id', $tenantId)->first();
        if (! $existing) {
            return ApiResponse::error('resource.not_found', 'Template not found.', 404);
        }

        $data = $request->validate([
            'name' => ['sometimes', 'required', 'string', 'max:140'],
            'category' => ['nullable', 'string', 'max:40'],
            'subject' => ['nullable', 'string', 'max:200'],
            'content' => ['sometimes', 'required', 'string'],
            'variables' => ['nullable', 'array'],
            'meta_payload' => ['nullable', 'array'],
        ]);

        DB::table('marketing_templates')->where('id', $id)->where('tenant_id', $tenantId)->update([
            'name' => trim((string) ($data['name'] ?? $existing->name)),
            'category' => array_key_exists('category', $data) ? ($data['category'] ?: 'promotional') : $existing->category,
            'subject' => array_key_exists('subject', $data) ? $data['subject'] : $existing->subject,
            'content' => (string) ($data['content'] ?? $existing->content),
            'variables' => array_key_exists('variables', $data) ? json_encode($data['variables'] ?? []) : $existing->variables,
            'meta_payload' => array_key_exists('meta_payload', $data) ? json_encode($data['meta_payload'] ?? []) : $existing->meta_payload,
            'updated_at' => now(),
        ]);

        return ApiResponse::ok(['id' => $id, 'updated' => true]);
    }

    public function deleteTemplate(Request $request, string $id): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');

        DB::table('marketing_templates')
            ->where('id', $id)
            ->where('tenant_id', $tenantId)
            ->delete();

        return ApiResponse::ok(['deleted' => true]);
    }

    /**
     * GET /api/v1/marketing/analytics?from=&to=&channel=
     * Full Marketing Attribution Analytics (Delivery, Clicks, CTR, Conversions, Attributed Revenue, Channel Breakdown).
     */
    public function analytics(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        try {
            $from = $request->query('from') ? Carbon::parse((string) $request->query('from'))->startOfDay() : now()->subDays(29)->startOfDay();
            $to = $request->query('to') ? Carbon::parse((string) $request->query('to'))->endOfDay() : now()->endOfDay();
        } catch (\Throwable) {
            return ApiResponse::error('validation.invalid_date', 'Invalid from or to date value.', 422);
        }
        if ($from->gt($to)) {
            return ApiResponse::error('validation.invalid_date', 'The from date must be on or before the to date.', 422);
        }
        // R2-M09: Cap analytics window to max 366 days so a malicious range (e.g. from=1900-01-01) cannot hang PHP
        if ($from->diffInDays($to) >= 366) {
            $from = $to->copy()->subDays(365)->startOfDay();
        }
        $channel = $request->query('channel');

        $campQuery = DB::table('marketing_campaigns')
            ->where('tenant_id', $tenantId)
            ->whereIn('status', ['sent', 'partial', 'failed'])
            ->where(function ($q) use ($from, $to): void {
                $q->whereBetween('sent_at', [$from, $to])
                    ->orWhere(function ($sub) use ($from, $to): void {
                        $sub->whereNull('sent_at')->whereBetween('created_at', [$from, $to]);
                    });
            });

        if ($channel && in_array($channel, ['whatsapp', 'sms', 'email'], true)) {
            $campQuery->where('channel', $channel);
        }

        $campaigns = $campQuery->orderByDesc('sent_at')->get();

        $totalSent = 0;
        $totalFailed = 0;
        $totalClicks = 0;
        $totalConversions = 0;
        $totalRevenuePaise = 0;

        $byChannel = [
            'whatsapp' => ['channel' => 'WhatsApp', 'key' => 'whatsapp', 'sent' => 0, 'failed' => 0, 'clicks' => 0, 'conversions' => 0, 'revenue_paise' => 0],
            'sms' => ['channel' => 'SMS', 'key' => 'sms', 'sent' => 0, 'failed' => 0, 'clicks' => 0, 'conversions' => 0, 'revenue_paise' => 0],
            'email' => ['channel' => 'Email', 'key' => 'email', 'sent' => 0, 'failed' => 0, 'clicks' => 0, 'conversions' => 0, 'revenue_paise' => 0],
        ];

        $rows = [];
        foreach ($campaigns as $c) {
            $m = is_string($c->metrics) ? (json_decode($c->metrics, true) ?: []) : [];
            $sent = (int) $c->sent_count;
            $failed = (int) $c->failed_count;
            $clicks = (int) ($m['clicks'] ?? 0);
            $convs = (int) ($m['conversions'] ?? 0);
            $rev = (int) ($m['estimated_revenue_paise'] ?? 0);

            $totalSent += $sent;
            $totalFailed += $failed;
            $totalClicks += $clicks;
            $totalConversions += $convs;
            $totalRevenuePaise += $rev;

            $ch = (string) $c->channel;
            if (isset($byChannel[$ch])) {
                $byChannel[$ch]['sent'] += $sent;
                $byChannel[$ch]['failed'] += $failed;
                $byChannel[$ch]['clicks'] += $clicks;
                $byChannel[$ch]['conversions'] += $convs;
                $byChannel[$ch]['revenue_paise'] += $rev;
            }

            $rows[] = [
                'id' => (string) $c->id,
                'name' => (string) $c->name,
                'channel' => $ch,
                'status' => (string) $c->status,
                'target_segment' => (string) $c->target_segment,
                'coupon_code' => $c->coupon_code,
                'sent_at' => $c->sent_at,
                'sent_count' => $sent,
                'failed_count' => $failed,
                'delivery_rate_pct' => ($sent + $failed) > 0 ? round(($sent / ($sent + $failed)) * 100, 1) : 0.0,
                'clicks' => $clicks,
                'ctr_pct' => $sent > 0 ? round(($clicks / $sent) * 100, 1) : 0.0,
                'conversions' => $convs,
                'conversion_rate_pct' => $sent > 0 ? round(($convs / $sent) * 100, 1) : 0.0,
                'revenue_paise' => $rev,
            ];
        }

        // Daily sends & revenue trend (bounded to 366 days max)
        $trend = [];
        $cursor = $from->copy();
        while ($cursor->lte($to) && count($trend) < 366) {
            $k = $cursor->format('Y-m-d');
            $trend[$k] = ['date' => $cursor->format('d M'), 'sent' => 0, 'clicks' => 0, 'conversions' => 0, 'revenue_rupees' => 0];
            $cursor->addDay();
        }

        $recRows = DB::table('marketing_campaign_recipients')
            ->where('tenant_id', $tenantId)
            ->whereBetween('created_at', [$from, $to])
            ->get(['status', 'sent_at', 'clicked_at', 'revenue_paise', 'created_at']);

        foreach ($recRows as $r) {
            $day = Carbon::parse((string) ($r->sent_at ?? $r->created_at))->format('Y-m-d');
            if (! isset($trend[$day])) {
                continue;
            }
            if (in_array($r->status, ['sent', 'clicked', 'converted'], true)) {
                $trend[$day]['sent']++;
            }
            if ($r->clicked_at !== null) {
                $trend[$day]['clicks']++;
            }
            if ($r->status === 'converted') {
                $trend[$day]['conversions']++;
                $trend[$day]['revenue_rupees'] += round(((int) $r->revenue_paise) / 100, 2);
            }
        }

        $attempted = $totalSent + $totalFailed;

        return ApiResponse::ok([
            'range' => ['from' => $from->toDateString(), 'to' => $to->toDateString()],
            'summary' => [
                'campaigns_count' => count($rows),
                'total_sent' => $totalSent,
                'total_failed' => $totalFailed,
                'delivery_rate_pct' => $attempted > 0 ? round(($totalSent / $attempted) * 100, 1) : 0.0,
                'total_clicks' => $totalClicks,
                'avg_ctr_pct' => $totalSent > 0 ? round(($totalClicks / $totalSent) * 100, 1) : 0.0,
                'total_conversions' => $totalConversions,
                'conversion_rate_pct' => $totalSent > 0 ? round(($totalConversions / $totalSent) * 100, 1) : 0.0,
                'total_revenue_paise' => $totalRevenuePaise,
            ],
            'channels' => array_values($byChannel),
            'trend' => array_values($trend),
            'campaigns' => $rows,
        ]);
    }

    /**
     * GET /api/v1/marketing/automations
     */
    public function automations(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $this->segments->ensureDefaults($tenantId);

        $rows = DB::table('marketing_automations')
            ->where('tenant_id', $tenantId)
            ->orderBy('created_at')
            ->get()
            ->map(function ($row) {
                $row->is_enabled = (bool) $row->is_enabled;

                return $row;
            });

        return ApiResponse::ok($rows);
    }

    /**
     * PUT /api/v1/marketing/automations/{triggerKey}
     */
    public function updateAutomation(Request $request, string $triggerKey): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $this->segments->ensureDefaults($tenantId);

        $existing = DB::table('marketing_automations')
            ->where('tenant_id', $tenantId)
            ->where('trigger_key', $triggerKey)
            ->first();
        if (! $existing) {
            return ApiResponse::error('resource.not_found', 'Lifecycle automation not found.', 404);
        }

        $data = $request->validate([
            'is_enabled' => ['required', 'boolean'],
            'channel' => ['required', 'in:whatsapp,sms,email'],
            'delay_hours' => ['nullable', 'integer', 'min:0', 'max:168'],
            'inactivity_days' => ['nullable', 'integer', 'min:7', 'max:365'],
            'coupon_id' => ['nullable', 'uuid'],
            'coupon_code' => ['nullable', 'string', 'max:40'],
            'subject' => ['nullable', 'string', 'max:200'],
            'message_body' => ['required', 'string'],
        ]);

        $couponCode = strtoupper(trim((string) ($data['coupon_code'] ?? '')));
        if (! empty($data['coupon_id']) && $couponCode === '') {
            $couponCode = (string) (DB::table('coupons')->where('tenant_id', $tenantId)->where('id', $data['coupon_id'])->value('code') ?? '');
        }

        DB::table('marketing_automations')->where('id', $existing->id)->update([
            'is_enabled' => (bool) $data['is_enabled'],
            'channel' => $data['channel'],
            'delay_hours' => (int) ($data['delay_hours'] ?? $existing->delay_hours),
            'inactivity_days' => (int) ($data['inactivity_days'] ?? $existing->inactivity_days),
            'coupon_id' => $data['coupon_id'] ?? null,
            'coupon_code' => $couponCode !== '' ? $couponCode : null,
            'subject' => $data['subject'] ?? $existing->subject,
            'message_body' => $data['message_body'],
            'updated_at' => now(),
        ]);

        AuditLog::write($tenantId, $request->user()?->id, 'marketing.automation_updated', $triggerKey, ['is_enabled' => (bool) $data['is_enabled']]);

        $updatedAuto = DB::table('marketing_automations')->where('id', $existing->id)->first();
        if ($updatedAuto) {
            $updatedAuto->is_enabled = (bool) $updatedAuto->is_enabled;
        }

        return ApiResponse::ok($updatedAuto);
    }

    /**
     * POST /api/v1/marketing/automations/run
     */
    public function runAutomations(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $result = $this->dispatch->runAutomations($tenantId);

        return ApiResponse::ok($result);
    }

    /**
     * GET /api/v1/marketing/settings
     * Returns real Marketing Guardrails + live Channel Integration status (no dead unencrypted credentials!).
     */
    public function settings(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $this->segments->ensureDefaults($tenantId);

        return ApiResponse::ok([
            'guardrails' => $this->dispatch->getGuardrails($tenantId),
            'channels' => TenantIntegrationStore::channelStatus($tenantId),
            'automations' => DB::table('marketing_automations')->where('tenant_id', $tenantId)->orderBy('created_at')->get(),
        ]);
    }

    /**
     * PUT /api/v1/marketing/settings
     * Persists real enforced Marketing Guardrails into tenants.settings['marketing_guardrails'].
     */
    public function updateSettings(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $data = $request->validate([
            'quiet_hours_enabled' => ['sometimes', 'boolean'],
            'quiet_hours_start' => ['sometimes', 'string', 'regex:/^\d{2}:\d{2}$/'],
            'quiet_hours_end' => ['sometimes', 'string', 'regex:/^\d{2}:\d{2}$/'],
            'daily_cap_per_customer' => ['sometimes', 'integer', 'min:1', 'max:50'],
            'auto_append_optout' => ['sometimes', 'boolean'],
            'track_clicks' => ['sometimes', 'boolean'],
            'attribution_window_days' => ['sometimes', 'integer', 'min:1', 'max:30'],
        ]);

        $tenant = DB::table('tenants')->where('id', $tenantId)->first();
        $settings = $tenant && $tenant->settings ? (json_decode((string) $tenant->settings, true) ?: []) : [];
        $current = $this->dispatch->getGuardrails($tenantId);
        $settings['marketing_guardrails'] = array_merge($current, $data);

        DB::table('tenants')->where('id', $tenantId)->update([
            'settings' => json_encode($settings),
            'updated_at' => now(),
        ]);

        AuditLog::write($tenantId, $request->user()?->id, 'marketing.settings_updated');

        return ApiResponse::ok([
            'guardrails' => $settings['marketing_guardrails'],
            'channels' => TenantIntegrationStore::channelStatus($tenantId),
        ]);
    }

    public function testConnection(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');

        $data = $request->validate([
            'channel' => ['required', 'string', 'in:whatsapp,sms,email'],
        ]);

        $channel = (string) $data['channel'];
        $status = TenantIntegrationStore::channelStatus($tenantId);
        $entry = $status[$channel] ?? ['configured' => false, 'connected' => false, 'missing_reason' => 'Not configured.'];

        return ApiResponse::ok([
            'connected' => (bool) ($entry['configured'] ?? false),
            'channel' => $channel,
            'status' => $entry['status'] ?? 'disconnected',
            'sender' => $entry['sender'] ?? null,
            'message' => ($entry['configured'] ?? false)
                ? ucfirst($channel).' integration is configured and ready for marketing campaigns.'
                : (string) ($entry['missing_reason'] ?? ucfirst($channel).' integration is not configured under Integrations.'),
        ]);
    }

    /**
     * GET /api/v1/public/m/{token}
     * Safe click-tracking redirector that records campaign clicks & redirects only to the tenant's real storefront URL.
     */
    public function trackClick(string $token): RedirectResponse|JsonResponse
    {
        $url = $this->dispatch->recordClick(trim($token));
        if (! $url) {
            return ApiResponse::error('resource.not_found', 'Tracking link not found.', 404);
        }

        return redirect()->away($url, 302);
    }
}
