<?php

use Illuminate\Support\Str;

return [

    /*
    |--------------------------------------------------------------------------
    | Horizon Domain & Path
    |--------------------------------------------------------------------------
    */

    'domain' => env('HORIZON_DOMAIN'),

    'path' => env('HORIZON_PATH', 'horizon'),

    /*
    |--------------------------------------------------------------------------
    | Horizon Redis Connection
    |--------------------------------------------------------------------------
    */

    'use' => env('REDIS_CONNECTION', 'default'),

    /*
    |--------------------------------------------------------------------------
    | Horizon Redis Prefix
    |--------------------------------------------------------------------------
    */

    'prefix' => env(
        'HORIZON_PREFIX',
        Str::slug((string) env('APP_NAME', 'selfx'), '_').'_horizon:'
    ),

    /*
    |--------------------------------------------------------------------------
    | Horizon Route Middleware
    |--------------------------------------------------------------------------
    */

    'middleware' => ['web'],

    /*
    |--------------------------------------------------------------------------
    | Queue Wait Time Thresholds (seconds)
    |--------------------------------------------------------------------------
    */

    'waits' => [
        'redis:printing' => 15,
        'redis:notifications' => 30,
        'redis:default' => 60,
        'redis:webhooks' => 60,
        'redis:fleet' => 30,
        'redis:imports' => 300,
    ],

    /*
    |--------------------------------------------------------------------------
    | Job Trimming Times (minutes)
    |--------------------------------------------------------------------------
    */

    'trim' => [
        'recent' => 60,
        'pending' => 60,
        'completed' => 60,
        'recent_failed' => 10080,
        'failed' => 10080,
        'monitored' => 10080,
    ],

    /*
    |--------------------------------------------------------------------------
    | Silenced Jobs
    |--------------------------------------------------------------------------
    */

    'silenced' => [],

    /*
    |--------------------------------------------------------------------------
    | Metrics
    |--------------------------------------------------------------------------
    */

    'metrics' => [
        'trim_snapshots' => [
            'job' => 24,
            'queue' => 24,
        ],
    ],

    /*
    |--------------------------------------------------------------------------
    | Fast Termination
    |--------------------------------------------------------------------------
    */

    'fast_termination' => false,

    /*
    |--------------------------------------------------------------------------
    | Memory Limit (MB)
    |--------------------------------------------------------------------------
    */

    'memory_limit' => (int) env('HORIZON_MEMORY_LIMIT', 128),

    /*
    |--------------------------------------------------------------------------
    | Queue Worker Defaults
    |--------------------------------------------------------------------------
    */

    'defaults' => [
        'supervisor-realtime' => [
            'connection' => 'redis',
            'queue' => ['printing', 'notifications'],
            'balance' => 'auto',
            'autoScalingStrategy' => 'time',
            'maxProcesses' => 6,
            'minProcesses' => 2,
            'maxTime' => 0,
            'maxJobs' => 0,
            'memory' => 128,
            'tries' => 3,
            'backoff' => [3, 15, 60],
            'timeout' => 60,
            'nice' => 0,
        ],

        'supervisor-default' => [
            'connection' => 'redis',
            'queue' => ['default', 'webhooks', 'fleet'],
            'balance' => 'auto',
            'autoScalingStrategy' => 'time',
            'maxProcesses' => 10,
            'minProcesses' => 2,
            'maxTime' => 0,
            'maxJobs' => 0,
            'memory' => 256,
            'tries' => 3,
            'backoff' => [10, 60, 300],
            'timeout' => 120,
            'nice' => 0,
        ],

        'supervisor-imports' => [
            'connection' => 'redis',
            'queue' => ['imports'],
            'balance' => 'simple',
            'maxProcesses' => 4,
            'minProcesses' => 1,
            'maxTime' => 0,
            'maxJobs' => 0,
            'memory' => 512,
            'tries' => 2,
            'backoff' => [30, 120],
            'timeout' => 600,
            'nice' => 5,
        ],
    ],

    /*
    |--------------------------------------------------------------------------
    | Environment Supervisor Overrides
    |--------------------------------------------------------------------------
    */

    'env' => env('APP_ENV', 'production'),

    'environments' => [
        'production' => [
            'supervisor-realtime' => [
                'minProcesses' => 2,
                'maxProcesses' => 8,
                'balanceMaxShift' => 2,
                'balanceCooldown' => 3,
            ],
            'supervisor-default' => [
                'minProcesses' => 2,
                'maxProcesses' => 12,
                'balanceMaxShift' => 2,
                'balanceCooldown' => 3,
            ],
            'supervisor-imports' => [
                'minProcesses' => 1,
                'maxProcesses' => 4,
                'memory' => 512,
                'timeout' => 600,
            ],
        ],

        'staging' => [
            'supervisor-realtime' => [
                'minProcesses' => 1,
                'maxProcesses' => 4,
            ],
            'supervisor-default' => [
                'minProcesses' => 1,
                'maxProcesses' => 4,
            ],
            'supervisor-imports' => [
                'minProcesses' => 1,
                'maxProcesses' => 2,
                'memory' => 512,
                'timeout' => 600,
            ],
        ],

        'local' => [
            'supervisor-realtime' => [
                'minProcesses' => 1,
                'maxProcesses' => 2,
            ],
            'supervisor-default' => [
                'minProcesses' => 1,
                'maxProcesses' => 3,
            ],
            'supervisor-imports' => [
                'minProcesses' => 1,
                'maxProcesses' => 1,
                'memory' => 512,
                'timeout' => 600,
            ],
        ],
    ],

];
