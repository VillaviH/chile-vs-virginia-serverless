#!/usr/bin/env node
import { execFile } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";

const exec = promisify(execFile);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

async function main() {
  const { stdout } = await exec(
    "terraform",
    ["-chdir=terraform", "output", "-json", "endpoints"],
    { cwd: ROOT, maxBuffer: 5 * 1024 * 1024 }
  );
  const outputs = JSON.parse(stdout);

  const configPath = path.join(ROOT, "benchmark.config.json");
  let config;
  try {
    config = JSON.parse(await readFile(configPath, "utf8"));
  } catch {
    config = JSON.parse(await readFile(path.join(ROOT, "benchmark.config.example.json"), "utf8"));
  }

  for (const [region, url] of Object.entries(outputs)) {
    if (!config.endpoints[region]) throw new Error(`Región inesperada en Terraform: ${region}`);
    config.endpoints[region].url = url;
  }

  await writeFile(configPath, `${JSON.stringify(config, null, 2)}\n`);

  const publicEndpoints = {
    generatedAt: new Date().toISOString(),
    note: "Endpoints públicos de la demo. Sin credenciales, con throttling y cuota de concurrencia de la cuenta.",
    endpoints: config.endpoints
  };
  const publicPath = path.join(ROOT, "web/public/data/endpoints.json");
  await writeFile(publicPath, `${JSON.stringify(publicEndpoints, null, 2)}\n`);

  console.log("Configuración de la sonda: benchmark.config.json");
  console.log("Endpoints para el dashboard: web/public/data/endpoints.json");
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
