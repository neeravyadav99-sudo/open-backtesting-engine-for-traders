import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";

const script = resolve("scripts/fetch-chart-data.mjs");
const allCharts = resolve("..", "all charts data");

testMissingParams();
testRejectsOutsideOutput();
testUnsupportedDeltaHonest();

console.log("fetch-chart-data.regression: ok");

function run(args) {
  return spawnSync(process.execPath, [script, ...args], {
    cwd: resolve("."),
    encoding: "utf8",
  });
}

function output(result) {
  return `${result.stdout}\n${result.stderr}`;
}

function testMissingParams() {
  const result = run(["--exchange", "binance_spot"]);
  assert.notEqual(result.status, 0);
  assert.match(output(result), /missing_params|Missing required argument/u);
}

function testRejectsOutsideOutput() {
  const result = run([
    "--exchange", "binance_spot",
    "--symbol", "BTCUSDT",
    "--marketType", "spot",
    "--timeframe", "1h",
    "--from", "2025-01-01",
    "--to", "2025-01-02",
    "--out", resolve("data"),
  ]);
  assert.notEqual(result.status, 0);
  assert.match(output(result), /output_outside_all_charts_data|must stay inside/u);
}

function testUnsupportedDeltaHonest() {
  const result = run([
    "--exchange", "delta_exchange_india",
    "--symbol", "BTCUSDP",
    "--marketType", "perpetual",
    "--timeframe", "5m",
    "--from", "2024-01-01",
    "--to", "2024-01-02",
    "--out", allCharts,
  ]);
  assert.notEqual(result.status, 0);
  assert.match(output(result), /unsupported_source/u);
  assert.match(output(result), /Delta Exchange India downloader is not implemented\. No data was downloaded\./u);
  assert.doesNotMatch(output(result), /binance_spot|Binance Spot/u);
}
