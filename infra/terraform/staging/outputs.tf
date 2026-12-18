output "staging_postgres_endpoint" {
  value = module.staging.postgres_endpoint
}

output "staging_redis_endpoint" {
  value = module.staging.redis_primary_endpoint
}

output "staging_assets_bucket" {
  value = module.staging.assets_bucket_name
}

output "staging_secrets_arn" {
  value = module.staging.app_secrets_arn
}
