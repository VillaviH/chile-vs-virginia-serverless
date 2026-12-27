const state = {
  results: null,
  pricing: null,
  endpoints: null
};

const REGION_NAMES = {
  "sa-west-1": "Chile",
  "us-east-1": "Virginia"
};
const CARD_IDS = {
  "sa-west-1": "chile",
  "us-east-1": "virginia"
};

const $ = (selector) => document.querySelector(selector);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const formatMs = (value) => value == null ? "—" : `${Number(value).toFixed(1)} ms`;
const formatNumber = (value) => new Intl.NumberFormat("es-EC").format(value);
const formatUsd = (value) => new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 2,
  maximumFractionDigits: value > 0 && value < 1 ? 6 : 2
}).format(value);

async function fetchJson(path) {
  const response = await fetch(path, { cache: "no-store" });
  if (!response.ok) throw new Error(`No se pudo cargar ${path}`);
  return response.json();
}

function percentile(values, p) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)];
}

function warmStats(samples) {
  const successful = samples.filter((sample) => sample.ok);
  const warm = successful.filter((sample) => !sample.coldStart);
  const source = warm.length ? warm : successful;
  const values = source.map((sample) => sample.totalMs).filter((value) => value != null);
  return {
    count: samples.length,
    p50: percentile(values, 50),
    p95: percentile(values, 95),
    errors: samples.length - successful.length
  };
}

function groupFor(route, region) {
  return state.results?.groups.find((group) => group.route === route && group.region === region);
}

function setCard(region, group) {
  const prefix = CARD_IDS[region];
  $(`#${prefix}-p50`).textContent = formatMs(group?.warmLatencyMs?.p50);
  $(`#${prefix}-p95`).textContent = formatMs(group?.warmLatencyMs?.p95);
  $(`#${prefix}-samples`).textContent = group ? formatNumber(group.samples) : "—";
  $(`#${prefix}-errors`).textContent = group ? `${group.errorRatePct}%` : "—";
}

function renderBars(groups) {
  const container = $("#latency-bars");
  container.replaceChildren();
  const routes = [...new Set(groups.map((group) => group.route))].sort();

  for (const route of routes) {
    const routeGroups = groups.filter((group) => group.route === route);
    const max = Math.max(...routeGroups.map((group) => group.warmLatencyMs?.p95 ?? 0), 1);
    const heading = document.createElement("p");
    heading.className = "chart-route";
    heading.textContent = route;
    container.append(heading);

    for (const group of routeGroups) {
      const value = group.warmLatencyMs?.p95;
      const row = document.createElement("div");
      row.className = "bar-row";

      const label = document.createElement("span");
      label.textContent = REGION_NAMES[group.region];

      const track = document.createElement("div");
      track.className = "bar-track";
      const fill = document.createElement("div");
      fill.className = `bar-fill ${group.region}`;
      fill.style.width = `${value == null ? 0 : Math.max(1, (value / max) * 100)}%`;
      track.append(fill);

      const number = document.createElement("span");
      number.className = "bar-value";
      number.textContent = formatMs(value);

      row.append(label, track, number);
      container.append(row);
    }
  }
}

function renderResults() {
  const results = state.results;
  setCard("sa-west-1", groupFor("/ping", "sa-west-1"));
  setCard("us-east-1", groupFor("/ping", "us-east-1"));

  if (!results?.groups?.length) {
    $("#sample-context").textContent = "Todavía no hay mediciones publicadas.";
    $("#published-results").innerHTML = '<tr><td colspan="9" class="empty">Ejecuta npm run demo para publicar el primer resultado.</td></tr>';
    return;
  }

  const starts = results.runs.map((run) => new Date(run.startedAt).getTime());
  const ends = results.runs.map((run) => new Date(run.finishedAt).getTime());
  const from = new Date(Math.min(...starts)).toLocaleString("es-EC");
  const to = new Date(Math.max(...ends)).toLocaleString("es-EC");
  const sources = [...new Set(results.runs.map((run) => run.source.label))].join(", ");
  $("#sample-context").textContent = `${sources} · ${from} – ${to} · ${results.runs.length} ejecución(es).`;

  const body = $("#published-results");
  body.replaceChildren();
  for (const group of results.groups) {
    const row = document.createElement("tr");
    const values = [
      group.route,
      REGION_NAMES[group.region],
      formatNumber(group.samples),
      formatMs(group.warmLatencyMs.p50),
      formatMs(group.warmLatencyMs.p95),
      formatMs(group.warmLatencyMs.p99),
      formatMs(group.jitterMs),
      formatMs(group.billedDurationMs.p50),
      `${group.errorRatePct}%`
    ];
    for (const value of values) {
      const cell = document.createElement("td");
      cell.textContent = value;
      row.append(cell);
    }
    body.append(row);
  }

  renderBars(results.groups);
}

function measuredRouteDuration(region, route) {
  const group = groupFor(route, region);
  return group?.billedDurationMs?.p50 ?? group?.handlerDurationMs?.p50 ?? 50;
}

function measuredDuration(region) {
  return measuredRouteDuration(region, "/work");
}

function renderCostRows(selector, rows) {
  const body = $(selector);
  body.replaceChildren();
  rows.forEach(([label, chileValue, virginiaValue], index) => {
    const row = document.createElement("tr");
    if (index === rows.length - 2) row.className = "total-row";
    for (const value of [label, formatUsd(chileValue), formatUsd(virginiaValue)]) {
      const cell = document.createElement("td");
      cell.textContent = value;
      row.append(cell);
    }
    body.append(row);
  });
}

function calculateCosts() {
  if (!state.pricing) return;
  const requests = Number($("#monthly-requests").value);
  const memoryMb = Number($("#memory-mb").value);
  const responseKb = Number($("#response-kb").value);
  const override = Number($("#duration-override").value);
  if (!requests || requests < 1 || !memoryMb || memoryMb < 128 || responseKb < 0) return;

  const values = {};
  const valuesB = {};
  for (const [region, prices] of Object.entries(state.pricing.regions)) {
    const durationMs = override > 0 ? override : measuredDuration(region);
    const gbSeconds = requests * (durationMs / 1000) * (memoryMb / 1024);
    const api = requests * prices.apiGateway.requests.usd;
    const lambdaRequests = requests * prices.lambda.requests.usd;
    const lambdaCompute = gbSeconds * prices.lambda.duration.usd;
    const egressGb = requests * responseKb / (1024 * 1024);
    const egress = egressGb * prices.dataTransfer.internet.usd;
    const total = api + lambdaRequests + lambdaCompute + egress;
    values[region] = { durationMs, gbSeconds, api, lambdaRequests, lambdaCompute, egressGb, egress, total };

    if (prices.dynamoDB) {
      const readDurationMs = override > 0 ? override : measuredRouteDuration(region, "/db-read");
      const writeDurationMs = override > 0 ? override : measuredRouteDuration(region, "/db-write");
      const apiB = 2 * requests * prices.apiGateway.requests.usd;
      const lambdaRequestsB = 2 * requests * prices.lambda.requests.usd;
      const computeB = requests * ((readDurationMs + writeDurationMs) / 1000) * (memoryMb / 1024) * prices.lambda.duration.usd;
      const egressGbB = 2 * requests * responseKb / (1024 * 1024);
      const egressB = egressGbB * prices.dataTransfer.internet.usd;
      const ddbRead = requests * prices.dynamoDB.readRequestUnit.usd;
      const ddbWrite = requests * prices.dynamoDB.writeRequestUnit.usd;
      const totalB = apiB + lambdaRequestsB + computeB + egressB + ddbRead + ddbWrite;
      valuesB[region] = {
        readDurationMs,
        writeDurationMs,
        apiB,
        lambdaRequestsB,
        computeB,
        egressGbB,
        egressB,
        ddbRead,
        ddbWrite,
        totalB
      };
    }
  }

  const chile = values["sa-west-1"];
  const virginia = values["us-east-1"];
  renderCostRows("#cost-results", [
    ["API Gateway REST", chile.api, virginia.api],
    ["Solicitudes Lambda", chile.lambdaRequests, virginia.lambdaRequests],
    ["Cómputo Lambda", chile.lambdaCompute, virginia.lambdaCompute],
    ["Transferencia a Internet", chile.egress, virginia.egress],
    ["Total mensual", chile.total, virginia.total],
    ["Costo por millón", chile.total / requests * 1_000_000, virginia.total / requests * 1_000_000]
  ]);

  $("#pricing-context").textContent = `Duración usada: Chile ${chile.durationMs.toFixed(1)} ms; Virginia ${virginia.durationMs.toFixed(1)} ms. Egreso modelado: ${chile.egressGb.toFixed(4)} GB por región. Precios consultados: ${new Date(state.pricing.retrievedAt).toLocaleString("es-EC")}.`;

  const chileB = valuesB["sa-west-1"];
  const virginiaB = valuesB["us-east-1"];
  if (!chileB || !virginiaB) {
    $("#cost-results-b").innerHTML = '<tr><td colspan="3" class="empty">Ejecuta npm run pricing para incluir DynamoDB.</td></tr>';
    return;
  }

  renderCostRows("#cost-results-b", [
    ["API Gateway · 2 llamadas", chileB.apiB, virginiaB.apiB],
    ["Lambda · 2 invocaciones", chileB.lambdaRequestsB, virginiaB.lambdaRequestsB],
    ["Cómputo Lambda", chileB.computeB, virginiaB.computeB],
    ["DynamoDB · lectura", chileB.ddbRead, virginiaB.ddbRead],
    ["DynamoDB · escritura", chileB.ddbWrite, virginiaB.ddbWrite],
    ["Transferencia a Internet", chileB.egressB, virginiaB.egressB],
    ["Total mensual", chileB.totalB, virginiaB.totalB],
    ["Costo por millón de transacciones", chileB.totalB / requests * 1_000_000, virginiaB.totalB / requests * 1_000_000]
  ]);

  $("#pricing-context-b").textContent = `Duraciones usadas por operación: Chile ${chileB.readDurationMs.toFixed(1)} ms lectura / ${chileB.writeDurationMs.toFixed(1)} ms escritura; Virginia ${virginiaB.readDurationMs.toFixed(1)} ms / ${virginiaB.writeDurationMs.toFixed(1)} ms. No incluye almacenamiento ni backups de DynamoDB.`;
}

function renderPricing() {
  if (!state.pricing) {
    $("#pricing-context").textContent = "No se pudieron cargar los precios.";
    return;
  }
  const assumptions = $("#pricing-assumptions");
  assumptions.replaceChildren();
  for (const assumption of state.pricing.assumptions) {
    const item = document.createElement("li");
    item.textContent = assumption;
    assumptions.append(item);
  }
  calculateCosts();
}

async function runBrowserTest() {
  if (!state.endpoints) return;
  const button = $("#run-browser-test");
  const progress = $("#browser-progress");
  button.disabled = true;
  const route = "/ping";
  const regions = Object.keys(state.endpoints.endpoints);
  const iterations = 10;
  const warmup = 2;
  const live = Object.fromEntries(regions.map((region) => [region, []]));
  const runId = `${Date.now()}`;

  const measure = async (region, iteration) => {
    const url = `${state.endpoints.endpoints[region].url}${route}?browser=${runId}&i=${iteration}`;
    const startedAt = performance.now();
    try {
      const response = await fetch(url, { cache: "no-store" });
      const body = await response.json();
      return {
        ok: response.ok,
        totalMs: performance.now() - startedAt,
        coldStart: body.coldStart === true
      };
    } catch {
      return { ok: false, totalMs: null, coldStart: false };
    }
  };

  try {
    for (let iteration = 0; iteration < warmup; iteration += 1) {
      for (const region of regions) {
        await measure(region, `warmup-${iteration}`);
        await sleep(250);
      }
    }

    for (let iteration = 0; iteration < iterations; iteration += 1) {
      const order = iteration % 2 === 0 ? regions : [...regions].reverse();
      for (const region of order) {
        live[region].push(await measure(region, iteration + 1));
        await sleep(250);
      }
      progress.textContent = `Completadas ${iteration + 1}/${iterations} rondas por región…`;
    }

    const body = $("#browser-results");
    body.replaceChildren();
    for (const region of regions) {
      const stats = warmStats(live[region]);
      const row = document.createElement("tr");
      for (const value of [
        REGION_NAMES[region],
        formatNumber(stats.count),
        formatMs(stats.p50),
        formatMs(stats.p95),
        `${stats.errors}/${stats.count}`
      ]) {
        const cell = document.createElement("td");
        cell.textContent = value;
        row.append(cell);
      }
      body.append(row);
    }
    progress.textContent = "Prueba terminada. Estos datos no se guardan.";
  } finally {
    button.disabled = false;
  }
}

$("#cost-form").addEventListener("submit", (event) => {
  event.preventDefault();
  calculateCosts();
});

for (const button of document.querySelectorAll("[data-requests]")) {
  button.addEventListener("click", () => {
    $("#monthly-requests").value = button.dataset.requests;
    calculateCosts();
  });
}

$("#run-browser-test").addEventListener("click", runBrowserTest);

const [results, pricing, endpoints] = await Promise.allSettled([
  fetchJson("./data/results.json"),
  fetchJson("./data/pricing.json"),
  fetchJson("./data/endpoints.json")
]);

if (results.status === "fulfilled") state.results = results.value;
if (pricing.status === "fulfilled") state.pricing = pricing.value;
if (endpoints.status === "fulfilled") state.endpoints = endpoints.value;

renderResults();
renderPricing();
if (!state.endpoints) {
  $("#run-browser-test").disabled = true;
  $("#browser-progress").textContent = "Los endpoints aún no están publicados.";
}
