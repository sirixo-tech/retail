<?php

return [
    'dir' => env('BACKUP_DIR', storage_path('app/backups')),
    'disk' => env('BACKUP_DISK', ''),
    'retention_days' => (int) env('BACKUP_RETENTION_DAYS', 30),
    'slack_webhook_url' => env('DEVOPS_SLACK_WEBHOOK_URL', ''),
];
