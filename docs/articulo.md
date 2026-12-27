---
title: "¿Chile o Virginia? Que no decida el mapa por ti"
subtitle: "Latencia desde Ecuador y costos de una misma aplicación serverless en ambas regiones"
author: "VillaviH · AWS Community Builder"
date: "27 de diciembre de 2026"
lang: es-EC
---

# Resumen

Elegir una región por cercanía geográfica es una heurística, no una arquitectura. Para una aplicación serverless con usuarios en Ecuador, la pregunta útil es si AWS Chile mejora la experiencia frente a Norte de Virginia y cuánto cuesta esa mejora.

Este artículo compara la misma aplicación en `sa-west-1` y `us-east-1`. El escenario A mide API Gateway y Lambda. El escenario B añade una tabla DynamoDB local en cada región. La sonda estuvo en Ecuador y midió latencia HTTP, variabilidad, errores y duración facturable de Lambda. Después calculé costos con AWS Price List. El resultado es una guía para decidir con datos, no una recomendación universal.

En esta muestra, Chile tuvo el menor p95 de /ping (166.9 ms frente a 192.1 ms), una diferencia de 13.1%. Es un resultado de esta red y este periodo, no una garantía para otros ISP o ciudades. En el escenario de un millón de solicitudes, Chile tuvo el menor costo estimado; la diferencia fue $1.92 al mes.

# La pregunta de arquitectura

Una empresa no elige región solamente por el promedio de latencia. Necesita saber:

- si el p95 y el p99 cumplen su objetivo de experiencia;
- si la mejora se mantiene en distintos horarios y redes;
- cuánto cuesta ejecutar el mismo volumen en cada región;
- si los servicios, las cuotas y los requisitos de residencia de datos encajan;
- si la disponibilidad exigida justifica una arquitectura multirregión.

La hipótesis fue que Chile reduciría la latencia para usuarios ecuatorianos. El experimento podía confirmarla o rechazarla. La calculadora de costos evita que una mejora de milisegundos oculte una diferencia de precio.

# La misma aplicación en las dos regiones

La infraestructura se definió con Terraform y se desplegó en `sa-west-1` y `us-east-1`:

```text
Sonda en Ecuador
 ├── API Gateway REST regional sa-west-1 → Lambda arm64 → DynamoDB Chile
 └── API Gateway REST regional us-east-1 → Lambda arm64 → DynamoDB Virginia

Resultados JSON/CSV → sitio estático → Amplify Gen 3
```

![Arquitectura del laboratorio: la sonda en Ecuador llama a API Gateway, Lambda y DynamoDB en Chile y Virginia; Amplify Gen 3 publica los resultados fuera de la medición](arquitectura.png)

Cada región tiene una función Node.js 22 con 512 MB, arquitectura arm64 y cuatro rutas:

- `/ping`, que devuelve una respuesta mínima.
- `/work`, que ejecuta 100.000 iteraciones SHA-256 fijas. No acepta un parámetro para aumentar el trabajo desde Internet.
- `/db-read`, que lee el mismo elemento semilla con consistencia eventual.
- `/db-write`, que escribe un elemento de tamaño controlado en una clave fija.

Se eligió API Gateway REST regional porque el mismo tipo de endpoint y su precio están publicados para ambas regiones. El escenario A no usa base de datos. En el escenario B, cada región tiene una tabla DynamoDB On-Demand independiente, con el mismo elemento semilla; no hay Global Tables, DAX, Streams ni replicación. Tampoco hay NAT Gateway, provisioned concurrency ni concurrencia reservada. Las API tienen throttling de cinco solicitudes por segundo con ráfagas de diez. Los logs se conservan siete días.

Amplify Gen 3 publica la interfaz y los resultados. No participa en las mediciones: las solicitudes viajan directamente desde la sonda hasta cada endpoint regional.

# Metodología

La sonda se ejecutó desde Ecuador · red del autor. La ventana de medición fue 27/12/2026, 1:12:18 p. m. – 27/12/2026, 1:16:45 p. m., hora de Ecuador. Se registraron 400 muestras entre las rutas y regiones.

Cada ejecución realizó calentamiento y después solicitudes secuenciales. El orden alternó entre regiones en patrón ABBA: Chile–Virginia, Virginia–Chile. Esto reduce el sesgo de medir siempre primero una región. Entre solicitudes hubo una pausa para no convertir la prueba en un test de carga.

Se guardaron estos campos:

- tiempo total y TTFB observados por el cliente;
- DNS, TCP y TLS cuando se creó una conexión nueva;
- estado HTTP, errores y tamaño de respuesta;
- región devuelta por Lambda y cold start detectado por el entorno de ejecución;
- latencia interna de DynamoDB en las rutas del escenario B;
- `Duration`, `Billed Duration` y memoria usada, recuperados de los eventos `REPORT` de CloudWatch.

Los percentiles usan nearest-rank. El jitter es el promedio de diferencias absolutas entre solicitudes cálidas consecutivas de una misma ejecución. La tasa de errores incluye respuestas no exitosas y fallos de red. Los datos crudos están en [el repositorio](https://github.com/VillaviH/chile-vs-virginia-serverless).

## Limitaciones

Esta es una medición preliminar desde una red de origen. No representa a todos los ISP, ciudades ni horarios de Ecuador. Tampoco mide ICMP, pérdida de paquetes ni rutas de red. Los cold starts observados no son una tasa de producción y no se usaron para inflar ni reducir el modelo de costos.

# Resultados

| Ruta | Región | Muestras | Error | p50 ms | p95 ms | p99 ms | Jitter ms | Billed p50 ms | Cold starts |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| /ping | Chile | 50 | 0.0% | 113.9 | 166.9 | 172.9 | 56.0 | 1.0 | 0 |
| /ping | Virginia | 50 | 0.0% | 123.5 | 192.1 | 207.6 | 70.5 | 2.0 | 0 |
| /work | Chile | 50 | 0.0% | 847.7 | 918.4 | 939.0 | 32.1 | 760.0 | 0 |
| /work | Virginia | 50 | 0.0% | 1274.1 | 1324.8 | 1369.9 | 35.0 | 1188.0 | 0 |

En esta muestra, Chile tuvo el menor p95 de /ping (166.9 ms frente a 192.1 ms), una diferencia de 13.1%. Es un resultado de esta red y este periodo, no una garantía para otros ISP o ciudades.


## Resultados del escenario B

La tabla muestra el tiempo total observado y la latencia interna de DynamoDB medida por Lambda. En las lecturas se usó consistencia eventual y el mismo elemento semilla en ambas regiones.

| Ruta | Región | Muestras | Error | p50 ms | p95 ms | DynamoDB p50 ms | Billed p50 ms | Cold starts |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| /db-read | Chile | 50 | 0.0% | 156.1 | 181.7 | 2.2 | 4.0 | 0 |
| /db-read | Virginia | 50 | 0.0% | 120.7 | 145.2 | 4.4 | 7.0 | 0 |
| /db-write | Chile | 50 | 0.0% | 110.5 | 175.4 | 3.8 | 5.0 | 0 |
| /db-write | Virginia | 50 | 0.0% | 133.8 | 176.9 | 5.4 | 8.0 | 0 |

En /db-read, Virginia tuvo el menor p95 (145.2 ms frente a 181.7 ms). En /db-write, Chile tuvo el menor p95 (175.4 ms frente a 176.9 ms). Estos valores no se mezclan con la baseline de API Gateway y Lambda. La latencia interna de DynamoDB y el tiempo extremo a extremo responden a preguntas distintas: la segunda también incluye red, API Gateway y ejecución de Lambda.

La lectura correcta no es “una región siempre gana”. Si dos regiones cumplen el objetivo de latencia, la decisión puede desplazarse hacia precio, servicios disponibles o residencia de datos. Si una aplicación es muy sensible a la cola de latencia, el p99 y los cold starts pueden pesar más que el promedio.

# Costos

Los precios se consultaron en AWS Price List el 27/12/2026, 1:12:04 p. m.. Son precios On Demand del primer tramo, en USD y sin free tier.

| Región | USD/GB-s ARM | Lambda por millón | API por millón | USD/GB a Internet |
| --- | --- | --- | --- | --- |
| Chile (sa-west-1) | $0.000015 | $0.220000 | $3.85 | $0.150000 |
| Virginia (us-east-1) | $0.000013 | $0.200000 | $3.50 | $0.090000 |

## Escenario A: cómputo

Para cada región usé su p50 de `Billed Duration` en `/work`: Chile 760.0 ms y Virginia 1188.0 ms. El escenario base usa un millón de solicitudes, 512 MB y 1 KB de respuesta por solicitud. El modelo suma API Gateway, solicitudes Lambda, GB-segundo y transferencia a Internet.

| Componente mensual | Chile | Virginia |
| --- | --- | --- |
| API Gateway REST | $3.85 | $3.50 |
| Solicitudes Lambda | $0.220000 | $0.200000 |
| Cómputo Lambda | $5.57 | $7.92 |
| Transferencia a Internet | $0.143051 | $0.085831 |
| **Total** | **$9.79** | **$11.71** |

En este escenario, Chile tuvo el menor total estimado. La diferencia fue $1.92 mensuales. Estos valores no incluyen CloudWatch Logs, Amplify, soporte ni otros servicios de la aplicación.

| Solicitudes mensuales | Chile | Virginia |
| --- | --- | --- |
| 1.000.000 | $9.79 | $11.71 |
| 10.000.000 | $97.86 | $117.06 |
| 100.000.000 | $978.64 | $1170.59 |

El cálculo se mantiene dentro de los primeros tramos de precio para estos escenarios. Una carga real debe revisar tramos por volumen, duración, memoria, tamaño de respuesta, cold starts, logs y arquitectura. La calculadora de la demo permite cambiar esos supuestos.


## Escenario B: una lectura y una escritura

Cada transacción del escenario B incluye una lectura y una escritura. Por eso el modelo cuenta dos llamadas a API Gateway, dos invocaciones Lambda, una unidad de lectura y una de escritura de DynamoDB, además de la transferencia de dos respuestas. Se usaron las duraciones facturables p50 de `/db-read` y `/db-write` de cada región.

| Región | DynamoDB lectura por millón | DynamoDB escritura por millón |
| --- | --- | --- |
| Chile (sa-west-1) | $0.137500 | $0.687500 |
| Virginia (us-east-1) | $0.125000 | $0.625000 |

| Componente mensual | Chile | Virginia |
| --- | --- | --- |
| API Gateway · 2 llamadas | $7.70 | $7.00 |
| Lambda · 2 invocaciones | $0.440000 | $0.400000 |
| Cómputo Lambda | $0.066000 | $0.100001 |
| DynamoDB · lectura | $0.137500 | $0.125000 |
| DynamoDB · escritura | $0.687500 | $0.625000 |
| Transferencia a Internet | $0.286102 | $0.171661 |
| **Total** | **$9.32** | **$8.42** |

En este escenario, Virginia tuvo el menor total estimado; la diferencia fue $0.90 mensuales.

| Transacciones mensuales | Chile | Virginia |
| --- | --- | --- |
| 1.000.000 | $9.32 | $8.42 |
| 10.000.000 | $93.17 | $84.22 |
| 100.000.000 | $931.71 | $842.17 |

El costo de DynamoDB no incluye almacenamiento, backups, Streams ni replicación. La calculadora de la demo permite cambiar volumen, memoria, duración y tamaño de respuesta.


# Guía de decisión

**Elige Chile cuando la evidencia lo justifique.** Puede ser la opción adecuada si mejora el p95/p99 para tu red de usuarios, si la residencia de datos importa o si la diferencia de costo cabe dentro del valor de esa mejora.

**Quédate en Virginia cuando ambas regiones cumplan.** Si no hay una diferencia apreciable de experiencia, una menor tarifa o la disponibilidad de servicios puede pesar más que la cercanía.

**Evalúa ambas regiones cuando el SLO sea estricto.** Una arquitectura multirregión puede mejorar disponibilidad y latencia, pero añade despliegues, datos, observabilidad y pruebas. No es una consecuencia automática de este benchmark.

# Demo y reproducibilidad

- Repositorio: [https://github.com/VillaviH/chile-vs-virginia-serverless](https://github.com/VillaviH/chile-vs-virginia-serverless)
- Demo: [Abrir la demo](https://preview-xsp2--chile-vs-virginia-serverless.amplify.app)
- Datos resumidos: `web/public/data/results.json`
- Datos tabulares: `data/results.csv`
- Precios con fecha: `data/pricing.json`

Los pasos principales son:

```bash
npm run build
cd terraform
cp terraform.tfvars.example terraform.tfvars
# Cambia el perfil y la cuenta esperada.
terraform init
terraform apply
cd ..
npm run configure
npm run pricing
npm run demo
npm run article
```

El repositorio incluye las pruebas de las funciones estadísticas y las validaciones de JavaScript. Para retirar la infraestructura se ejecuta `terraform destroy` desde `terraform`. Amplify se administra por separado con Amplify Gen 3.

# Conclusión

El mapa ayuda a formular una hipótesis; no la demuestra. Con la misma aplicación, una sonda controlada y precios fechados, la decisión entre Chile y Virginia se convierte en una comparación explícita de experiencia y costo. Para una carga real, repetiría la medición desde varios ISP y ciudades antes de mover producción.

# Referencias

- [AWS: apertura de la región South America (Chile)](https://aws.amazon.com/blogs/infrastructure-sustainability/now-open-aws-south-america-chile-region/)
- [Endpoints regionales de Lambda](https://docs.aws.amazon.com/general/latest/gr/lambda-service.html)
- [Endpoints regionales de API Gateway](https://docs.aws.amazon.com/general/latest/gr/apigateway.html)
- [Endpoints regionales de Amplify](https://docs.aws.amazon.com/general/latest/gr/amplify.html)
- [AWS Price List Query API](https://docs.aws.amazon.com/awsaccountbilling/latest/aboutv2/finding-prices-in-service-price-list-files.html)
