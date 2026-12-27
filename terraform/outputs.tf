output "endpoints" {
  description = "URLs base de las API regionales."
  value = {
    "sa-west-1" = module.chile.api_endpoint
    "us-east-1" = module.virginia.api_endpoint
  }
}

output "functions" {
  description = "Funciones Lambda equivalentes."
  value = {
    "sa-west-1" = module.chile.function_name
    "us-east-1" = module.virginia.function_name
  }
}

output "smoke_test_commands" {
  description = "Comandos para comprobar ambas regiones."
  value = {
    chile    = "curl -fsS '${module.chile.api_endpoint}/ping'"
    virginia = "curl -fsS '${module.virginia.api_endpoint}/ping'"
  }
}
