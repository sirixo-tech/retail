#!/usr/bin/env bash
# Sirixo Retail - AlmaLinux 8/9 Automated Production Environment Setup
# Installs PHP 8.3 (with phpredis & libsodium), Node.js 22 LTS, pnpm, PM2, Composer, Nginx, PostgreSQL client & Configures SELinux
set -euo pipefail

echo "=========================================================="
echo " Starting Sirixo Retail Environment Setup for AlmaLinux "
echo "=========================================================="

# 1. Update system
echo "--> Updating system packages..."
sudo dnf update -y

# 2. Install EPEL and Remi repositories for PHP 8.3
echo "--> Setting up EPEL & Remi Repositories..."
sudo dnf install -y epel-release
RHEL_VERSION=$(rpm -E %rhel)
sudo dnf install -y "https://rpms.remirepo.net/enterprise/remi-release-${RHEL_VERSION}.rpm" || true

# 3. Enable PHP 8.3 module
echo "--> Enabling PHP 8.3 Remi Module..."
sudo dnf module reset php -y || true
sudo dnf module enable php:remi-8.3 -y || true

# 4. Install PHP 8.3 and all required extensions (including php-pecl-redis & php-sodium)
echo "--> Installing / Upgrading to PHP 8.3 and extensions..."
sudo dnf install -y php php-fpm php-cli php-common php-pgsql php-sqlite3 \
    php-curl php-mbstring php-xml php-zip php-bcmath php-intl php-gd \
    php-opcache php-process php-pecl-redis php-sodium \
    postgresql git curl unzip --allowerasing

# Install Nginx only if neither nginx nor sw-nginx (Plesk) is installed
if ! rpm -q nginx &>/dev/null && ! rpm -q sw-nginx &>/dev/null; then
    sudo dnf install -y nginx
fi

# 5. Install Composer
echo "--> Installing Composer..."
if ! command -v composer &> /dev/null; then
    curl -sS https://getcomposer.org/installer | php
    sudo mv composer.phar /usr/local/bin/composer
fi

# 6. Install Node.js 22 LTS & pnpm & PM2
echo "--> Installing Node.js 22 LTS, pnpm, and PM2..."
if ! command -v node &> /dev/null || [[ "$(node -v | sed 's/^v//' | cut -d. -f1)" -lt 22 ]]; then
    curl -fsSL https://rpm.nodesource.com/setup_22.x | sudo bash -
    sudo dnf install -y nodejs
fi
sudo npm install -g pnpm pm2

# 7. Configure SELinux to allow Nginx reverse proxy connections (Critical on AlmaLinux)
echo "--> Configuring SELinux boolean permissions..."
sudo setsebool -P httpd_can_network_connect 1 || true
sudo setsebool -P httpd_can_network_relay 1 || true

# 8. Configure Firewall for HTTP (80) and HTTPS (443)
echo "--> Configuring Firewall..."
if command -v firewall-cmd &> /dev/null; then
    sudo firewall-cmd --permanent --add-service=http || true
    sudo firewall-cmd --permanent --add-service=https || true
    sudo firewall-cmd --reload || true
fi

# 9. Configure PHP upload & execution limits for large app installer uploads
echo "--> Writing /etc/php.d/99-selfx-uploads.ini..."
sudo tee /etc/php.d/99-selfx-uploads.ini > /dev/null <<'EOF'
upload_max_filesize = 512M
post_max_size = 520M
memory_limit = 512M
max_execution_time = 300
max_input_time = 300
EOF
sudo chmod 644 /etc/php.d/99-selfx-uploads.ini

# 10. Install Logrotate configuration for Laravel, Horizon & Scheduler logs (OPS-14)
if [[ -f "$(dirname "$0")/logrotate-selfx.conf" ]]; then
    echo "--> Installing /etc/logrotate.d/selfx..."
    sudo cp "$(dirname "$0")/logrotate-selfx.conf" /etc/logrotate.d/selfx
    sudo chmod 644 /etc/logrotate.d/selfx
fi

# 11. Enable & Start Services
echo "--> Enabling and starting Nginx & PHP-FPM..."
sudo systemctl enable --now nginx 2>/dev/null || sudo systemctl enable --now sw-nginx 2>/dev/null || true
sudo systemctl enable --now php-fpm || true
sudo systemctl restart php-fpm || true

echo "=========================================================="
echo " AlmaLinux Environment Setup Completed Successfully! "
echo "=========================================================="
