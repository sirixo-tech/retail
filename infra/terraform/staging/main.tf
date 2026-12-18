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

module "staging" {
  source = "../modules/retail-env"

  project_slug                = "selfx-retail"
  environment                 = "staging"
  vpc_cidr                    = "10.20.0.0/16"
  availability_zones          = ["ap-south-1a", "ap-south-1b"]
  private_subnet_cidrs        = ["10.20.1.0/24", "10.20.2.0/24"]
  db_instance_class           = "db.t4g.micro"
  db_allocated_storage_gb     = 20
  db_max_allocated_storage_gb = 100
  db_multi_az                 = false
  db_backup_retention_days    = 7
  db_name                     = "selfx_staging"
  redis_node_type             = "cache.t4g.micro"
  redis_multi_az              = false
  deletion_protection         = false
}
