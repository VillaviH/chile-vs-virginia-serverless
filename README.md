# ¿Chile o Virginia? Que no decida el mapa por ti

**Latencia desde Ecuador y costos de una misma aplicación serverless en ambas regiones.**

[Demo en Amplify Gen 3](https://preview-xsp2--chile-vs-virginia-serverless.amplify.app) · [Artículo en Word](docs/articulo.docx)

Laboratorio reproducible para comparar AWS Chile (`sa-west-1`) y Norte de Virginia (`us-east-1`) con Terraform, API Gateway REST, Lambda arm64, DynamoDB y un dashboard estático publicado con Amplify Gen 3.

> La medición incluida es preliminar y proviene de una red en Ecuador. No representa a todo el país ni constituye una recomendación universal de región.

## Qué despliega

- La misma función Lambda y API Gateway REST regional en Chile y Virginia.
- `/ping`: respuesta mínima para medir HTTP.
- `/work`: carga SHA-256 fija para medir duración y estimar cómputo.
- `/db-read` y `/db-write`: escenario B con tablas DynamoDB On-Demand independientes, una por región, con la misma semilla y sin Global Tables.
- Diagrama de arquitectura en SVG/PNG para el artículo y el dashboard.
- Logs con retención de siete días.
- Throttling de 5 solicitudes/segundo por API, sin concurrencia reservada ni provisioned concurrency.
- Sonda Node.js que alterna regiones, guarda JSON/CSV y obtiene `Billed Duration` de CloudWatch.
- Dashboard estático con resultados y calculadora de costos.
- Artículo en Markdown y Word con tablas generadas desde los datos.

Amplify **no** forma parte del camino medido. El dashboard se publica una sola vez; las pruebas viajan directamente desde la sonda hasta cada región.

## Requisitos

- AWS CLI v2 con un perfil autorizado.
- Terraform >= 1.5.
- Node.js >= 22.
- Python 3, solo biblioteca estándar.
- Pandoc para generar el `.docx`.
- Amplify Gen 3 (`aws amplifygen3`) para publicar el dashboard.

## Inicio rápido

```bash
git clone https://github.com/VillaviH/chile-vs-virginia-serverless.git
cd chile-vs-virginia-serverless
npm run build          # Empaqueta Lambda y genera los diagramas.

cd terraform
cp terraform.tfvars.example terraform.tfvars
# Edita aws_profile y expected_account_id.
terraform init
terraform plan
terraform apply
cd ..

npm run configure   # Lee los endpoints de Terraform.
npm run pricing     # Descarga precios On Demand vigentes.
npm run demo        # Mide /ping, /work, /db-read y /db-write.
npm run article     # Genera docs/articulo.md y docs/articulo.docx.
```

`npm run demo` ejecuta 50 rondas por región para cada ruta de forma predeterminada. Para una comprobación corta:

```bash
npm run demo -- --iterations 5 --warmup 2
```

El archivo local `benchmark.config.json` permite ajustar ciudad, ISP, tipo de conexión, número de muestras y pausa. No se publica porque describe la red del autor.

## Publicar el dashboard en Amplify Gen 3

El sitio está en `web/` y no necesita build ni dependencias:

```bash
cd web
aws amplifygen3 app list --profile hvillavicencio --region us-east-1
aws amplifygen3 create --name chile-vs-virginia-serverless
aws amplifygen3 deploy
```

`deploy` publica en `preview`. No uses `-e production` sin una confirmación explícita. La URL real debe tomarse de la salida del CLI. El archivo `web/amplify.jsonc` contiene la configuración del sitio.

## Validación

```bash
npm test
npm run check
npm run build
cd terraform
terraform fmt -check -recursive
terraform validate
```

La demo también comprueba que:

1. Ambos endpoints responden y devuelven su región.
2. Las solicitudes se completan y se guardan las muestras.
3. CloudWatch contiene los eventos `REPORT` de Lambda.
4. El resumen calcula percentiles, jitter y errores.
5. El escenario B lee y escribe en DynamoDB y devuelve latencia interna.
6. El dashboard recibe `results.json`, `pricing.json`, `endpoints.json` y el diagrama SVG.

## Estructura

```text
lambda/                 Fuente y empaquetado del mismo artefacto para ambas regiones
terraform/              Infraestructura multirregión
scripts/                Sonda, resumen, precios y generador del artículo
data/raw/               Mediciones JSON con metadatos de origen
data/results.csv        Serie tabular para análisis
data/pricing.json       Precios y fecha de consulta
web/public/             Dashboard y diagrama para Amplify Gen 3
docs/                   Artículo Markdown/Word y diagrama PNG/SVG
```

## Costos y seguridad

El escenario A evita bases de datos. El escenario B usa DynamoDB On-Demand con escritura en una clave fija para no hacer crecer la tabla. No hay NAT Gateway ni provisioned concurrency. Aun así, API Gateway, Lambda, DynamoDB, CloudWatch y Amplify pueden generar cargos. Configura un presupuesto y destruye los recursos al terminar.

Los endpoints son públicos para facilitar la demo, pero solo ejecutan trabajo fijo. CORS no es autenticación; la protección de costo se basa en throttling, la cuota de concurrencia de la cuenta y payloads acotados. No publiques `.tfstate`, `terraform.tfvars`, credenciales, direcciones IP ni logs sin revisar.

## Limpieza

```bash
cd terraform
terraform destroy
```

Amplify se elimina por separado con `aws amplifygen3 app delete --app chile-vs-virginia-serverless`, después de confirmar que no contiene datos que necesites.

## Licencia

MIT. Los datos y resultados pueden reutilizarse citando el repositorio y su fecha de medición.
