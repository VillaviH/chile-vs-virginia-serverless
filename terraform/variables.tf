variable "aws_profile" {
  description = "Perfil local de AWS CLI. No se escriben credenciales en el repositorio."
  type        = string
  default     = "hvillavicencio"
}

variable "expected_account_id" {
  description = "Cuenta esperada para evitar despliegues accidentales. Definirla en terraform.tfvars local."
  type        = string
  default     = null
}

variable "chile_region" {
  type    = string
  default = "sa-west-1"
}

variable "virginia_region" {
  type    = string
  default = "us-east-1"
}

variable "name_prefix" {
  description = "Prefijo corto para los recursos de la demo."
  type        = string
  default     = "chile-virginia-demo"
}

variable "lambda_memory_mb" {
  type    = number
  default = 512

  validation {
    condition     = var.lambda_memory_mb >= 128 && var.lambda_memory_mb <= 10240
    error_message = "La memoria debe estar entre 128 y 10240 MB."
  }
}

variable "work_units" {
  description = "Iteraciones SHA-256 fijas de /work. No se aceptan valores desde Internet."
  type        = number
  default     = 100000

  validation {
    condition     = var.work_units >= 1 && var.work_units <= 1000000
    error_message = "work_units debe estar entre 1 y 1000000."
  }
}

variable "log_retention_days" {
  type    = number
  default = 7
}

variable "cors_allowed_origin" {
  description = "Origen del dashboard. El wildcard es aceptable para esta demo pública sin credenciales; el throttling limita el costo."
  type        = string
  default     = "*"
}
