#!/usr/bin/env node
import { mkdir, readFile, writeFile } from "node:fs/promises";
import http from "node:http";
import https from "node:https";
import path from "node:path";
import { parseArgs } from "node:util";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const round = (value) => Number(value.toFixed(3));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function measureOnce(baseUrl, route, agent, timeoutMs) {
  const target = new URL(baseUrl);
  target.pathname = `${target.pathname.replace(/\/$/, "")}${route}`;
  target.search = "";

  return new Promise((resolve) => {
    const startedAt = performance.now();
    let lookupAt;
    let connectedAt;
    let secureAt;
    let responseAt;
    let settled = false;

    const finish = (result) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };

    const transport = target.protocol === "http:" ? http : https;
    const request = transport.request(
      target,
      {
        agent,
        method: "GET",
        headers: {
          accept: "application/json",
          "user-agent": "chile-vs-virginia-serverless/1.0"
        }
      },
      (response) => {
        responseAt = performance.now();
        const chunks = [];

        response.on("data", (chunk) => chunks.push(chunk));
        response.on("end", () => {
          const finishedAt = performance.now();
          const rawBody = Buffer.concat(chunks).toString("utf8");
          let body;
          try {
            body = JSON.parse(rawBody);
          } catch {
            body = undefined;
          }

          const reused = request.reusedSocket === true;
          finish({
            ok: response.statusCode >= 200 && response.statusCode < 300,
            status: response.statusCode,
            errorMessage: null,
            dnsMs: !reused && lookupAt ? round(lookupAt - startedAt) : null,
            tcpMs: !reused && connectedAt ? round(connectedAt - (lookupAt ?? startedAt)) : null,
            tlsMs: !reused && secureAt && connectedAt ? round(secureAt - connectedAt) : null,
            ttfbMs: round(responseAt - startedAt),
            totalMs: round(finishedAt - startedAt),
            responseBytes: Buffer.byteLength(rawBody),
            connectionReused: reused,
            serverTiming: response.headers["server-timing"] ?? null,
            body
          });
        });
      }
    );

    request.on("socket", (socket) => {
      if (request.reusedSocket) return;
      socket.once("lookup", () => {
        lookupAt = performance.now();
      });
      socket.once("connect", () => {
        connectedAt = performance.now();
      });
      socket.once("secureConnect", () => {
        secureAt = performance.now();
      });
    });

    request.on("error", (error) => {
      finish({
        ok: false,
        status: null,
        errorMessage: error.message,
        dnsMs: null,
        tcpMs: null,
        tlsMs: null,
        ttfbMs: null,
        totalMs: round(performance.now() - startedAt),
        responseBytes: 0,
        connectionReused: false,
        serverTiming: null,
        body: undefined
      });
    });

    request.setTimeout(timeoutMs, () => {
      request.destroy(new Error(`Timeout después de ${timeoutMs} ms`));
    });
    request.end();
  });
}

function parseCli() {
  const { values } = parseArgs({
    options: {
      config: { type: "string", default: "benchmark.config.json" },
      route: { type: "string", default: "/ping" },
      iterations: { type: "string" },
      warmup: { type: "string" },
      delay: { type: "string" },
      output: { type: "string" }
    }
  });

  if (!["/ping", "/work", "/db-read", "/db-write"].includes(values.route)) {
    throw new Error("--route debe ser /ping, /work, /db-read o /db-write");
  }
  return values;
}

async function main() {
  const args = parseCli();
  const configPath = path.resolve(ROOT, args.config);
  const config = JSON.parse(await readFile(configPath, "utf8"));
  const route = args.route;
  const iterations = Number.parseInt(args.iterations ?? config.iterations ?? 50, 10);
  const warmup = Number.parseInt(args.warmup ?? config.warmup ?? 3, 10);
  const delayMs = Number.parseInt(args.delay ?? config.delayMs ?? 250, 10);
  const timeoutMs = Number.parseInt(config.timeoutMs ?? 10000, 10);
  const regions = Object.keys(config.endpoints);

  if (regions.length !== 2) {
    throw new Error("La configuración debe contener exactamente dos regiones");
  }
  if (!Number.isInteger(iterations) || iterations < 1 || iterations > 1000) {
    throw new Error("iterations debe ser un entero entre 1 y 1000");
  }

  const runId = `${new Date().toISOString().replace(/[:.]/g, "-")}-${route.slice(1)}`;
  const startedAt = new Date().toISOString();
  const agents = Object.fromEntries(
    regions.map((region) => [
      region,
      new https.Agent({ keepAlive: true, maxSockets: 1 })
    ])
  );

  const samples = [];
  const orderFor = (iteration) => iteration % 2 === 0 ? regions : [...regions].reverse();

  try {
    for (let iteration = 0; iteration < warmup; iteration += 1) {
      for (const region of orderFor(iteration)) {
        await measureOnce(config.endpoints[region].url, route, agents[region], timeoutMs);
        await sleep(delayMs);
      }
    }

    for (let iteration = 0; iteration < iterations; iteration += 1) {
      for (const region of orderFor(iteration)) {
        const result = await measureOnce(
          config.endpoints[region].url,
          route,
          agents[region],
          timeoutMs
        );
        const { body, ...timing } = result;
        samples.push({
          runId,
          route,
          region,
          regionLabel: config.endpoints[region].label,
          iteration: iteration + 1,
          timestamp: new Date().toISOString(),
          ...timing,
          lambdaRegion: body?.region ?? null,
          lambdaRequestId: body?.requestId ?? null,
          coldStart: body?.coldStart ?? false,
          initDurationMs: body?.initDurationMs ?? null,
          handlerDurationMs: body?.handlerDurationMs ?? null,
          dynamoLatencyMs: body?.dynamoLatencyMs ?? null,
          operation: body?.operation ?? null,
          itemFound: body?.itemFound ?? null,
          itemBytes: body?.itemBytes ?? null,
          workUnits: body?.workUnits ?? 0,
          memoryMb: body?.memoryMb ?? null
        });
        await sleep(delayMs);
      }
    }
  } finally {
    for (const agent of Object.values(agents)) agent.destroy();
  }

  const output = {
    schemaVersion: 1,
    runId,
    route,
    startedAt,
    finishedAt: new Date().toISOString(),
    source: {
      label: config.label,
      location: config.location,
      node: process.version
    },
    methodology: {
      warmup,
      iterationsPerRegion: iterations,
      delayMs,
      timeoutMs,
      ordering: "ABBA alternado entre regiones",
      connection: "keep-alive; DNS/TCP/TLS se reportan solo al crear una conexión"
    },
    samples
  };

  const defaultName = `${runId}.json`;
  const outputPath = path.resolve(ROOT, args.output ?? path.join("data/raw", defaultName));
  await mkdir(path.dirname(outputPath), { recursive: true });
  await writeFile(outputPath, `${JSON.stringify(output, null, 2)}\n`);

  const successful = samples.filter((sample) => sample.ok).length;
  console.log(`Ruta: ${route}`);
  console.log(`Muestras correctas: ${successful}/${samples.length}`);
  console.log(`Archivo: ${path.relative(ROOT, outputPath)}`);

  if (successful === 0) process.exitCode = 2;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
