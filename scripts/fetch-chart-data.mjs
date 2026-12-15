#!/usr/bin/env node
import { mkdir } from "node:fs/promises";
import { isAbsolute, relative, resolve } from "node:path";

import { ALL_CHARTS_DATA_DIR, downloadChartData } from "../src/runtime/datasets.mjs";

const args = parseArgs(process.argv.slice(2));

try {
  const request = buildRequest(args);
  await mkdir(ALL_CHARTS_DATA_DIR, { recursive: true });
  const result = await downloadChartData(request);
  if (result.ok === false) {
    console.error(JSON.stringify({
      ok: false,
      reason: result.reason ?? "download_failed",
      message: result.message,
      sourceId: result.sourceId,
      symbol: result.symbol,
      timeframe: result.timeframe,
      errors: result.errors ?? [],
    }, null, 2));
    process.exitCode = 1;
  } else {
    console.log(JSON.stringify({
      ok: true,
      sourceId: result.metadata.sourceId,
      exchange: result.metadata.exchange,
      symbol: result.metadata.symbol,
      marketType: result.metadata.marketType,
      timeframe: result.metadata.timeframe,
      requestedFrom: result.metadata.requestedFrom,
      requestedTo: result.metadata.requestedTo,
      actualFrom: result.metadata.actualFrom,
      actualTo: result.metadata.actualTo,
      candleCount: result.metadata.candleCount,
      candlesCsv: result.csvPath,
      metadata: result.metadataPath,
      candleFingerprint: result.fingerprintPath,
      warnings: result.metadata.warnings ?? [],
    }, null, 2));
  }
} catch (error) {
  console.error(JSON.stringify({
    ok: false,
    reason: error?.code ?? "fetch_chart_data_failed",
    message: error instanceof Error ? error.message : String(error),
  }, null, 2));
  process.exitCode = 1;
}

function buildRequest(values) {
  const sourceId = values.exchange ?? values.sourceId ?? values.source;
  const missing = [
    sourceId ? null : "exchange/sourceId",
    ...["symbol", "marketType", "timeframe", "from", "to"].filter((key) => !values[key]),
  ].filter(Boolean);
  if (missing.length > 0) {
    const error = new Error(`Missing required argument(s): ${missing.join(", ")}`);
    error.code = "missing_params";
    throw error;
  }
  const out = assertInsideAllCharts(values.out ?? ALL_CHARTS_DATA_DIR);
  const source = sourceId;
  return {
    source,
    sourceId: source,
    exchange: source,
    symbol: values.symbol,
    marketType: values.marketType,
    timeframe: values.timeframe,
    tf: values.timeframe,
    from: values.from,
    to: values.to,
    out,
    fetchCommand: process.argv.map((part) => /\s/u.test(part) ? `"${part.replace(/"/gu, "\\\"")}"` : part).join(" "),
  };
}

function assertInsideAllCharts(out) {
  const base = resolve(ALL_CHARTS_DATA_DIR);
  const target = resolve(out);
  const rel = relative(base, target);
  if (rel === "" || (!rel.startsWith("..") && !isAbsolute(rel))) return target;
  const error = new Error(`Output directory must stay inside ${ALL_CHARTS_DATA_DIR}`);
  error.code = "output_outside_all_charts_data";
  throw error;
}

function parseArgs(values) {
  const out = {};
  for (let i = 0; i < values.length; i += 1) {
    const token = values[i];
    if (!token.startsWith("--")) continue;
    const key = token.slice(2);
    const next = values[i + 1];
    if (next && !next.startsWith("--")) {
      out[key] = next;
      i += 1;
    } else {
      out[key] = true;
    }
  }
  return out;
}
