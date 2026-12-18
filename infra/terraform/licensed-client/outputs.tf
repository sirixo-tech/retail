output "client_postgres_endpoint" {
  value = module.client_stack.postgres_endpoint
}

output "client_redis_endpoint" {
  value = module.client_stack.redis_primary_endpoint
}

output "client_assets_bucket" {
  value = module.client_stack.assets_bucket_name
}

output "client_secrets_arn" {
  value = module.client_stack.app_secrets_arn
}
