# SelfX Dedicated Licensed Edition — Client Provisioning Guide (W7.2)

This Terraform root module provisions a **100% physically isolated single-client AWS stack** (`APP_DEPLOYMENT_MODE=licensed`) from the same repository — zero Git forks, zero SaaS coupling.

## Provision a New Licensed Client

1. Issue an offline-verifiable Ed25519 license key on the SelfX Control Plane:
   ```bash
   php artisan license:issue \
     --client="Acme Mart Pvt Ltd" \
     --domain="retail.acmemart.in" \
     --stores=25 --warehouses=5 --terminals=60 \
     --modules="pos,inventory,storefront,delivery,customers,loyalty,khata,kiosk,multi_store,ai" \
     --days=365
   ```
2. Provision isolated RDS PostgreSQL 16 + ElastiCache Redis 7 + S3 + Secrets Manager:
   ```bash
   cd infra/terraform/licensed-client
   terraform init
   terraform apply \
     -var="client_slug=acme-mart" \
     -var="primary_domain=retail.acmemart.in" \
     -var="release_channel=stable"
   ```
3. (Optional) Migrate an existing SaaS tenant cleanly with 100% row-count & stock-ledger parity verification:
   ```bash
   # On SaaS:
   php artisan tenant:export-licensed acme-mart --output=/tmp/acme-mart-licensed.json
   # On Client Dedicated Stack:
   php artisan licensed:import /tmp/acme-mart-licensed.json
   ```
4. Build the client's white-label Flutter POS binary:
   ```bash
   bash pos_app/scripts/build_branded.sh \
     --brand-name="Acme Mart POS" \
     --api-url="https://retail.acmemart.in" \
     --primary-color="#1D4ED8"
   ```
