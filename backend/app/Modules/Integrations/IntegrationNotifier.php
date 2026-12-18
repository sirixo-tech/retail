<?php

namespace App\Modules\Integrations;

use App\Modules\Tenancy\Models\Store;
use App\Support\SafeHttpClient;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Str;

class IntegrationNotifier
{
    public function orderPlaced(Store $store, string $number, int $totalPaise, string $customer, string $phone): void
    {
        $text = $store->name.' order '.$number.' · ₹'.number_format($totalPaise / 100, 2).' · '.$customer.' · '.$phone;
        $this->emit($store, 'order_placed', 'order.placed', $text, [
            'number' => $number,
            'total_paise' => $totalPaise,
            'customer' => $customer,
            'phone' => $phone,
        ]);
    }

    public function paymentCaptured(Store $store, string $number, int $totalPaise): void
    {
        $text = $store->name.' payment received for '.$number.' · ₹'.number_format($totalPaise / 100, 2);
        $this->emit($store, 'order_status_changed', 'payment.captured', $text, [
            'number' => $number,
            'total_paise' => $totalPaise,
        ]);
    }

    public function deliveryChanged(Store $store, string $number, string $status): void
    {
        $text = $store->name.' order '.$number.' is now '.$status;
        $this->emit($store, 'order_status_changed', 'order.status', $text, [
            'number' => $number,
            'status' => $status,
        ]);
    }

    public function posSaleCompleted(Store $store, string $number, int $totalPaise): void
    {
        $text = $store->name.' POS sale '.$number.' · ₹'.number_format($totalPaise / 100, 2);
        $this->emit($store, 'pos_sale_completed', 'pos.sale', $text, [
            'number' => $number,
            'total_paise' => $totalPaise,
        ]);
    }

    /** @param  array<string, mixed>  $payload */
    private function emit(Store $store, string $eventKey, string $eventName, string $text, array $payload): void
    {
        $bundle = is_array($store->settings['integrations'] ?? null) ? $store->settings['integrations'] : [];
        $payload = array_merge($payload, [
            'event' => $eventName,
            'store_id' => $store->id,
            'store_name' => $store->name,
            'sent_at' => now()->toIso8601String(),
        ]);

        $telegram = $bundle['telegram'] ?? null;
        if ($this->allows($telegram, $eventKey)) {
            $secret = $this->secret($telegram);
            $fields = is_array($telegram['fields'] ?? null) ? $telegram['fields'] : [];
            $chatId = (string) (($secret['chat_id'] ?? '') !== '' ? $secret['chat_id'] : ($fields['chat_id'] ?? ''));
            if (($secret['bot_token'] ?? '') !== '' && $chatId !== '') {
                $body = ['chat_id' => $chatId, 'text' => $text];
                $threadId = $fields['message_thread_id'] ?? $fields['thread_id'] ?? null;
                if (! empty($threadId)) {
                    $body['message_thread_id'] = (int) $threadId;
                }
                $response = Http::timeout(8)->post('https://api.telegram.org/bot'.$secret['bot_token'].'/sendMessage', $body);
                $this->log($store->tenant_id, $store->id, 'telegram', $eventName, $response->successful() ? 'ok' : 'error', $response->successful() ? 'Sent '.$eventName.' to Telegram.' : 'Telegram refused the message.', 'outbound');
            }
        }

        $whatsapp = $bundle['whatsapp'] ?? null;
        if ($this->allows($whatsapp, $eventKey)) {
            $secret = $this->secret($whatsapp);
            $fields = is_array($whatsapp['fields'] ?? null) ? $whatsapp['fields'] : [];
            $to = preg_replace('/\D+/', '', (string) ($fields['notify_phone'] ?? ''));
            if (($secret['access_token'] ?? '') !== '' && ($fields['phone_number_id'] ?? '') !== '' && $to !== '') {
                $message = ! empty($fields['template_name'])
                    ? [
                        'messaging_product' => 'whatsapp',
                        'to' => $to,
                        'type' => 'template',
                        'template' => [
                            'name' => $fields['template_name'],
                            'language' => ['code' => $fields['template_language'] ?? 'en'],
                            'components' => [[
                                'type' => 'body',
                                'parameters' => [['type' => 'text', 'text' => $text]],
                            ]],
                        ],
                    ]
                    : [
                        'messaging_product' => 'whatsapp',
                        'to' => $to,
                        'type' => 'text',
                        'text' => ['body' => $text],
                    ];
                $response = Http::timeout(8)->withToken($secret['access_token'])->post(
                    'https://graph.facebook.com/v21.0/'.$fields['phone_number_id'].'/messages',
                    $message,
                );
                $this->log($store->tenant_id, $store->id, 'whatsapp', $eventName, $response->successful() ? 'ok' : 'error', $response->successful() ? 'Sent '.$eventName.' on WhatsApp.' : 'WhatsApp refused the message. Use an approved template name if plain text is blocked.', 'outbound');
            }
        }

        $hooks = $bundle['webhooks'] ?? null;
        if ($this->allows($hooks, $eventKey)) {
            $fields = is_array($hooks['fields'] ?? null) ? $hooks['fields'] : [];
            $secret = $this->secret($hooks);
            $url = (string) ($fields['url'] ?? '');
            if ($url !== '') {
                try {
                    SafeHttpClient::assertSafeUrl($url);
                } catch (\InvalidArgumentException $e) {
                    $this->log($store->tenant_id, $store->id, 'webhooks', $eventName, 'error', 'Blocked unsafe webhook URL: '.$e->getMessage(), 'outbound');
                    $url = '';
                }
            }
            if ($url !== '') {
                $body = (string) json_encode($payload);
                $signature = hash_hmac('sha256', $body, (string) ($secret['signing_secret'] ?? ''));
                $headerName = trim((string) ($fields['header_name'] ?? 'X-SelfX-Signature')) ?: 'X-SelfX-Signature';
                $response = Http::withoutRedirecting()->timeout(8)->withHeaders([$headerName => $signature])->withBody($body, 'application/json')->post($url);
                $this->log($store->tenant_id, $store->id, 'webhooks', $eventName, $response->successful() ? 'ok' : 'error', $response->successful() ? 'Dispatched '.$eventName.'.' : 'Webhook endpoint returned '.$response->status().'.', 'outbound');
            }
        }

        $sheets = $bundle['google_sheets'] ?? null;
        if ($this->allows($sheets, $eventKey)) {
            $fields = is_array($sheets['fields'] ?? null) ? $sheets['fields'] : [];
            $secret = $this->secret($sheets);
            $token = $this->googleToken((string) (($secret['client_email'] ?? '') ?: ($fields['client_email'] ?? '')), (string) ($secret['private_key'] ?? ''));
            $sheetId = (string) ($fields['spreadsheet_id'] ?? '');
            if ($token !== '' && $sheetId !== '') {
                $range = rawurlencode((string) ($fields['tab'] ?? 'Orders').'!A1');
                $response = Http::timeout(8)->withToken($token)->post(
                    "https://sheets.googleapis.com/v4/spreadsheets/{$sheetId}/values/{$range}:append?valueInputOption=USER_ENTERED",
                    ['values' => [[now()->toDateTimeString(), $eventName, $payload['number'] ?? '', $payload['status'] ?? '', number_format(((int) ($payload['total_paise'] ?? 0)) / 100, 2), $text]]],
                );
                $this->log($store->tenant_id, $store->id, 'google_sheets', $eventName, $response->successful() ? 'ok' : 'error', $response->successful() ? 'Appended '.$eventName.' to the sheet.' : 'Google Sheets refused the row.', 'outbound');
            }
        }
    }

    private function allows(mixed $record, string $eventKey): bool
    {
        if (! is_array($record) || ($record['status'] ?? '') !== 'connected') {
            return false;
        }
        $events = $record['events'] ?? null;
        if (! is_array($events) || ! array_key_exists($eventKey, $events)) {
            return true;
        }

        return $events[$eventKey] !== false;
    }

    /** @param  array<string, mixed>  $record */
    private function secret(array $record): array
    {
        $raw = (string) ($record['secret'] ?? '');
        if ($raw === '') {
            return [];
        }
        try {
            $decoded = json_decode(decrypt($raw), true);
        } catch (\Throwable) {
            return [];
        }

        return is_array($decoded) ? $decoded : [];
    }

    public function googleToken(string $email, string $privateKey): string
    {
        if ($email === '' || $privateKey === '') {
            return '';
        }
        $privateKey = str_replace('\n', "\n", $privateKey);
        $now = time();
        $header = rtrim(strtr(base64_encode((string) json_encode(['alg' => 'RS256', 'typ' => 'JWT'])), '+/', '-_'), '=');
        $claim = rtrim(strtr(base64_encode((string) json_encode([
            'iss' => $email,
            'scope' => 'https://www.googleapis.com/auth/spreadsheets',
            'aud' => 'https://oauth2.googleapis.com/token',
            'iat' => $now,
            'exp' => $now + 3600,
        ])), '+/', '-_'), '=');
        $unsigned = $header.'.'.$claim;
        if (! @openssl_sign($unsigned, $signature, $privateKey, OPENSSL_ALGO_SHA256)) {
            return '';
        }
        $jwt = $unsigned.'.'.rtrim(strtr(base64_encode($signature), '+/', '-_'), '=');
        $response = Http::asForm()->timeout(8)->post('https://oauth2.googleapis.com/token', [
            'grant_type' => 'urn:ietf:params:oauth:grant-type:jwt-bearer',
            'assertion' => $jwt,
        ]);

        return (string) $response->json('access_token');
    }

    public function log(
        string $tenantId,
        string $storeId,
        string $provider,
        string $action,
        string $status,
        string $message,
        string $direction = 'outbound'
    ): void {
        DB::table('integration_logs')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenantId,
            'store_id' => $storeId,
            'provider' => $provider,
            'action' => $action,
            'direction' => $direction,
            'status' => $status,
            'message' => $message,
            'created_at' => now(),
        ]);
    }
}
