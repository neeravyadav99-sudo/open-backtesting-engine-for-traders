#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { loadBars, tradingViewSymbolCandidates } from "./runtime/data.mjs";
import { buildDownloadPlan, downloadChartData, generateChartDataRequest, importManualChartData, resolveChartDataRequest } from "./runtime/datasets.mjs";
import { runOptimization } from "./runtime/optimizer.mjs";
import { cleanResultsLocks, resultSummary, writeBacktestRunFiles, writeOptimizationFiles } from "./runtime/reports.mjs";
import { buildRunContext, executeBacktestRun, loadRequestSecurityData, selectBacktestBars } from "./runtime/runContext.mjs";
import { pineHelperRegistrySummary } from "./runtime/pineHelpers.mjs";
import { analyzePine } from "./runtime/strategies.mjs";

const [command = "help", ...rawArgs] = process.argv.slice(2);
const args = parseArgs(rawArgs);

try {
  if (command === "backtest") {
    const result = await backtest(args);
    console.log(JSON.stringify(resultSummary(result), null, 2));
  } else if (command === "rerun") {
    const result = await rerun(args);
    console.log(JSON.stringify(resultSummary(result), null, 2));
  } else if (command === "optimize") {
    const summary = await optimize(args);
    console.log(JSON.stringify({
      totalRuns: summary.totalRuns,
      validation: summary.validation,
      bestByNetProfit: summary.bestByNetProfit?.result.metrics ?? null,
      bestByRobustScore: summary.bestByRobustScore
        ? {
            params: summary.bestByRobustScore.params,
            robustScore: summary.bestByRobustScore.robustScore,
            full: summary.bestByRobustScore.result.metrics,
            test: summary.bestByRobustScore.testResult?.metrics,
          }
        : null,
      bestParams: summary.bestByNetProfit?.params ?? null,
    }, null, 2));
  } else if (command === "analyze-pine") {
    const source = await pineSourceFromArgs(args);
    console.log(JSON.stringify(analyzePine(source), null, 2));
  } else if (command === "pine-helpers") {
    console.log(JSON.stringify(pineHelperRegistrySummary(), null, 2));
  } else if (command === "plan-download") {
    console.log(JSON.stringify({ ...buildDownloadPlan(args), chartDataResolution: resolveChartDataRequest(args) }, null, 2));
  } else if (command === "resolve-chart-data") {
    console.log(JSON.stringify(resolveChartDataRequest(args), null, 2));
  } else if (command === "chart-data-request") {
    console.log(JSON.stringify(generateChartDataRequest(args), null, 2));
  } else if (command === "import-chart-data") {
    console.log(JSON.stringify(await importManualChartData(args), null, 2));
  } else if (command === "download-data") {
    const result = await downloadChartData(args);
    console.log(JSON.stringify({
      downloadPlan: result.downloadPlan,
      metadata: result.metadata,
      datasetPath: result.datasetPath,
      csvPath: result.csvPath,
      metadataPath: result.metadataPath,
      fingerprintPath: result.fingerprintPath,
      ok: result.ok,
      warnings: result.warnings,
      errors: result.errors,
    }, null, 2));
  } else if (command === "clean-results-locks") {
    console.log(JSON.stringify(await cleanResultsLocks({ resultsDir: args.resultsDir ?? "results", removeTmp: args.removeTmp !== "false" }), null, 2));
  } else if (command === "serve") {
    const { startServer } = await import("./server.mjs");
    await startServer({ port: Number(args.port ?? 3000) });
  } else {
    printHelp();
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}

async function backtest(args) {
  const pineSource = await pineSourceFromArgs(args, false);
  const strategyName = args.strategy ?? (args.pine ? "pine:auto" : "preset:hull-suite");
  const result = await executeBacktestRun({ ...args, strategyName }, {
    pineSource,
    params: readParams(args),
  });
  await writeBacktestRunFiles(result, { latestDir: args.out ?? "results/latest" });
  return result;
}

async function optimize(args) {
  const pineSource = await pineSourceFromArgs(args, false);
  const strategyName = args.strategy ?? (args.pine ? "pine:auto" : "preset:hull-suite");
  const context = buildRunContext({ ...args, strategyName }, {
    pineSource,
    params: readParams(args),
  });
  if (context.runConfig.executionRoute === "blocked") {
    throw new Error(context.runConfig.routeReason ?? "Execution blocked by capability scanner.");
  }
  const loadedBars = await loadBars(context.dataRequest);
  const bars = selectBacktestBars(loadedBars, {
    from: context.dataRequest.from,
    to: context.dataRequest.to,
    warmupBars: context.dataRequest.warmupBars,
    requiredWarmupBars: context.dataRequest.requiredWarmupBars,
    strictWarmupValidation: context.dataRequest.strictWarmupValidation,
  });
  const security = await loadRequestSecurityData(context, pineSource, readParams(args));
  Object.assign(context.backtestConfig, security.backtestConfigPatch);
  Object.assign(context.runConfig, security.runConfigPatch);
  const gridPath = args.params ?? defaultGridPath(strategyName);
  const grid = JSON.parse(await readFile(resolve(gridPath), "utf8"));
  const summary = runOptimization({
    bars,
    strategyName,
    paramsGrid: grid,
    baseParams: readParams(args),
    config: context.backtestConfig,
    runConfig: context.runConfig,
    pineSource,
    validation: readValidation(args),
  });
  await writeOptimizationFiles(summary, args.out ?? "results/optimization");
  return summary;
}

async function rerun(args) {
  const configPath = args.config ?? args._?.[0];
  if (!configPath) throw new Error("Use: node src/cli.mjs rerun --config results/latest/run_config.json");
  const runConfig = JSON.parse(await readFile(resolve(configPath), "utf8"));
  const result = await executeBacktestRun({
    ...runConfig,
    source: runConfig.requestedSource ?? runConfig.source,
    symbol: runConfig.requestedSymbol,
    interval: runConfig.timeframe,
    from: runConfig.from,
    to: runConfig.to,
    capital: runConfig.initialCapital,
    commission: runConfig.commissionRate,
    strategyName: runConfig.strategyName,
    defaultQtyType: runConfig.defaultQtyType,
    defaultQtyValue: runConfig.defaultQtyValue,
    processOrdersOnClose: runConfig.processOrdersOnClose,
    calcOnOrderFills: runConfig.calcOnOrderFills,
    closeOpenAtEnd: runConfig.closeOpenAtEnd,
    marginSimulationEnabled: runConfig.marginSimulationEnabled,
    marginLongPct: runConfig.marginLongPct,
    marginShortPct: runConfig.marginShortPct,
    refreshTradingViewData: runConfig.refreshTradingViewData,
    includeRealtimeCandle: runConfig.includeRealtimeCandle,
    barMagnifierLowerTimeframe: runConfig.barMagnifierRequestedLowerTimeframe ?? runConfig.barMagnifierLowerTimeframe,
  }, {
    pineSource: runConfig.pineSource ?? "",
    params: runConfig.strategyParams ?? {},
  });
  await writeBacktestRunFiles(result, { latestDir: args.out ?? "results/latest" });
  return result;
}

async function loadBarsFromArgs(args) {
  return loadBars({
    source: args.source ?? "sample",
    csvPath: args.csv ? resolve(args.csv) : undefined,
    datasetPath: args.datasetPath,
    symbol: args.symbol ?? "BTCUSDT",
    interval: args.tf ?? args.interval ?? "1h",
    from: args.from,
    to: args.to,
    limit: args.limit,
    warmupBars: args.warmupBars,
    convert: args.convert,
    apiKey: args.cmcApiKey ?? args.apiKey,
    refreshTradingViewData: args.refreshTradingViewData,
    includeRealtimeCandle: args.includeRealtimeCandle,
    barMagnifierDataSource: args.barMagnifierDataSource,
    barMagnifierCsv: args.barMagnifierCsv,
    barMagnifierDatasetPath: args.barMagnifierDatasetPath,
  });
}

function readConfig(args, pineSource = "") {
  const strategyName = String(args.strategy ?? "");
  const pineSettings = strategyName === "pine:auto" || strategyName === "pine"
    ? analyzePine(pineSource)
    : {};
  const processOrdersOnClose = args.processOrdersOnClose !== undefined
    ? args.processOrdersOnClose === true || args.processOrdersOnClose === "true"
    : defaultProcessOrdersOnCloseFor(strategyName, pineSettings);
  return {
    symbol: args.symbol ?? "BTCUSDT",
    startingEquity: numberArg(args.capital, pineSettings.initialCapital ?? 10_000),
    commissionRate: numberArg(args.commission, pineSettings.commissionRate ?? 0),
    slippageTicks: numberArg(args.slippageTicks ?? args.slippage, pineSettings.slippageTicks ?? 0),
    tickSize: numberArg(args.tickSize, inferTickSize(args.symbol ?? "BTCUSDT")),
    defaultQtyPct: numberArg(args.qtyPct, pineSettings.defaultQtyValue ?? 100),
    allowShort: args.allowShort !== "false",
    allowedEntryDirection: pineSettings.allowedEntryDirection ?? args.allowedEntryDirection ?? "all",
    sizingMode: args.sizingMode ?? "equity",
    marketOrderFill: args.marketOrderFill ?? "next_open",
    processOrdersOnClose,
    sameBarRiskExit: args.sameBarRiskExit === true || args.sameBarRiskExit === "true",
    closeOpenAtEnd: args.closeOpenAtEnd === true || args.closeOpenAtEnd === "true",
    backtestFillLimitsAssumptionTicks: numberArg(args.backtestFillLimitsAssumptionTicks, pineSettings.backtestFillLimitsAssumptionTicks ?? 0),
    riskFreeRateAnnualPct: numberArg(args.riskFreeRateAnnualPct, 2),
    useBarMagnifier: args.useBarMagnifier === true || args.useBarMagnifier === "true" || pineSettings.useBarMagnifier === true,
    barMagnifierLowerTimeframe: args.barMagnifierLowerTimeframe ?? args.magnifierInterval ?? null,
    magnifierInterval: args.magnifierInterval ?? null,
    calcOnOrderFills: args.calcOnOrderFills === true || args.calcOnOrderFills === "true" || pineSettings.calcOnOrderFills === true,
    marginSimulationEnabled: args.marginSimulationEnabled === true || args.marginSimulationEnabled === "true",
    marginLongPct: numberArg(args.marginLongPct, pineSettings.marginLongPct ?? 100),
    marginShortPct: numberArg(args.marginShortPct, pineSettings.marginShortPct ?? 100),
    leverageLong: numberArg(args.leverageLong, 1),
    leverageShort: numberArg(args.leverageShort, 1),
    tradeStart: args.from ?? null,
    tradeEnd: args.to ?? null,
    refreshTradingViewData: args.refreshTradingViewData === true || args.refreshTradingViewData === "true",
    includeRealtimeCandle: args.includeRealtimeCandle === true || args.includeRealtimeCandle === "true",
  };
}

function cliDataInfo(bars, args) {
  return {
    requestedSource: args.source ?? "sample",
    resolvedSource: args.source ?? "sample",
    requestedSymbol: args.symbol ?? "BTCUSDT",
    resolvedSymbol: bars.find((bar) => bar.sourceSymbol)?.sourceSymbol ?? null,
    requestedFrom: args.from ?? null,
    requestedTo: args.to ?? null,
    bars: bars.length,
    first: bars[0]?.timestamp ?? null,
    last: bars.at(-1)?.timestamp ?? null,
    warning: isPlainAmbiguousTradingViewSymbol(args.symbol) && String(args.source ?? "").toLowerCase().match(/^(tradingview|tv)$/u)
      ? "TradingView parity requires exact chart symbol/exchange. SILVER can mean OANDA:XAGUSD, TVC:SILVER, CAPITALCOM:SILVER, etc."
      : null,
  };
}

function cliParityDiagnostics(result, args) {
  const cfg = result.config ?? {};
  const warnings = [];
  if (result.dataInfo?.warning) warnings.push(result.dataInfo.warning);
  warnings.push(...(cfg.tradingViewParityWarnings ?? []));
  if (cfg.useBarMagnifier) warnings.push("Bar Magnifier requested but lower timeframe data unavailable; using OHLC heuristic.");
  if (cfg.calcOnOrderFills) warnings.push("calc_on_order_fills is detected/requested but exact same-bar recalculation is not fully implemented.");
  if (cfg.marginSimulationEnabled === true) warnings.push(...(cfg.marginWarnings ?? []));
  if (cfg.marginSimulationEnabled === true || (result.marginCallCount ?? 0) > 0) {
    warnings.push("Margin simulation uses basic full-position liquidation approximation and may differ from TradingView partial margin-call behavior.");
  }
  return {
    sourceSymbol: result.dataInfo?.resolvedSymbol ?? null,
    requestedSymbol: args.symbol ?? "BTCUSDT",
    timeframe: args.tf ?? args.interval ?? "1h",
    dateRange: { from: args.from ?? null, to: args.to ?? null },
    processOrdersOnClose: cfg.processOrdersOnClose === true,
    marketOrderFill: cfg.processOrdersOnClose === true || cfg.marketOrderFill === "close" ? "bar_close" : "next_bar_open",
    slippageTicks: cfg.slippageTicks ?? 0,
    tickSize: cfg.tickSize ?? 0,
    commissionRate: cfg.commissionRate ?? 0,
    sizingMode: cfg.sizingMode ?? "equity",
    useBarMagnifier: cfg.useBarMagnifier === true,
    backtestFillLimitsAssumptionTicks: cfg.backtestFillLimitsAssumptionTicks ?? 0,
    marginSimulationEnabled: cfg.marginSimulationEnabled === true,
    marginLongPct: cfg.marginLongPct ?? 100,
    marginShortPct: cfg.marginShortPct ?? 100,
    marginMode: result.marginMode ?? (cfg.marginSimulationEnabled === true ? "basic" : "off"),
    marginCallCount: result.marginCallCount ?? 0,
    riskFreeRateAnnualPct: cfg.riskFreeRateAnnualPct ?? 2,
    warnings,
  };
}

function isPlainAmbiguousTradingViewSymbol(symbol) {
  const raw = String(symbol ?? "").trim();
  if (!raw || raw.includes(":")) return false;
  return tradingViewSymbolCandidates(raw).length > 1;
}

function inferTickSize(symbol) {
  const normalized = String(symbol ?? "").toUpperCase();
  if (normalized.includes("XAU") || normalized.includes("GOLD")) return 0.01;
  if (normalized.includes("XAG") || normalized.includes("SILVER")) return 0.001;
  if (normalized.includes("BTC")) return 0.01;
  if (normalized.includes("ETH")) return 0.01;
  return 0.01;
}

function defaultProcessOrdersOnCloseFor(strategyName, pineSettings = {}) {
  if (pineSettings.processOrdersOnClose !== undefined) return pineSettings.processOrdersOnClose;
  const normalized = String(strategyName ?? "").toLowerCase();
  const detected = String(pineSettings.detectedKind ?? "").toLowerCase();
  return (
    normalized.includes("metal-trend-flow") ||
    normalized.includes("metal-flow-breaker") ||
    normalized.includes("gaussian") ||
    detected === "metal_flow_breaker" ||
    detected === "metal_trend_flow" ||
    detected === "gaussian_channel"
  );
}

function readParams(args) {
  const reserved = new Set([
    "source",
    "csv",
    "chartDataSourceMode",
    "chartDataPath",
    "chartDataMetadataPath",
    "chartDataFingerprintPath",
    "chartDataSourceId",
    "chartDataExchange",
    "chartDataMismatchWarnings",
    "datasetPath",
    "symbol",
    "tf",
    "interval",
    "from",
    "to",
    "limit",
    "convert",
    "cmcApiKey",
    "apiKey",
    "strategy",
    "capital",
    "commission",
    "slippage",
    "slippageTicks",
    "tickSize",
    "quantityStep",
    "pointValue",
    "qtyPct",
    "allowShort",
    "sizingMode",
    "marketOrderFill",
    "processOrdersOnClose",
    "sameBarRiskExit",
    "closeOpenAtEnd",
    "backtestFillLimitsAssumptionTicks",
    "riskFreeRateAnnualPct",
    "useBarMagnifier",
    "barMagnifierLowerTimeframe",
    "magnifierInterval",
    "calcOnOrderFills",
    "marginSimulationEnabled",
    "marginLongPct",
    "marginShortPct",
    "leverageLong",
    "leverageShort",
    "warmupBars",
    "out",
    "params",
    "pine",
    "port",
    "walkForward",
    "trainRatio",
    "minTrades",
    "resultsDir",
    "removeTmp",
    "refreshTradingViewData",
    "includeRealtimeCandle",
    "barMagnifierDataSource",
    "barMagnifierCsv",
    "barMagnifierDatasetPath",
    "tradingViewSymbol",
    "tradingViewExchange",
    "tradingViewExchangeCode",
    "tradingViewExchangeName",
    "tradingViewName",
    "assetType",
    "currency",
    "session",
    "timezone",
    "screenshotProvided",
    "screenshotNotes",
    "userConfirmed",
    "allowSourceMismatch",
    "confirmSourceMismatch",
    "aiSafeMode",
    "aiGenerated",
    "strategyOrigin",
    "certificationProfile",
  ]);
  const params = {};
  for (const [key, value] of Object.entries(args)) {
    if (!reserved.has(key)) params[key] = numericIfPossible(value);
  }
  return params;
}

function defaultGridPath(strategyName) {
  const normalized = String(strategyName ?? "").toLowerCase();
  if (normalized.includes("hull")) return "configs/hull-suite-grid.json";
  if (normalized.includes("intraday-crypto-trend-runner")) return "configs/intraday-crypto-trend-runner-v1-grid.json";
  if (normalized.includes("gaussian-channel-1h-ls")) return "configs/gaussian-channel-1h-ls-grid.json";
  if (normalized.includes("metal-trend-flow") || normalized.includes("metal-flow-breaker")) return "configs/metal-trend-flow-grid.json";
  return "configs/hull-suite-grid.json";
}

async function pineSourceFromArgs(args, required = true) {
  if (!args.pine) {
    if (required) throw new Error("Use --pine <file>.");
    return "";
  }
  return readFile(resolve(args.pine), "utf8");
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

function numericIfPossible(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && value !== true ? parsed : value;
}

function numberArg(value, fallback) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function readValidation(args) {
  return {
    enabled: args.walkForward === true || args.walkForward === "true",
    trainRatio: numberArg(args.trainRatio, 0.7),
    minTrades: numberArg(args.minTrades, 3),
  };
}

function printHelp() {
  console.log(`TradingView-style local backtest engine

Commands:
  node src/cli.mjs backtest --source sample --strategy preset:hull-suite --symbol BTCUSDT
  node src/cli.mjs rerun --config results/latest/run_config.json
  node src/cli.mjs optimize --source sample --strategy preset:hull-suite --params configs/hull-suite-grid.json
  node src/cli.mjs analyze-pine --pine strategies/example-pine.pine
  node src/cli.mjs pine-helpers
  node src/cli.mjs plan-download --source binance_spot --symbol BTCUSDT --tf 1h --from 2017-11-14 --to 2026-05-25
  node src/cli.mjs download-data --source binance_spot --symbol BTCUSDT --tf 1h --from 2017-11-14 --to 2026-05-25
  node src/cli.mjs resolve-chart-data --source delta_exchange_india --symbol BTCUSDP --tf 5m --from 2021-05-25 --to 2026-05-25
  node src/cli.mjs chart-data-request --source delta_exchange_india --symbol BTCUSDP --tf 5m --from 2021-05-25 --to 2026-05-25
  node src/cli.mjs serve --port 3000
  node src/cli.mjs clean-results-locks

Useful sources:
  --source sample
  --source csv --csv path/to/tradingview.csv
  --source dataset --datasetPath "../all charts data\\binance_spot\\BTCUSDT\\1h"
  --source binance --symbol BTCUSDT --tf 1h --from 2024-01-01 --to 2024-06-01

Start from WORK folder:
  cd open-backtesting-engine-for-traders
  node src/cli.mjs serve --port 3000

If port 3000 is busy:
  stop the old server, or run: node src/cli.mjs serve --port 3001
`);
}
