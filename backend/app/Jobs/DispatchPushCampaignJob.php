<?php

namespace App\Jobs;

use App\Modules\Platform\Http\Controllers\PlatformPushController;
use App\Modules\Platform\Services\FcmHttpV1Service;
use App\Support\Tenancy\TenantContext;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Bus\Dispatchable;
use Illuminate\Queue\InteractsWithQueue;
use Illuminate\Queue\SerializesModels;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Throwable;

class DispatchPushCampaignJob implements ShouldQueue
{
    use Dispatchable, InteractsWithQueue, Queueable, SerializesModels;

    public int $tries = 3;

    /** @var list<int> */
    public array $backoff = [15, 60, 180];

    public int $timeout = 180;

    public function __construct(public string $campaignId)
    {
        $this->onQueue('notifications');
    }

    public function handle(FcmHttpV1Service $fcm): void
    {
        app(TenantContext::class)->withoutTenantScope(function () use ($fcm): void {
            $campaign = DB::table('push_campaigns')->where('id', $this->campaignId)->first();
            if (! $campaign) {
                return;
            }

            $settings = DB::table('platform_push_settings')->first();
            $saRaw = PlatformPushController::decryptServiceAccount($settings?->service_account_json);
            $sa = $saRaw ? json_decode($saRaw, true) : null;

            $query = DB::table('push_device_tokens')->where('is_active', true);
            if (! empty($campaign->target_platform)) {
                $query->where('platform', $campaign->target_platform);
            }
            $tokens = $query->orderBy('id')->get(['id', 'token', 'topics']);

            $topic = trim((string) ($campaign->target_topic ?? 'all'));
            $eligible = $tokens->filter(function (object $row) use ($topic): bool {
                if ($topic === '' || $topic === 'all') {
                    return true;
                }
                $topics = is_string($row->topics) ? json_decode($row->topics, true) : [];

                return is_array($topics) && (in_array($topic, $topics, true) || in_array('all', $topics, true));
            })->values();

            if ($eligible->isEmpty()) {
                DB::table('push_campaigns')->where('id', $campaign->id)->update([
                    'status' => 'sent',
                    'sent_count' => 0,
                    'failed_count' => 0,
                    'sent_at' => now(),
                    'updated_at' => now(),
                ]);

                return;
            }

            if (! is_array($sa) || empty($sa['project_id']) || empty($sa['private_key'])) {
                DB::table('push_campaigns')->where('id', $campaign->id)->update([
                    'status' => 'failed',
                    'sent_count' => 0,
                    'failed_count' => $eligible->count(),
                    'updated_at' => now(),
                ]);

                return;
            }

            $sent = 0;
            $failed = 0;
            $staleIds = [];

            foreach ($eligible as $device) {
                $res = $fcm->sendToToken(
                    serviceAccount: $sa,
                    deviceToken: (string) $device->token,
                    title: (string) $campaign->title,
                    body: (string) $campaign->body,
                    data: ['campaign_id' => (string) $campaign->id, 'topic' => $topic],
                );
                if ($res['ok']) {
                    $sent++;
                } else {
                    $failed++;
                    if (! empty($res['unregistered'])) {
                        $staleIds[] = $device->id;
                    }
                }
            }

            if ($staleIds !== []) {
                DB::table('push_device_tokens')
                    ->whereIn('id', $staleIds)
                    ->update(['is_active' => false, 'updated_at' => now()]);
            }

            DB::table('push_campaigns')->where('id', $campaign->id)->update([
                'status' => $sent > 0 ? 'sent' : 'failed',
                'sent_count' => $sent,
                'failed_count' => $failed,
                'sent_at' => now(),
                'updated_at' => now(),
            ]);
        });
    }

    public function failed(Throwable $e): void
    {
        Log::error('[DispatchPushCampaignJob] failed', [
            'campaign_id' => $this->campaignId,
            'error' => $e->getMessage(),
        ]);
        try {
            app(TenantContext::class)->withoutTenantScope(function (): void {
                DB::table('push_campaigns')->where('id', $this->campaignId)->update([
                    'status' => 'failed',
                    'updated_at' => now(),
                ]);
            });
        } catch (Throwable) {
        }
    }
}
