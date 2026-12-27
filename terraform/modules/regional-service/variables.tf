variable "name_prefix" {
  type = string
}

variable "region_key" {
  type = string
}

variable "region" {
  type = string
}

variable "lambda_zip" {
  type = string
}

variable "lambda_source_hash" {
  type = string
}

variable "lambda_memory_mb" {
  type = number
}

variable "work_units" {
  type = number
}

variable "log_retention_days" {
  type = number
}

variable "cors_allowed_origin" {
  type = string
}
