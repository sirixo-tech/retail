variable "aws_region" {
  type    = string
  default = "ap-south-1"
}

variable "client_slug" {
  type        = string
  description = "Short DNS-safe client identifier (e.g. acme-mart)"
}

variable "primary_domain" {
  type        = string
  description = "Client's own production domain (e.g. retail.acmemart.in)"
}

variable "release_channel" {
  type        = string
  default     = "stable"
  description = "Docker image release channel: stable or lts"
}

variable "vpc_cidr" {
  type    = string
  default = "10.40.0.0/16"
}

variable "availability_zones" {
  type    = list(string)
  default = ["ap-south-1a", "ap-south-1b"]
}

variable "private_subnet_cidrs" {
  type    = list(string)
  default = ["10.40.1.0/24", "10.40.2.0/24"]
}

variable "db_instance_class" {
  type    = string
  default = "db.t4g.small"
}

variable "db_allocated_storage_gb" {
  type    = number
  default = 30
}

variable "db_max_allocated_storage_gb" {
  type    = number
  default = 250
}

variable "db_multi_az" {
  type    = bool
  default = true
}

variable "redis_node_type" {
  type    = string
  default = "cache.t4g.micro"
}
