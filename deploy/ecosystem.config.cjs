/**
 * SelfX Retail Production PM2 Ecosystem Config (W6.2)
 *
 * IMPORTANT:
 * - Laravel backend is served strictly by Nginx -> PHP-FPM 8.3 (NEVER `php artisan serve`!).
 * - Queue workers & scheduler run under systemd/supervisord by default.
 *   Set `PM2_MANAGE_QUEUE=true` on PM2-managed hosts to also run `selfx-queue` via PM2.
 *   `--timeout=600` stays strictly below `config/queue.php` `retry_after=660`, and `--queue=`
 *   includes `notifications` alongside `high`, `default`, and `emails`.
 * - PM2 manages the Next.js Node.js apps in cluster/zero-downtime reload mode from
 *   the atomic `/var/www/retail/current` release symlink.
 */
const CURRENT_ROOT = process.env.RELEASE_ROOT || '/var/www/retail/current';
const INTERNAL_API_URL = process.env.INTERNAL_API_URL || 'http://127.0.0.1:8080';
const INTERNAL_STOREFRONT_URL = process.env.INTERNAL_STOREFRONT_URL || 'http://127.0.0.1:3003';
const QUEUE_WORKER_ARGS = 'queue:work --queue=high,default,notifications,emails --sleep=3 --tries=3 --timeout=600 --max-time=3600';

const queueWorker = {
  name: 'selfx-queue',
  cwd: `${CURRENT_ROOT}/backend`,
  script: 'artisan',
  interpreter: 'php',
  args: QUEUE_WORKER_ARGS,
  instances: 1,
  exec_mode: 'fork',
  autorestart: true,
  watch: false,
  max_memory_restart: '512M',
  kill_timeout: 30000,
  env: {
    APP_ENV: 'production',
  },
};

module.exports = {
  QUEUE_WORKER_ARGS,
  queueWorker,
  apps: [
    ...(process.env.PM2_MANAGE_QUEUE === 'true' ? [queueWorker] : []),
    {
      name: 'selfx-superadmin',
      cwd: `${CURRENT_ROOT}/frontend/apps/admin`,
      script: 'node_modules/next/dist/bin/next',
      args: 'start -p 3001 -H 127.0.0.1',
      instances: 1,
      exec_mode: 'fork',
      autorestart: true,
      watch: false,
      max_memory_restart: '1G',
      kill_timeout: 5000,
      env: {
        NODE_ENV: 'production',
        PORT: 3001,
        INTERNAL_API_URL,
      },
    },
    {
      name: 'selfx-console',
      cwd: `${CURRENT_ROOT}/frontend/apps/console`,
      script: 'node_modules/next/dist/bin/next',
      args: 'start -p 3002 -H 127.0.0.1',
      instances: 2,
      exec_mode: 'cluster',
      autorestart: true,
      watch: false,
      max_memory_restart: '1500M',
      kill_timeout: 5000,
      env: {
        NODE_ENV: 'production',
        PORT: 3002,
        INTERNAL_API_URL,
        INTERNAL_STOREFRONT_URL,
      },
    },
    {
      name: 'selfx-storefront',
      cwd: `${CURRENT_ROOT}/frontend/apps/storefront`,
      script: 'node_modules/next/dist/bin/next',
      args: 'start -p 3003 -H 127.0.0.1',
      instances: 2,
      exec_mode: 'cluster',
      autorestart: true,
      watch: false,
      max_memory_restart: '1500M',
      kill_timeout: 5000,
      env: {
        NODE_ENV: 'production',
        PORT: 3003,
        INTERNAL_API_URL,
      },
    },
  ],
};
