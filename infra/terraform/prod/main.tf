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

module "production" {
  source = "../modules/retail-env"

  project_slug                = "selfx-retail"
  environment                 = "prod"
  vpc_cidr                    = "10.30.0.0/16"
  availability_zones          = ["ap-south-1a", "ap-south-1b"]
  private_subnet_cidrs        = ["10.30.1.0/24", "10.30.2.0/24"]
  db_instance_class           = "db.t4g.medium"
  db_allocated_storage_gb     = 50
  db_max_allocated_storage_gb = 500
  db_multi_az                 = true
  db_backup_retention_days    = 14
  db_name                     = "selfx_prod"
  redis_node_type             = "cache.t4g.small"
  redis_multi_az              = true
  deletion_protection         = true
}
