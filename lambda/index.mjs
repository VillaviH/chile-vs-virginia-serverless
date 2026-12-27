import { createHash } from "node:crypto";

const initializedAt = performance.now();
let coldStart = true;

const workUnits = Number.parseInt(process.env.WORK_UNITS ?? "100000", 10);
const region = process.env.APP_REGION ?? "unknown";
const memoryMb = Number.parseInt(process.env.AWS_LAMBDA_FUNCTION_MEMORY_SIZE ?? "0", 10);
const corsAllowedOrigin = process.env.CORS_ALLOWED_ORIGIN ?? "*";

function jsonResponse(statusCode, body, extraHeaders = {}) {
  return {
    statusCode,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "timing-allow-origin": "*",
      "access-control-allow-origin": corsAllowedOrigin,
      "access-control-allow-methods": "GET,OPTIONS",
      "access-control-allow-headers": "content-type",
      "access-control-expose-headers": "Server-Timing",
      ...extraHeaders
    },
    body: JSON.stringify(body)
  };
}

function runFixedWork() {
  let value = Buffer.from("chile-vs-virginia-serverless");
  for (let index = 0; index < workUnits; index += 1) {
    value = createHash("sha256").update(value).digest();
  }
  return value.toString("hex");
}

export const handler = async (event, context) => {
  const handlerStartedAt = performance.now();
  const isColdStart = coldStart;
  coldStart = false;

  const path = event.path ?? event.rawPath ?? event.requestContext?.http?.path ?? "/ping";
  if (path !== "/ping" && path !== "/work") {
    return jsonResponse(404, { error: "Ruta no encontrada", path });
  }

  let digest;
  if (path === "/work") {
    digest = runFixedWork();
  }

  const handlerDurationMs = performance.now() - handlerStartedAt;
  const body = {
    ok: true,
    region,
    route: path,
    requestId: context.awsRequestId,
    coldStart: isColdStart,
    initDurationMs: isColdStart ? Number((handlerStartedAt - initializedAt).toFixed(3)) : 0,
    handlerDurationMs: Number(handlerDurationMs.toFixed(3)),
    memoryMb,
    workUnits: path === "/work" ? workUnits : 0,
    digest,
    timestamp: new Date().toISOString()
  };

  return jsonResponse(200, body, {
    "server-timing": `app;dur=${handlerDurationMs.toFixed(3)}`
  });
};
