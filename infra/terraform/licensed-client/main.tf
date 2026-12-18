terraform {
  required_version = ">= 1.7.0"
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 5.60"
    }
  }
}

provider "aws" {
  region = var.aws_region
}

module "client_stack" {
  source = "../modules/retail-env"

  project_slug                = "licensed-${var.client_slug}"
  environment                 = "prod"
  vpc_cidr                    = var.vpc_cidr
  availability_zones          = var.availability_zones
  private_subnet_cidrs        = var.private_subnet_cidrs
  db_instance_class           = var.db_instance_class
  db_allocated_storage_gb     = var.db_allocated_storage_gb
  db_max_allocated_storage_gb = var.db_max_allocated_storage_gb
  db_multi_az                 = var.db_multi_az
  db_backup_retention_days    = 14
  db_name                     = replace(var.client_slug, "-", "_")
  db_username                 = "retail_admin"
  redis_node_type             = var.redis_node_type
  redis_multi_az              = var.db_multi_az
  deletion_protection         = true
}

resource "aws_ssm_parameter" "deployment_mode" {
  name  = "/licensed/${var.client_slug}/APP_DEPLOYMENT_MODE"
  type  = "String"
  value = "licensed"
}

resource "aws_ssm_parameter" "primary_domain" {
  name  = "/licensed/${var.client_slug}/BRAND_PRIMARY_DOMAIN"
  type  = "String"
  value = var.primary_domain
}

resource "aws_ssm_parameter" "release_channel" {
  name  = "/licensed/${var.client_slug}/APP_RELEASE_CHANNEL"
  type  = "String"
  value = var.release_channel
}
