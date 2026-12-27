#!/usr/bin/env node
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REPOSITORY = "https://github.com/VillaviH/chile-vs-virginia-serverless";

const number = (value, digits = 1) => value == null ? "N/D" : Number(value).toFixed(digits);
const integer = (value) => new Intl.NumberFormat("es-EC").format(value);
const usd = (value) => `$${Number(value).toFixed(Math.abs(value) < 1 ? 6 : 2)}`;
const usd2 = (value) => `$${Number(value).toFixed(2)}`;

function table(headers, rows) {
  return [
    `| ${headers.join(" | ")} |`,
    `| ${headers.map(() => "---").join(" | ")} |`,
    ...rows.map((row) => `| ${row.join(" | ")} |`)
  ].join("\n");
}

async function readJson(relativePath, fallback = null) {
  try {
    return JSON.parse(await readFile(path.join(ROOT, relativePath), "utf8"));
  } catch {
    return fallback;
  }
}

async function main() {
  const results = await readJson("web/public/data/results.json");
  const pricing = await readJson("data/pricing.json");
  const deployment = await readJson("docs/deployment.json", {});

  if (!results?.groups?.length) throw new Error("Faltan resultados. Ejecuta npm run demo.");
  if (!pricing?.regions) throw new Error("Faltan precios. Ejecuta npm run pricing.");

  const group = (route, region) => results.groups.find(
    (item) => item.route === route && item.region === region
  );
  const pingChile = group("/ping", "sa-west-1");
  const pingVirginia = group("/ping", "us-east-1");
  const workChile = group("/work", "sa-west-1");
  const workVirginia = group("/work", "us-east-1");
  const dbReadChile = group("/db-read", "sa-west-1");
  const dbReadVirginia = group("/db-read", "us-east-1");
  const dbWriteChile = group("/db-write", "sa-west-1");
  const dbWriteVirginia = group("/db-write", "us-east-1");

  const measuredRouteDuration = (region, route) => {
    const item = group(route, region);
    return item?.billedDurationMs?.p50 ?? item?.handlerDurationMs?.p50 ?? 50;
  };

  const measuredDuration = (region) => measuredRouteDuration(region, "/work");
  const hasScenarioB = [dbReadChile, dbReadVirginia, dbWriteChile, dbWriteVirginia].every(Boolean)
    && pricing.regions["sa-west-1"].dynamoDB
    && pricing.regions["us-east-1"].dynamoDB;

  const memoryMb = workChile?.memoryMb || workVirginia?.memoryMb || 512;
  const workUnits = workChile?.workUnits || workVirginia?.workUnits || 100000;

  function cost(region, requests, responseKb = 1) {
    const prices = pricing.regions[region];
    const durationMs = measuredDuration(region);
    const api = requests * prices.apiGateway.requests.usd;
    const lambdaRequests = requests * prices.lambda.requests.usd;
    const gbSeconds = requests * (durationMs / 1000) * (memoryMb / 1024);
    const compute = gbSeconds * prices.lambda.duration.usd;
    const egressGb = requests * responseKb / (1024 * 1024);
    const egress = egressGb * prices.dataTransfer.internet.usd;
    return {
      durationMs,
      gbSeconds,
      api,
      lambdaRequests,
      compute,
      egressGb,
      egress,
      total: api + lambdaRequests + compute + egress
    };
  }

  function costB(region, requests, responseKb = 1) {
    const prices = pricing.regions[region];
    const readDurationMs = measuredRouteDuration(region, "/db-read");
    const writeDurationMs = measuredRouteDuration(region, "/db-write");
    const api = 2 * requests * prices.apiGateway.requests.usd;
    const lambdaRequests = 2 * requests * prices.lambda.requests.usd;
    const compute = requests * ((readDurationMs + writeDurationMs) / 1000) * (memoryMb / 1024) * prices.lambda.duration.usd;
    const egressGb = 2 * requests * responseKb / (1024 * 1024);
    const egress = egressGb * prices.dataTransfer.internet.usd;
    const ddbRead = requests * prices.dynamoDB.readRequestUnit.usd;
    const ddbWrite = requests * prices.dynamoDB.writeRequestUnit.usd;
    return {
      readDurationMs,
      writeDurationMs,
      api,
      lambdaRequests,
      compute,
      egressGb,
      egress,
      ddbRead,
      ddbWrite,
      total: api + lambdaRequests + compute + egress + ddbRead + ddbWrite
    };
  }

  const starts = results.runs.map((run) => new Date(run.startedAt).getTime());
  const ends = results.runs.map((run) => new Date(run.finishedAt).getTime());
  const measurementWindow = `${new Date(Math.min(...starts)).toLocaleString("es-EC", { timeZone: "America/Guayaquil" })} – ${new Date(Math.max(...ends)).toLocaleString("es-EC", { timeZone: "America/Guayaquil" })}`;
  const sourceLabels = [...new Set(results.runs.map((run) => run.source.label))].join(", ");
  const totalSamples = results.groups.reduce((sum, item) => sum + item.samples, 0);
  const pricingDate = new Date(pricing.retrievedAt).toLocaleString("es-EC", {
    timeZone: "America/Guayaquil"
  });

  let latencyObservation = "Los datos no permiten comparar p95 entre regiones.";
  if (pingChile?.warmLatencyMs?.p95 != null && pingVirginia?.warmLatencyMs?.p95 != null) {
    const chile = pingChile.warmLatencyMs.p95;
    const virginia = pingVirginia.warmLatencyMs.p95;
    const difference = Math.abs((virginia - chile) / Math.max(chile, virginia) * 100);
    const faster = chile < virginia ? "Chile" : "Virginia";
    latencyObservation = `En esta muestra, ${faster} tuvo el menor p95 de /ping (${number(Math.min(chile, virginia))} ms frente a ${number(Math.max(chile, virginia))} ms), una diferencia de ${number(difference)}%. Es un resultado de esta red y este periodo, no una garantía para otros ISP o ciudades.`;
  }

  function compareRoute(route) {
    const chile = group(route, "sa-west-1");
    const virginia = group(route, "us-east-1");
    if (chile?.warmLatencyMs?.p95 == null || virginia?.warmLatencyMs?.p95 == null) return "";
    const chileP95 = chile.warmLatencyMs.p95;
    const virginiaP95 = virginia.warmLatencyMs.p95;
    const faster = chileP95 < virginiaP95 ? "Chile" : "Virginia";
    return `En ${route}, ${faster} tuvo el menor p95 (${number(Math.min(chileP95, virginiaP95))} ms frente a ${number(Math.max(chileP95, virginiaP95))} ms).`;
  }

  const dbLatencyObservation = [compareRoute("/db-read"), compareRoute("/db-write")].filter(Boolean).join(" ");

  const chileOneMillion = cost("sa-west-1", 1_000_000);
  const virginiaOneMillion = cost("us-east-1", 1_000_000);
  const cheaper = chileOneMillion.total < virginiaOneMillion.total ? "Chile" : "Virginia";
  const costDifference = Math.abs(chileOneMillion.total - virginiaOneMillion.total);
  const chileOneMillionB = hasScenarioB ? costB("sa-west-1", 1_000_000) : null;
  const virginiaOneMillionB = hasScenarioB ? costB("us-east-1", 1_000_000) : null;
  const cheaperB = chileOneMillionB && virginiaOneMillionB
    ? (chileOneMillionB.total < virginiaOneMillionB.total ? "Chile" : "Virginia")
    : null;
  const costDifferenceB = chileOneMillionB && virginiaOneMillionB
    ? Math.abs(chileOneMillionB.total - virginiaOneMillionB.total)
    : null;

  const resultRows = results.groups
    .filter((item) => item.route === "/ping" || item.route === "/work")
    .map((item) => [
      item.route,
      item.regionLabel,
      integer(item.samples),
      `${number(item.errorRatePct)}%`,
      number(item.warmLatencyMs.p50),
      number(item.warmLatencyMs.p95),
      number(item.warmLatencyMs.p99),
      number(item.jitterMs),
      number(item.billedDurationMs.p50),
      integer(item.coldStarts)
    ]);

  const dbRows = results.groups
    .filter((item) => item.route === "/db-read" || item.route === "/db-write")
    .map((item) => [
      item.route,
      item.regionLabel,
      integer(item.samples),
      `${number(item.errorRatePct)}%`,
      number(item.warmLatencyMs.p50),
      number(item.warmLatencyMs.p95),
      number(item.dynamoLatencyMs.p50),
      number(item.billedDurationMs.p50),
      integer(item.coldStarts)
    ]);

  const priceRows = Object.entries(pricing.regions).map(([region, values]) => [
    `${values.label} (${region})`,
    usd(values.lambda.duration.usd),
    usd(values.lambda.requests.usd * 1_000_000),
    usd(values.apiGateway.requests.usd * 1_000_000),
    usd(values.dataTransfer.internet.usd)
  ]);

  const ddbPriceRows = hasScenarioB
    ? Object.entries(pricing.regions).map(([region, values]) => [
      `${values.label} (${region})`,
      usd(values.dynamoDB.readRequestUnit.usd * 1_000_000),
      usd(values.dynamoDB.writeRequestUnit.usd * 1_000_000)
    ])
    : [];

  const componentRows = [
    ["API Gateway REST", usd(chileOneMillion.api), usd(virginiaOneMillion.api)],
    ["Solicitudes Lambda", usd(chileOneMillion.lambdaRequests), usd(virginiaOneMillion.lambdaRequests)],
    ["Cómputo Lambda", usd(chileOneMillion.compute), usd(virginiaOneMillion.compute)],
    ["Transferencia a Internet", usd(chileOneMillion.egress), usd(virginiaOneMillion.egress)],
    ["**Total**", `**${usd(chileOneMillion.total)}**`, `**${usd(virginiaOneMillion.total)}**`]
  ];

  const scenarioRows = [1_000_000, 10_000_000, 100_000_000].map((requests) => [
    integer(requests),
    usd(cost("sa-west-1", requests).total),
    usd(cost("us-east-1", requests).total)
  ]);

  const componentRowsB = hasScenarioB ? [
    ["API Gateway · 2 llamadas", usd(chileOneMillionB.api), usd(virginiaOneMillionB.api)],
    ["Lambda · 2 invocaciones", usd(chileOneMillionB.lambdaRequests), usd(virginiaOneMillionB.lambdaRequests)],
    ["Cómputo Lambda", usd(chileOneMillionB.compute), usd(virginiaOneMillionB.compute)],
    ["DynamoDB · lectura", usd(chileOneMillionB.ddbRead), usd(virginiaOneMillionB.ddbRead)],
    ["DynamoDB · escritura", usd(chileOneMillionB.ddbWrite), usd(virginiaOneMillionB.ddbWrite)],
    ["Transferencia a Internet", usd(chileOneMillionB.egress), usd(virginiaOneMillionB.egress)],
    ["**Total**", `**${usd(chileOneMillionB.total)}**`, `**${usd(virginiaOneMillionB.total)}**`]
  ] : [];

  const scenarioRowsB = hasScenarioB ? [1_000_000, 10_000_000, 100_000_000].map((requests) => [
    integer(requests),
    usd(costB("sa-west-1", requests).total),
    usd(costB("us-east-1", requests).total)
  ]) : [];

  const scenarioBResults = hasScenarioB ? `
## Resultados del escenario B

La tabla muestra el tiempo total observado y la latencia interna de DynamoDB medida por Lambda. En las lecturas se usó consistencia eventual y el mismo elemento semilla en ambas regiones.

${table(
    ["Ruta", "Región", "Muestras", "Error", "p50 ms", "p95 ms", "DynamoDB p50 ms", "Billed p50 ms", "Cold starts"],
    dbRows
  )}

${dbLatencyObservation} Estos valores no se mezclan con la baseline de API Gateway y Lambda. La latencia interna de DynamoDB y el tiempo extremo a extremo responden a preguntas distintas: la segunda también incluye red, API Gateway y ejecución de Lambda.
` : "";

  const scenarioBCosts = hasScenarioB ? `
## Escenario B: una lectura y una escritura

Cada transacción del escenario B incluye una lectura y una escritura. Por eso el modelo cuenta dos llamadas a API Gateway, dos invocaciones Lambda, una unidad de lectura y una de escritura de DynamoDB, además de la transferencia de dos respuestas. Se usaron las duraciones facturables p50 de \`/db-read\` y \`/db-write\` de cada región.

${table(["Región", "DynamoDB lectura por millón", "DynamoDB escritura por millón"], ddbPriceRows)}

${table(["Componente mensual", "Chile", "Virginia"], componentRowsB)}

En este escenario, ${cheaperB} tuvo el menor total estimado; la diferencia fue ${usd2(costDifferenceB)} mensuales.

${table(["Transacciones mensuales", "Chile", "Virginia"], scenarioRowsB)}

El costo de DynamoDB no incluye almacenamiento, backups, Streams ni replicación. La calculadora de la demo permite cambiar volumen, memoria, duración y tamaño de respuesta.
` : "\n## Escenario B\n\nEjecuta \`npm run pricing\` y \`npm run demo\` para incorporar DynamoDB.\n";

  const demoUrl = deployment.url ? `[Abrir la demo](${deployment.url})` : "La URL de preview se añade después del despliegue de Amplify.";

  const markdown = `---
title: "¿Chile o Virginia? Que no decida el mapa por ti"
subtitle: "Latencia desde Ecuador y costos de una misma aplicación serverless en ambas regiones"
author: "VillaviH · AWS Community Builder"
date: "${new Date().toLocaleDateString("es-EC", { dateStyle: "long", timeZone: "America/Guayaquil" })}"
lang: es-EC
---

# Resumen

Elegir una región por cercanía geográfica es una heurística, no una arquitectura. Para una aplicación serverless con usuarios en Ecuador, la pregunta útil es si AWS Chile mejora la experiencia frente a Norte de Virginia y cuánto cuesta esa mejora.

Este artículo compara la misma aplicación en \`sa-west-1\` y \`us-east-1\`. El escenario A mide API Gateway y Lambda. El escenario B añade una tabla DynamoDB local en cada región. La sonda estuvo en Ecuador y midió latencia HTTP, variabilidad, errores y duración facturable de Lambda. Después calculé costos con AWS Price List. El resultado es una guía para decidir con datos, no una recomendación universal.

${latencyObservation} En el escenario de un millón de solicitudes, ${cheaper} tuvo el menor costo estimado; la diferencia fue ${usd(costDifference)} al mes.

# La pregunta de arquitectura

Una empresa no elige región solamente por el promedio de latencia. Necesita saber:

- si el p95 y el p99 cumplen su objetivo de experiencia;
- si la mejora se mantiene en distintos horarios y redes;
- cuánto cuesta ejecutar el mismo volumen en cada región;
- si los servicios, las cuotas y los requisitos de residencia de datos encajan;
- si la disponibilidad exigida justifica una arquitectura multirregión.

La hipótesis fue que Chile reduciría la latencia para usuarios ecuatorianos. El experimento podía confirmarla o rechazarla. La calculadora de costos evita que una mejora de milisegundos oculte una diferencia de precio.

# La misma aplicación en las dos regiones

La infraestructura se definió con Terraform y se desplegó en \`sa-west-1\` y \`us-east-1\`:

\`\`\`text
Sonda en Ecuador
 ├── API Gateway REST regional sa-west-1 → Lambda arm64 → DynamoDB Chile
 └── API Gateway REST regional us-east-1 → Lambda arm64 → DynamoDB Virginia

Resultados JSON/CSV → sitio estático → Amplify Gen 3
\`\`\`

![Arquitectura del laboratorio: la sonda en Ecuador llama a API Gateway, Lambda y DynamoDB en Chile y Virginia; Amplify Gen 3 publica los resultados fuera de la medición](arquitectura.png)

Cada región tiene una función Node.js 22 con ${memoryMb} MB, arquitectura arm64 y cuatro rutas:

- \`/ping\`, que devuelve una respuesta mínima.
- \`/work\`, que ejecuta ${integer(workUnits)} iteraciones SHA-256 fijas. No acepta un parámetro para aumentar el trabajo desde Internet.
- \`/db-read\`, que lee el mismo elemento semilla con consistencia eventual.
- \`/db-write\`, que escribe un elemento de tamaño controlado en una clave fija.

Se eligió API Gateway REST regional porque el mismo tipo de endpoint y su precio están publicados para ambas regiones. El escenario A no usa base de datos. En el escenario B, cada región tiene una tabla DynamoDB On-Demand independiente, con el mismo elemento semilla; no hay Global Tables, DAX, Streams ni replicación. Tampoco hay NAT Gateway, provisioned concurrency ni concurrencia reservada. Las API tienen throttling de cinco solicitudes por segundo con ráfagas de diez. Los logs se conservan siete días.

Amplify Gen 3 publica la interfaz y los resultados. No participa en las mediciones: las solicitudes viajan directamente desde la sonda hasta cada endpoint regional.

# Metodología

La sonda se ejecutó desde ${sourceLabels}. La ventana de medición fue ${measurementWindow}, hora de Ecuador. Se registraron ${integer(totalSamples)} muestras entre las rutas y regiones.

Cada ejecución realizó calentamiento y después solicitudes secuenciales. El orden alternó entre regiones en patrón ABBA: Chile–Virginia, Virginia–Chile. Esto reduce el sesgo de medir siempre primero una región. Entre solicitudes hubo una pausa para no convertir la prueba en un test de carga.

Se guardaron estos campos:

- tiempo total y TTFB observados por el cliente;
- DNS, TCP y TLS cuando se creó una conexión nueva;
- estado HTTP, errores y tamaño de respuesta;
- región devuelta por Lambda y cold start detectado por el entorno de ejecución;
- latencia interna de DynamoDB en las rutas del escenario B;
- \`Duration\`, \`Billed Duration\` y memoria usada, recuperados de los eventos \`REPORT\` de CloudWatch.

Los percentiles usan nearest-rank. El jitter es el promedio de diferencias absolutas entre solicitudes cálidas consecutivas de una misma ejecución. La tasa de errores incluye respuestas no exitosas y fallos de red. Los datos crudos están en [el repositorio](${REPOSITORY}).

## Limitaciones

Esta es una medición preliminar desde una red de origen. No representa a todos los ISP, ciudades ni horarios de Ecuador. Tampoco mide ICMP, pérdida de paquetes ni rutas de red. Los cold starts observados no son una tasa de producción y no se usaron para inflar ni reducir el modelo de costos.

# Resultados

${table(
  ["Ruta", "Región", "Muestras", "Error", "p50 ms", "p95 ms", "p99 ms", "Jitter ms", "Billed p50 ms", "Cold starts"],
  resultRows
)}

${latencyObservation}

${scenarioBResults}
La lectura correcta no es “una región siempre gana”. Si dos regiones cumplen el objetivo de latencia, la decisión puede desplazarse hacia precio, servicios disponibles o residencia de datos. Si una aplicación es muy sensible a la cola de latencia, el p99 y los cold starts pueden pesar más que el promedio.

# Costos

Los precios se consultaron en AWS Price List el ${pricingDate}. Son precios On Demand del primer tramo, en USD y sin free tier.

${table(["Región", "USD/GB-s ARM", "Lambda por millón", "API por millón", "USD/GB a Internet"], priceRows)}

## Escenario A: cómputo

Para cada región usé su p50 de \`Billed Duration\` en \`/work\`: Chile ${number(chileOneMillion.durationMs)} ms y Virginia ${number(virginiaOneMillion.durationMs)} ms. El escenario base usa un millón de solicitudes, ${memoryMb} MB y 1 KB de respuesta por solicitud. El modelo suma API Gateway, solicitudes Lambda, GB-segundo y transferencia a Internet.

${table(["Componente mensual", "Chile", "Virginia"], componentRows)}

En este escenario, ${cheaper} tuvo el menor total estimado. La diferencia fue ${usd(costDifference)} mensuales. Estos valores no incluyen CloudWatch Logs, Amplify, soporte ni otros servicios de la aplicación.

${table(["Solicitudes mensuales", "Chile", "Virginia"], scenarioRows)}

El cálculo se mantiene dentro de los primeros tramos de precio para estos escenarios. Una carga real debe revisar tramos por volumen, duración, memoria, tamaño de respuesta, cold starts, logs y arquitectura. La calculadora de la demo permite cambiar esos supuestos.

${scenarioBCosts}

# Guía de decisión

**Elige Chile cuando la evidencia lo justifique.** Puede ser la opción adecuada si mejora el p95/p99 para tu red de usuarios, si la residencia de datos importa o si la diferencia de costo cabe dentro del valor de esa mejora.

**Quédate en Virginia cuando ambas regiones cumplan.** Si no hay una diferencia apreciable de experiencia, una menor tarifa o la disponibilidad de servicios puede pesar más que la cercanía.

**Evalúa ambas regiones cuando el SLO sea estricto.** Una arquitectura multirregión puede mejorar disponibilidad y latencia, pero añade despliegues, datos, observabilidad y pruebas. No es una consecuencia automática de este benchmark.

# Demo y reproducibilidad

- Repositorio: [${REPOSITORY}](${REPOSITORY})
- Demo: ${demoUrl}
- Datos resumidos: \`web/public/data/results.json\`
- Datos tabulares: \`data/results.csv\`
- Precios con fecha: \`data/pricing.json\`

Los pasos principales son:

\`\`\`bash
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
\`\`\`

El repositorio incluye las pruebas de las funciones estadísticas y las validaciones de JavaScript. Para retirar la infraestructura se ejecuta \`terraform destroy\` desde \`terraform\`. Amplify se administra por separado con Amplify Gen 3.

# Conclusión

El mapa ayuda a formular una hipótesis; no la demuestra. Con la misma aplicación, una sonda controlada y precios fechados, la decisión entre Chile y Virginia se convierte en una comparación explícita de experiencia y costo. Para una carga real, repetiría la medición desde varios ISP y ciudades antes de mover producción.

# Referencias

- [AWS: apertura de la región South America (Chile)](https://aws.amazon.com/blogs/infrastructure-sustainability/now-open-aws-south-america-chile-region/)
- [Endpoints regionales de Lambda](https://docs.aws.amazon.com/general/latest/gr/lambda-service.html)
- [Endpoints regionales de API Gateway](https://docs.aws.amazon.com/general/latest/gr/apigateway.html)
- [Endpoints regionales de Amplify](https://docs.aws.amazon.com/general/latest/gr/amplify.html)
- [AWS Price List Query API](https://docs.aws.amazon.com/awsaccountbilling/latest/aboutv2/finding-prices-in-service-price-list-files.html)
`;

  const outputPath = path.join(ROOT, "docs/articulo.md");
  await writeFile(outputPath, markdown);
  console.log("Artículo: docs/articulo.md");
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
