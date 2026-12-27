#!/usr/bin/env node
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const round = (value) => value == null ? null : Number(value.toFixed(3));

export function percentile(values, percentileValue) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.max(0, Math.ceil((percentileValue / 100) * sorted.length) - 1);
  return sorted[index];
}

export function latencyStats(values) {
  if (values.length === 0) {
    return { count: 0, min: null, mean: null, p50: null, p95: null, p99: null, max: null };
  }
  const sorted = [...values].sort((a, b) => a - b);
  return {
    count: sorted.length,
    min: round(sorted[0]),
    mean: round(sorted.reduce((sum, value) => sum + value, 0) / sorted.length),
    p50: round(percentile(sorted, 50)),
    p95: round(percentile(sorted, 95)),
    p99: round(percentile(sorted, 99)),
    max: round(sorted.at(-1))
  };
}

function jitter(samples) {
  const values = [];
  const byRun = new Map();
  for (const sample of samples) {
    if (!byRun.has(sample.runId)) byRun.set(sample.runId, []);
    byRun.get(sample.runId).push(sample);
  }

  for (const runSamples of byRun.values()) {
    const ordered = runSamples
      .filter((sample) => sample.ok && !sample.coldStart && sample.totalMs != null)
      .sort((a, b) => a.iteration - b.iteration);
    for (let index = 1; index < ordered.length; index += 1) {
      values.push(Math.abs(ordered[index].totalMs - ordered[index - 1].totalMs));
    }
  }

  return values.length
    ? round(values.reduce((sum, value) => sum + value, 0) / values.length)
    : null;
}

function csvEscape(value) {
  if (value == null) return "";
  const text = String(value);
  return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

function parseCli() {
  const { values } = parseArgs({
    options: {
      input: { type: "string", multiple: true },
      output: { type: "string", default: "web/public/data/results.json" },
      csv: { type: "string", default: "data/results.csv" }
    }
  });
  return values;
}

async function inputFiles(explicitInputs) {
  if (explicitInputs?.length) {
    return explicitInputs.map((file) => path.resolve(ROOT, file));
  }

  const rawDirectory = path.join(ROOT, "data/raw");
  const names = await readdir(rawDirectory);
  return names
    .filter((name) => name.endsWith(".json") && !name.includes("-latest"))
    .sort()
    .map((name) => path.join(rawDirectory, name));
}

async function main() {
  const args = parseCli();
  const files = await inputFiles(args.input);
  if (files.length === 0) throw new Error("No hay mediciones en data/raw");

  const runs = [];
  for (const file of files) {
    runs.push(JSON.parse(await readFile(file, "utf8")));
  }

  const grouped = new Map();
  for (const run of runs) {
    for (const sample of run.samples) {
      const key = `${sample.route}|${sample.region}`;
      if (!grouped.has(key)) {
        grouped.set(key, {
          route: sample.route,
          region: sample.region,
          regionLabel: sample.regionLabel,
          runIds: new Set(),
          samples: []
        });
      }
      const group = grouped.get(key);
      group.runIds.add(run.runId);
      group.samples.push({ ...sample, runId: run.runId });
    }
  }

  const groups = [...grouped.values()].map((group) => {
    const successful = group.samples.filter((sample) => sample.ok);
    const warm = successful.filter((sample) => !sample.coldStart);
    const allLatencies = successful.map((sample) => sample.totalMs).filter((value) => value != null);
    const warmLatencies = warm.map((sample) => sample.totalMs).filter((value) => value != null);
    const billedDurations = successful
      .map((sample) => sample.billedDurationMs)
      .filter((value) => value != null);
    const handlerDurations = successful
      .map((sample) => sample.handlerDurationMs)
      .filter((value) => value != null);
    const dynamoLatencies = successful
      .map((sample) => sample.dynamoLatencyMs)
      .filter((value) => value != null);

    return {
      route: group.route,
      region: group.region,
      regionLabel: group.regionLabel,
      runs: group.runIds.size,
      samples: group.samples.length,
      successful: successful.length,
      errorRatePct: round(((group.samples.length - successful.length) / group.samples.length) * 100),
      coldStarts: successful.filter((sample) => sample.coldStart).length,
      latencyMs: latencyStats(allLatencies),
      warmLatencyMs: latencyStats(warmLatencies),
      jitterMs: jitter(group.samples),
      handlerDurationMs: latencyStats(handlerDurations),
      billedDurationMs: latencyStats(billedDurations),
      dynamoLatencyMs: latencyStats(dynamoLatencies),
      meanResponseBytes: successful.length
        ? round(successful.reduce((sum, sample) => sum + (sample.responseBytes ?? 0), 0) / successful.length)
        : null,
      workUnits: Math.max(...group.samples.map((sample) => sample.workUnits ?? 0)),
      memoryMb: Math.max(...group.samples.map((sample) => sample.memoryMb ?? 0))
    };
  }).sort((a, b) => a.route.localeCompare(b.route) || a.region.localeCompare(b.region));

  const series = runs.flatMap((run) => run.samples.map((sample) => ({
    runId: run.runId,
    route: sample.route,
    region: sample.region,
    iteration: sample.iteration,
    timestamp: sample.timestamp,
    ok: sample.ok,
    status: sample.status,
    totalMs: sample.totalMs,
    ttfbMs: sample.ttfbMs,
    dnsMs: sample.dnsMs,
    tcpMs: sample.tcpMs,
    tlsMs: sample.tlsMs,
    coldStart: sample.coldStart,
    handlerDurationMs: sample.handlerDurationMs,
    billedDurationMs: sample.billedDurationMs ?? null,
    dynamoLatencyMs: sample.dynamoLatencyMs ?? null
  })));

  const output = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    methodology: {
      description: "Medición HTTP secuencial desde una sonda en Ecuador. El resumen no representa a todo el país.",
      percentile: "nearest-rank",
      jitter: "Promedio de diferencias absolutas entre solicitudes cálidas consecutivas de una misma ejecución",
      ordering: "ABBA alternado entre regiones"
    },
    runs: runs.map((run) => ({
      runId: run.runId,
      route: run.route,
      startedAt: run.startedAt,
      finishedAt: run.finishedAt,
      source: run.source,
      methodology: run.methodology
    })),
    groups,
    series
  };

  const outputPath = path.resolve(ROOT, args.output);
  const csvPath = path.resolve(ROOT, args.csv);
  await mkdir(path.dirname(outputPath), { recursive: true });
  await mkdir(path.dirname(csvPath), { recursive: true });
  await writeFile(outputPath, `${JSON.stringify(output, null, 2)}\n`);

  const headers = [
    "runId", "route", "region", "iteration", "timestamp", "ok", "status",
    "totalMs", "ttfbMs", "dnsMs", "tcpMs", "tlsMs", "coldStart",
    "handlerDurationMs", "billedDurationMs", "dynamoLatencyMs"
  ];
  const csv = [
    headers.join(","),
    ...series.map((sample) => headers.map((header) => csvEscape(sample[header])).join(","))
  ].join("\n");
  await writeFile(csvPath, `${csv}\n`);

  console.table(groups.map((group) => ({
    ruta: group.route,
    region: group.region,
    muestras: group.samples,
    "error %": group.errorRatePct,
    "p50 ms": group.warmLatencyMs.p50,
    "p95 ms": group.warmLatencyMs.p95,
    "p99 ms": group.warmLatencyMs.p99,
    "jitter ms": group.jitterMs,
    "billed p50 ms": group.billedDurationMs.p50
  })));
  console.log(`Resumen: ${path.relative(ROOT, outputPath)}`);
  console.log(`CSV: ${path.relative(ROOT, csvPath)}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
