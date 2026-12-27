locals {
  common_tags = {
    Project   = "chile-vs-virginia-serverless"
    ManagedBy = "Terraform"
    Purpose   = "community-builder-demo"
  }
}

provider "aws" {
  alias               = "chile"
  region              = var.chile_region
  profile             = var.aws_profile
  allowed_account_ids = var.expected_account_id == null ? null : [var.expected_account_id]

  # La región se lanzó en diciembre de 2026 y algunas versiones del proveedor
  # todavía no la incluyen en su validación interna.
  skip_region_validation = true

  default_tags {
    tags = local.common_tags
  }
}

provider "aws" {
  alias               = "virginia"
  region              = var.virginia_region
  profile             = var.aws_profile
  allowed_account_ids = var.expected_account_id == null ? null : [var.expected_account_id]

  default_tags {
    tags = local.common_tags
  }
}

data "archive_file" "lambda" {
  type        = "zip"
  source_dir  = "${path.module}/../lambda/dist"
  output_path = "${path.module}/lambda.zip"
}

module "chile" {
  source = "./modules/regional-service"

  providers = {
    aws = aws.chile
  }

  name_prefix         = var.name_prefix
  region_key          = "chile"
  region              = var.chile_region
  lambda_zip          = data.archive_file.lambda.output_path
  lambda_source_hash  = data.archive_file.lambda.output_base64sha256
  lambda_memory_mb    = var.lambda_memory_mb
  work_units          = var.work_units
  log_retention_days  = var.log_retention_days
  cors_allowed_origin = var.cors_allowed_origin
}

module "virginia" {
  source = "./modules/regional-service"

  providers = {
    aws = aws.virginia
  }

  name_prefix         = var.name_prefix
  region_key          = "virginia"
  region              = var.virginia_region
  lambda_zip          = data.archive_file.lambda.output_path
  lambda_source_hash  = data.archive_file.lambda.output_base64sha256
  lambda_memory_mb    = var.lambda_memory_mb
  work_units          = var.work_units
  log_retention_days  = var.log_retention_days
  cors_allowed_origin = var.cors_allowed_origin
}
