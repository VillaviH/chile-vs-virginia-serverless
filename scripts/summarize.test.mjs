import test from "node:test";
import assert from "node:assert/strict";
import { latencyStats, percentile } from "./summarize.mjs";

test("percentile usa nearest-rank", () => {
  const values = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100];
  assert.equal(percentile(values, 50), 50);
  assert.equal(percentile(values, 95), 100);
  assert.equal(percentile([], 95), null);
});

test("latencyStats resume los valores", () => {
  assert.deepEqual(latencyStats([10, 20, 30]), {
    count: 3,
    min: 10,
    mean: 20,
    p50: 20,
    p95: 30,
    p99: 30,
    max: 30
  });
  assert.equal(latencyStats([]).count, 0);
});
