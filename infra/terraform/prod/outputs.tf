output "prod_postgres_endpoint" {
  value = module.production.postgres_endpoint
}

output "prod_redis_endpoint" {
  value = module.production.redis_primary_endpoint
}

output "prod_assets_bucket" {
  value = module.production.assets_bucket_name
}

output "prod_secrets_arn" {
  value = module.production.app_secrets_arn
}
