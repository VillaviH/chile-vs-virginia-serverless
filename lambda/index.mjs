import { createHash } from "node:crypto";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, GetCommand, PutCommand } from "@aws-sdk/lib-dynamodb";

const initializedAt = performance.now();
let coldStart = true;

const workUnits = Number.parseInt(process.env.WORK_UNITS ?? "100000", 10);
const region = process.env.APP_REGION ?? "unknown";
const memoryMb = Number.parseInt(process.env.AWS_LAMBDA_FUNCTION_MEMORY_SIZE ?? "0", 10);
const corsAllowedOrigin = process.env.CORS_ALLOWED_ORIGIN ?? "*";
const tableName = process.env.TABLE_NAME ?? "";
const readKey = "benchmark#read";
const writeKey = "benchmark#write";
const payload = "x".repeat(512);

const dynamo = DynamoDBDocumentClient.from(new DynamoDBClient({}), {
  marshallOptions: { removeUndefinedValues: true }
});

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

async function runDatabaseOperation(path, requestId) {
  const startedAt = performance.now();

  if (path === "/db-read") {
    const result = await dynamo.send(new GetCommand({
      TableName: tableName,
      Key: { pk: readKey },
      ConsistentRead: false
    }));
    return {
      operation: "read",
      itemFound: Boolean(result.Item),
      itemDigest: result.Item
        ? createHash("sha256").update(JSON.stringify(result.Item)).digest("hex")
        : null,
      dynamoLatencyMs: Number((performance.now() - startedAt).toFixed(3))
    };
  }

  const item = {
    pk: writeKey,
    payload,
    requestId,
    updatedAt: new Date().toISOString()
  };
  await dynamo.send(new PutCommand({ TableName: tableName, Item: item }));
  return {
    operation: "write",
    itemBytes: Buffer.byteLength(JSON.stringify(item)),
    dynamoLatencyMs: Number((performance.now() - startedAt).toFixed(3))
  };
}

export const handler = async (event, context) => {
  const handlerStartedAt = performance.now();
  const isColdStart = coldStart;
  coldStart = false;

  const path = event.path ?? event.rawPath ?? event.requestContext?.http?.path ?? "/ping";
  const supportedRoutes = ["/ping", "/work", "/db-read", "/db-write"];
  if (!supportedRoutes.includes(path)) {
    return jsonResponse(404, { error: "Ruta no encontrada", path });
  }

  let digest;
  let database;
  if (path === "/work") {
    digest = runFixedWork();
  } else if (path === "/db-read" || path === "/db-write") {
    try {
      database = await runDatabaseOperation(path, context.awsRequestId);
    } catch (error) {
      return jsonResponse(500, {
        ok: false,
        region,
        route: path,
        requestId: context.awsRequestId,
        error: error.name,
        message: error.message
      });
    }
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
    dynamoLatencyMs: database?.dynamoLatencyMs ?? null,
    operation: database?.operation ?? null,
    itemFound: database?.itemFound ?? null,
    itemDigest: database?.itemDigest ?? null,
    itemBytes: database?.itemBytes ?? null,
    memoryMb,
    workUnits: path === "/work" ? workUnits : 0,
    digest,
    timestamp: new Date().toISOString()
  };

  return jsonResponse(200, body, {
    "server-timing": `app;dur=${handlerDurationMs.toFixed(3)}`
  });
};
