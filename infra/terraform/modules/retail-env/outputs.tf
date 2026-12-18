output "postgres_endpoint" {
  value = aws_db_instance.postgres.endpoint
}

output "postgres_secret_arn" {
  value = aws_db_instance.postgres.master_user_secret[0].secret_arn
}

output "redis_primary_endpoint" {
  value = aws_elasticache_replication_group.redis.primary_endpoint_address
}

output "assets_bucket_name" {
  value = aws_s3_bucket.assets.bucket
}

output "app_secrets_arn" {
  value = aws_secretsmanager_secret.app_env.arn
}
