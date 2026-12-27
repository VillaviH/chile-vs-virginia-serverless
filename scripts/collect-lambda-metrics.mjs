#!/usr/bin/env node
import { execFile } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";

const exec = promisify(execFile);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const profile = process.env.AWS_PROFILE ?? "hvillavicencio";
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const REPORT_PATTERN = /REPORT RequestId: ([\w-]+)\s+Duration: ([\d.]+) ms\s+Billed Duration: (\d+) ms\s+Memory Size: (\d+) MB\s+Max Memory Used: (\d+) MB(?:\s+Init Duration: ([\d.]+) ms)?/;

async function aws(args, region) {
  const { stdout } = await exec(
    "aws",
    [...args, "--profile", profile, "--region", region, "--output", "json", "--no-cli-pager"],
    { maxBuffer: 20 * 1024 * 1024, env: { ...process.env, AWS_PAGER: "" } }
  );
  return JSON.parse(stdout);
}

async function functionNames() {
  const { stdout } = await exec("terraform", ["-chdir=terraform", "output", "-json", "functions"], {
    cwd: ROOT,
    maxBuffer: 5 * 1024 * 1024
  });
  return JSON.parse(stdout);
}

async function reportsFor(region, functionName, startTime, endTime) {
  const reports = new Map();
  let nextToken;

  do {
    const args = [
      "logs", "filter-log-events",
      "--log-group-name", `/aws/lambda/${functionName}`,
      "--start-time", String(startTime),
      "--end-time", String(endTime),
      "--filter-pattern", '"REPORT"',
      "--interleaved"
    ];
    if (nextToken) args.push("--next-token", nextToken);

    const page = await aws(args, region);
    for (const event of page.events ?? []) {
      const match = event.message.match(REPORT_PATTERN);
      if (!match) continue;
      reports.set(match[1], {
        lambdaDurationMs: Number(match[2]),
        billedDurationMs: Number(match[3]),
        memorySizeMb: Number(match[4]),
        maxMemoryUsedMb: Number(match[5]),
        billedInitDurationMs: match[6] ? Number(match[6]) : null
      });
    }
    nextToken = page.nextToken;
  } while (nextToken);

  return reports;
}

async function main() {
  const files = process.argv.slice(2).filter((argument) => !argument.startsWith("-"));
  if (files.length === 0) {
    throw new Error("Uso: node scripts/collect-lambda-metrics.mjs <archivo-medicion.json> [...]");
  }

  const names = await functionNames();
  for (const relativeFile of files) {
    const file = path.resolve(ROOT, relativeFile);
    const run = JSON.parse(await readFile(file, "utf8"));
    const needed = new Set(
      run.samples.filter((sample) => sample.ok && sample.lambdaRequestId).map((sample) => sample.region)
    );

    for (const region of needed) {
      const startTime = new Date(run.startedAt).getTime() - 5 * 60 * 1000;
      const endTime = new Date(run.finishedAt).getTime() + 5 * 60 * 1000;
      let reports = new Map();

      for (let attempt = 0; attempt < 4; attempt += 1) {
        reports = await reportsFor(region, names[region], startTime, endTime);
        const matched = run.samples.filter(
          (sample) => sample.region === region && sample.ok && reports.has(sample.lambdaRequestId)
        ).length;
        const expected = run.samples.filter(
          (sample) => sample.region === region && sample.ok && sample.lambdaRequestId
        ).length;
        if (matched === expected) break;
        if (attempt < 3) await sleep(3000);
      }

      let enriched = 0;
      for (const sample of run.samples) {
        if (sample.region !== region) continue;
        const report = reports.get(sample.lambdaRequestId);
        if (!report) continue;
        Object.assign(sample, report);
        enriched += 1;
      }
      console.log(`${region}: ${enriched} muestras enriquecidas con REPORT de Lambda`);
    }

    await writeFile(file, `${JSON.stringify(run, null, 2)}\n`);
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
