#!/usr/bin/env node
import { spawn } from "node:child_process";
import { access, readFile } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function run(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: ROOT, stdio: "inherit" });
    child.on("error", reject);
    child.on("exit", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${command} ${args.join(" ")} terminó con código ${code}`));
    });
  });
}

async function main() {
  const { values } = parseArgs({
    options: {
      config: { type: "string", default: "benchmark.config.json" },
      iterations: { type: "string" },
      warmup: { type: "string" }
    }
  });

  try {
    await access(path.resolve(ROOT, values.config));
  } catch {
    throw new Error(
      `Falta ${values.config}. Copia benchmark.config.example.json y reemplaza las URLs con terraform output -json endpoints.`
    );
  }

  const config = JSON.parse(await readFile(path.resolve(ROOT, values.config), "utf8"));
  if (Object.values(config.endpoints).some((endpoint) => endpoint.url.includes("REEMPLAZAR"))) {
    throw new Error("Reemplaza las URLs de ejemplo en benchmark.config.json");
  }

  const runId = new Date().toISOString().replace(/[:.]/g, "-");
  const files = [];
  for (const route of ["ping", "work", "db-read", "db-write"]) {
    const output = `data/raw/${runId}-${route}.json`;
    const args = [
      "scripts/measure.mjs",
      "--config", values.config,
      "--route", `/${route}`,
      "--output", output
    ];
    if (values.iterations) args.push("--iterations", values.iterations);
    if (values.warmup) args.push("--warmup", values.warmup);
    await run(process.execPath, args);
    files.push(output);
  }

  await run(process.execPath, ["scripts/collect-lambda-metrics.mjs", ...files]);
  await run(process.execPath, [
    "scripts/summarize.mjs",
    ...files.flatMap((file) => ["--input", file])
  ]);

  console.log("\nDemo validada: endpoints, mediciones y métricas de Lambda.");
  console.log("Siguiente paso: npm run article");
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
