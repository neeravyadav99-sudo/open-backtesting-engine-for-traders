import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { dirname, extname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runBacktest } from "./runtime/backtest.mjs";
import { loadBars, parseCsv, tradingViewSymbolCandidates } from "./runtime/data.mjs";
import { runOptimization } from "./runtime/optimizer.mjs";
import { isWriteLockError, writeBacktestRunFiles, writeFailureWarning, writeOptimizationFiles } from "./runtime/reports.mjs";
import { buildRunContext, finalizeBacktestResult, loadBarMagnifierData, loadRequestSecurityData, selectBacktestBars } from "./runtime/runContext.mjs";
import { analyzePine, createStrategy } from "./runtime/strategies.mjs";

const ROOT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const PUBLIC_DIR = join(ROOT_DIR, "public");
const RESULTS_DIR = join(ROOT_DIR, "results");
const MAX_JSON_BODY_BYTES = 100 * 1024 * 1024;
const ENGINE_VERSION = JSON.parse(await readFile(join(ROOT_DIR, "package.json"), "utf8")).version ?? "0.0.0";
const BUILD_LABEL = `WORK_ACCURACY_20261006/${ENGINE_VERSION}`;
const PREMIUM_BAR_MAGNIFIER_WARNING = "TradingView Bar Magnifier/use_bar_magnifier is a premium feature and is intentionally not simulated; using the standard OHLC broker emulator.";

export async function startServer({ port = 3000 } = {}) {
  assertWorkCwd();
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", `http://${req.headers.host}`);
      if (req.method === "GET" && url.pathname === "/api/health") {
        return json(res, { ok: true });
      }
      if (req.method === "POST" && url.pathname === "/api/analyze-pine") {
        const body = await readJson(req);
        return json(res, analyzePine(body.pineSource ?? ""));
      }
      if (req.method === "POST" && url.pathname === "/api/backtest") {
        const body = await readJson(req);
        const result = await runBacktestRequest(body);
        await writeBacktestRunFiles(result, {
          resultsDir: RESULTS_DIR,
          latestDir: join(RESULTS_DIR, "latest"),
          canonicalRoot: join(RESULTS_DIR, "runs"),
        });
        return json(res, result);
      }
      if (req.method === "POST" && url.pathname === "/api/chart-data") {
        const body = await readJson(req);
        const result = await chartDataRequest(body);
        return json(res, result);
      }
      if (req.method === "POST" && url.pathname === "/api/optimize") {
        const body = await readJson(req);
        const context = buildRunContext(body, { pineSource: body.pineSource ?? "", params: body.params ?? {} });
        if (context.runConfig.executionRoute === "blocked") {
          throw new Error(context.runConfig.routeReason ?? "Execution blocked by capability scanner.");
        }
        const loadedBars = await barsFromBody(body, context.runConfig.certificationProfile);
        const bars = selectBacktestBars(loadedBars, {
          from: context.dataRequest.from,
          to: context.dataRequest.to,
          warmupBars: context.dataRequest.warmupBars,
          requiredWarmupBars: context.dataRequest.requiredWarmupBars,
          strictWarmupValidation: context.dataRequest.strictWarmupValidation,
        });
        const security = await loadRequestSecurityData(context, body.pineSource ?? "", body.params ?? {});
        Object.assign(context.backtestConfig, security.backtestConfigPatch);
        Object.assign(context.runConfig, security.runConfigPatch);
        const summary = runOptimization({
          bars,
          strategyName: body.strategyName ?? "pine:auto",
          paramsGrid: body.paramsGrid ?? defaultGrid(body),
          baseParams: body.params ?? {},
          config: context.backtestConfig,
          runConfig: context.runConfig,
          pineSource: body.pineSource ?? "",
          validation: validationFromBody(body),
        });
        await writeOptimizationFiles(summary, join(RESULTS_DIR, "optimization"));
        return json(res, {
          totalRuns: summary.totalRuns,
          validation: summary.validation,
          bestByNetProfit: simplifyOptimizationRun(summary.bestByNetProfit),
          bestBySharpe: simplifyOptimizationRun(summary.bestBySharpe),
          bestByRobustScore: simplifyOptimizationRun(summary.bestByRobustScore),
          runs: summary.runs
            .map((run) => ({
              params: run.params,
              metrics: run.result.metrics,
              robustScore: run.robustScore,
              trainMetrics: run.trainResult?.metrics,
              testMetrics: run.testResult?.metrics,
              runFingerprint: run.result?.runFingerprint,
              candleFingerprint: run.result?.candleFingerprint,
              researchSafetyLabels: run.result?.researchSafetyLabels ?? [],
              safety: run.safety ?? null,
            }))
            .sort((a, b) => (b.robustScore ?? b.metrics.netProfit) - (a.robustScore ?? a.metrics.netProfit))
            .slice(0, 100),
        });
      }
      return serveStatic(url.pathname, res);
    } catch (error) {
      return json(res, serverErrorPayload(error), 400);
    }
  });

  await new Promise((resolveListen, rejectListen) => {
    server.once("error", rejectListen);
    server.listen(port, "127.0.0.1", () => {
      server.off("error", rejectListen);
      resolveListen();
    });
  }).catch((error) => {
    if (error?.code === "EADDRINUSE") {
      const message = [
        `Port ${port} is already in use.`,
        "Stop the old server process, or start another port:",
        `cd ${ROOT_DIR}`,
        `node src/cli.mjs serve --port ${Number(port) + 1}`,
      ].join("\n");
      const wrapped = new Error(message);
      wrapped.code = error.code;
      throw wrapped;
    }
    throw error;
  });
  console.log([
    "Serving Backtest Engine from:",
    process.cwd(),
    `Public UI: ${PUBLIC_DIR}`,
    `Results: ${RESULTS_DIR}`,
    `Port: ${port}`,
    `Engine build: ${BUILD_LABEL}`,
    `Backtest engine running at http://localhost:${port}`,
  ].join("\n"));
  return server;
}

function assertWorkCwd() {
  const expected = ROOT_DIR;
  if (resolve(process.cwd()).toLowerCase() !== resolve(expected).toLowerCase()) {
    throw new Error(`Please start server from ${expected}`);
  }
}

function serverErrorPayload(error) {
  console.error("SERVER ERROR:", error.stack || error);
  const message = error instanceof Error ? error.message : String(error);
  const payload = { error: message };
  if (isWriteLockError(error)) {
    return {
      ...payload,
      code: error.code,
      writeFailure: writeFailureWarning(error, error.path ?? join(RESULTS_DIR, "latest")),
    };
  }
  return payload;
}

function simplifyOptimizationRun(run) {
  if (!run) return null;
  return {
    params: run.params,
    metrics: run.result.metrics,
    robustScore: run.robustScore,
    trainMetrics: run.trainResult?.metrics,
    testMetrics: run.testResult?.metrics,
  };
}

async function runBacktestRequest(body) {
  const signalDebugRows = [];
  const debugEnabled = body.debugMode === true || body.debugMode === "true" || body.signalDebug === true || body.signalDebug === "true";
  const strategyParams = debugEnabled ? { ...(body.params ?? {}), __debugRows: signalDebugRows } : (body.params ?? {});
  const context = buildRunContext(body, { pineSource: body.pineSource ?? "", params: body.params ?? {} });
  if (context.runConfig.executionRoute === "blocked") {
    throw new Error(context.runConfig.routeReason ?? "Execution blocked by capability scanner.");
  }
  const loadedBars = await barsFromBody(body, context.runConfig.certificationProfile);
  const bars = selectBacktestBars(loadedBars, {
    from: context.dataRequest.from,
    to: context.dataRequest.to,
    warmupBars: context.dataRequest.warmupBars,
    requiredWarmupBars: context.dataRequest.requiredWarmupBars,
    strictWarmupValidation: context.dataRequest.strictWarmupValidation,
  });
  const security = await loadRequestSecurityData(context, body.pineSource ?? "", body.params ?? {});
  Object.assign(context.backtestConfig, security.backtestConfigPatch);
  Object.assign(context.runConfig, security.runConfigPatch);
  const magnifier = await loadBarMagnifierData(context);
  Object.assign(context.backtestConfig, magnifier.backtestConfigPatch);
  Object.assign(context.runConfig, magnifier.runConfigPatch);
  const strategy = createStrategy(body.strategyName ?? "pine:auto", strategyParams, body.pineSource ?? "");
  const result = runBacktest({ bars, strategy, config: context.backtestConfig });
  const finalized = finalizeBacktestResult({ result, bars, runConfig: context.runConfig, pineSource: body.pineSource ?? "", strategyParams: body.params ?? {} });
  if (debugEnabled) finalized.signalDebugRows = signalDebugRows;
  return finalized;
}

async function chartDataRequest(body) {
  const bars = await barsFromBody({ ...body, warmupBars: 0 });
  const info = dataInfo(bars, body);
  info.interval = body.interval ?? "1h";
  info.marketType = marketTypeFromInfo(info, body.marketType);
  return {
    dataInfo: info,
    bars: bars.map((bar) => ({
      timestamp: bar.timestamp,
      open: bar.open,
      high: bar.high,
      low: bar.low,
      close: bar.close,
      volume: bar.volume ?? 0,
      synthetic: bar.synthetic === true,
    })),
  };
}

export function buildLoadBarsOptions(body, certificationProfile = "none") {
  const requestedSource = String(body.source ?? "").toLowerCase();
  const source = resolveSource(body.source, body.symbol);
  
  if (requestedSource === "dataset") {
    return {
      source: "dataset",
      datasetPath: body.datasetPath,
      interval: body.interval ?? "1h",
      from: body.from,
      to: body.to,
      warmupBars: body.warmupBars,
    };
  }
  
  const fromMs = parseOptionalDate(body.from, "From date");
  const toMs = parseOptionalDate(body.to, "To date");
  if (fromMs !== null && toMs !== null && fromMs > toMs) {
    throw new Error("From date To date se baad me hai. Date range ko sahi karo.");
  }
  
  return {
    source,
    datasetPath: body.datasetPath,
    symbol: body.symbol ?? "BTCUSDT",
    interval: body.interval ?? "1h",
    from: body.from,
    to: body.to,
    limit: positiveInteger(body.limit ?? 700, "Bars"),
    warmupBars: defaultWarmupBars(source, body),
    convert: body.convert ?? "USD",
    apiKey: body.apiKey,
    refreshTradingViewData: body.refreshTradingViewData === true || body.refreshTradingViewData === "true",
    includeRealtimeCandle: body.includeRealtimeCandle === true || body.includeRealtimeCandle === "true",
    certificationProfile,
  };
}

async function barsFromBody(body, certificationProfile = "none") {
  const requestedSource = String(body.source ?? "").toLowerCase();
  
  // Restore source validation before CSV early returns
  resolveSource(body.source, body.symbol);

  if (requestedSource === "csv") {
    if (!body.csvText || typeof body.csvText !== "string") {
      throw new Error("CSV source selected hai, par CSV data box empty hai. Sample ya Binance choose karo, ya CSV candles paste karo.");
    }
    const bars = parseCsv(body.csvText);
    if (bars.length === 0) {
      throw new Error("CSV parse hua, lekin candles nahi mili. Header format use karo: time,open,high,low,close,volume");
    }
    return bars;
  }
  if (body.csvText) return parseCsv(body.csvText);

  return loadBars(buildLoadBarsOptions(body, certificationProfile));
}

function defaultWarmupBars(source, body) {
  if (!body.from) return 0;
  const normalizedSource = String(source ?? "").toLowerCase();
  if (normalizedSource !== "tradingview" && normalizedSource !== "tv") return 0;
  if (body.warmupBars !== undefined && body.warmupBars !== null && body.warmupBars !== "") {
    return nonNegativeInteger(body.warmupBars, "Warmup bars");
  }
  const normalizedInterval = String(body.interval ?? "1d").toLowerCase();
  if (normalizedInterval === "1d" || normalizedInterval === "d") return 5000;
  if (normalizedInterval.endsWith("h")) return 3000;
  return 1500;
}

function resolveSource(source, symbol) {
  const normalizedSource = String(source ?? "sample").toLowerCase();
  const normalizedSymbol = String(symbol ?? "").trim().toUpperCase();
  const allowedSources = [
    "sample",
    "csv",
    "dataset",
    "binance",
    "coinmarketcap",
    "cmc",
    "cryptocompare",
    "cc",
    "yahoo",
    "yf",
    "yahoo-finance",
    "stooq",
    "stooq-spot",
    "metalspot",
    "tradingview",
    "tv",
  ];
  if (!allowedSources.includes(normalizedSource)) {
    throw new Error(`Data source invalid hai: ${source}.`);
  }
  if (isMetalSymbol(normalizedSymbol) && !["csv", "dataset", "tradingview", "tv", "stooq", "stooq-spot", "metalspot", "yahoo", "yf", "yahoo-finance"].includes(normalizedSource)) {
    return "tradingview";
  }
  return normalizedSource;
}

function isMetalSymbol(symbol) {
  return ["GOLD", "XAU", "XAUUSD", "XAU/USD", "GC=F", "SILVER", "XAG", "XAGUSD", "XAG/USD", "SI=F"].includes(symbol);
}

function configFromBody(body) {
  const strategyName = String(body.strategyName ?? "");
  const pineSettings = strategyName === "pine:auto" || strategyName === "pine"
    ? analyzePine(body.pineSource ?? "")
    : {};
  const defaultProcessOrdersOnClose =
    body.processOrdersOnClose !== undefined
      ? body.processOrdersOnClose === true || body.processOrdersOnClose === "true"
      : defaultProcessOrdersOnCloseFor(strategyName, pineSettings);
  const requestedBarMagnifier = body.useBarMagnifier === true || body.useBarMagnifier === "true" || pineSettings.useBarMagnifier === true;
  return {
    symbol: body.symbol ?? "BTCUSDT",
    startingEquity: positiveNumber(body.capital ?? pineSettings.initialCapital ?? 10_000, "Capital"),
    commissionRate: nonNegativeNumber(body.commission ?? pineSettings.commissionRate ?? 0, "Commission"),
    slippageTicks: nonNegativeInteger(body.slippageTicks ?? body.slippage ?? pineSettings.slippageTicks ?? 0, "Slippage ticks"),
    tickSize: nonNegativeNumber(body.tickSize ?? inferTickSize(body.symbol ?? "BTCUSDT"), "Tick size"),
    defaultQtyType: body.defaultQtyType ?? pineSettings.defaultQtyType ?? "percent_of_equity",
    defaultQtyValue: positiveNumber(body.defaultQtyValue ?? body.qtyPct ?? pineSettings.defaultQtyValue ?? 100, "Default quantity"),
    defaultQtyPct: positiveNumber(body.qtyPct ?? pineSettings.defaultQtyValue ?? 100, "Qty %"),
    allowShort: body.allowShort === undefined ? true : body.allowShort === true || body.allowShort === "true",
    allowedEntryDirection: pineSettings.allowedEntryDirection ?? body.allowedEntryDirection ?? "all",
    sizingMode: oneOf(body.sizingMode ?? "equity", ["equity", "initial"], "Sizing mode"),
    marketOrderFill: oneOf(body.marketOrderFill ?? "next_open", ["next_open", "close"], "Market order fill"),
    processOrdersOnClose: defaultProcessOrdersOnClose,
    sameBarRiskExit: body.sameBarRiskExit === true || body.sameBarRiskExit === "true",
    closeOpenAtEnd: body.closeOpenAtEnd === true || body.closeOpenAtEnd === "true",
    backtestFillLimitsAssumptionTicks: nonNegativeInteger(body.backtestFillLimitsAssumptionTicks ?? pineSettings.backtestFillLimitsAssumptionTicks ?? 0, "Limit fill assumption"),
    riskFreeRateAnnualPct: nonNegativeNumber(body.riskFreeRateAnnualPct ?? 2, "Risk-free rate"),
    useBarMagnifier: false,
    requestedBarMagnifier,
    tradingViewParityWarnings: requestedBarMagnifier ? [PREMIUM_BAR_MAGNIFIER_WARNING] : [],
    magnifierInterval: body.magnifierInterval ?? null,
    calcOnOrderFills: body.calcOnOrderFills === true || body.calcOnOrderFills === "true" || pineSettings.calcOnOrderFills === true,
    marginSimulationEnabled: body.marginSimulationEnabled === true || body.marginSimulationEnabled === "true",
    marginLongPct: positiveNumber(body.marginLongPct ?? pineSettings.marginLongPct ?? 100, "Margin long"),
    marginShortPct: positiveNumber(body.marginShortPct ?? pineSettings.marginShortPct ?? 100, "Margin short"),
    leverageLong: nonNegativeNumber(body.leverageLong ?? 1, "Long leverage"),
    leverageShort: nonNegativeNumber(body.leverageShort ?? 1, "Short leverage"),
    pyramiding: nonNegativeInteger(body.pyramiding ?? pineSettings.pyramiding ?? 0, "Pyramiding"),
    tradeStart: body.from ?? null,
    tradeEnd: body.to ?? null,
    refreshTradingViewData: body.refreshTradingViewData === true || body.refreshTradingViewData === "true",
    includeRealtimeCandle: body.includeRealtimeCandle === true || body.includeRealtimeCandle === "true",
  };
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

function validationFromBody(body) {
  const enabled = body.walkForward === true || body.walkForward === "true";
  if (!enabled) return { enabled: false, trainRatio: 0.7, minTrades: 3 };
  return {
    enabled,
    trainRatio: boundedNumber(body.trainRatio ?? 0.7, 0.2, 0.9, "Train ratio"),
    minTrades: nonNegativeNumber(body.minTrades ?? 3, "Min trades"),
  };
}

function dataInfo(bars, body) {
  const resolvedSource = resolveSource(body.source ?? "sample", body.symbol ?? "");
  const first = bars[0]?.timestamp ?? null;
  const last = bars.at(-1)?.timestamp ?? null;
  const syntheticBars = bars.filter((bar) => bar.synthetic).length;
  const freshness = bars?.dataFreshness ?? {};
  const warnings = [];
  const requestedSource = String(body.source ?? "sample").toLowerCase();
  if (first && body.from && first.slice(0, 10) > String(body.from).slice(0, 10)) {
    warnings.push(`Requested ${body.from}, lekin data ${first.slice(0, 10)} se available hai.`);
  }
  if (resolvedSource !== requestedSource) {
    warnings.push(`Metal symbol auto-routed from ${body.source ?? "sample"} to ${resolvedSource}.`);
  }
  if ((resolvedSource === "tradingview" || resolvedSource === "tv") && isPlainAmbiguousTradingViewSymbol(body.symbol)) {
    warnings.push("TradingView parity requires exact chart symbol/exchange. SILVER can mean OANDA:XAGUSD, TVC:SILVER, CAPITALCOM:SILVER, etc.");
  }
  return {
    requestedSource: body.source ?? "sample",
    resolvedSource,
    requestedSymbol: body.symbol ?? "BTCUSDT",
    resolvedSymbol: bars.find((bar) => bar.sourceSymbol)?.sourceSymbol ?? null,
    requestedFrom: body.from ?? null,
    requestedTo: body.to ?? null,
    bars: bars.length,
    first,
    last,
    syntheticBars,
    ...freshness,
    warning: warnings.length > 0 ? warnings.join(" ") : null,
  };
}

function parityDiagnostics({ body, result, dataInfo: info }) {
  const cfg = result.config ?? {};
  const sourceSymbol = info?.resolvedSymbol ?? null;
  const requestedSymbol = info?.requestedSymbol ?? body.symbol ?? cfg.symbol ?? "UNKNOWN";
  const warnings = [];
  if ((info?.resolvedSource === "tradingview" || info?.resolvedSource === "tv") && isPlainAmbiguousTradingViewSymbol(requestedSymbol)) {
    warnings.push("Exact TradingView parity requires the same chart exchange prefix. Plain symbols are aliases only.");
  }
  if (sourceSymbol && requestedSymbol && String(requestedSymbol).includes(":") && sourceSymbol !== requestedSymbol) {
    warnings.push(`Resolved sourceSymbol ${sourceSymbol} does not match requested TradingView chart symbol ${requestedSymbol}.`);
  }
  if (cfg.useBarMagnifier) {
    if (result.barMagnifierMode === "lower_tf") {
      warnings.push("Bar Magnifier uses lower-timeframe candles when available; exact TradingView Bar Magnifier parity is not guaranteed.");
    } else {
      warnings.push("Bar Magnifier requested but lower timeframe data unavailable; using OHLC heuristic.");
    }
  }
  if (cfg.calcOnOrderFills) {
    warnings.push("calc_on_order_fills uses synthetic OHLC ticks; same-bar recalculation remains approximate in the non-premium broker model.");
  }
  if (cfg.marginSimulationEnabled === true || (result.marginCallCount ?? 0) > 0) {
    warnings.push("Margin simulation uses basic full-position liquidation approximation and may differ from TradingView partial margin-call behavior.");
  }
  if (cfg.slippagePct) {
    warnings.push("Legacy percent slippage was supplied. TradingView parity uses fixed ticks via slippageTicks and tickSize.");
  }
  warnings.push(...(cfg.tradingViewParityWarnings ?? []));
  return {
    requestedSymbol,
    resolvedSymbol: sourceSymbol,
    source: info?.resolvedSource ?? body.source ?? "sample",
    sourceSymbol,
    requestedSymbol,
    timeframe: body.interval ?? body.tf ?? "1h",
    initialCapital: cfg.startingEquity ?? 0,
    defaultQtyType: cfg.defaultQtyType ?? "percent_of_equity",
    defaultQtyValue: cfg.defaultQtyValue ?? cfg.defaultQtyPct ?? 100,
    commission: cfg.commissionRate ?? 0,
    dateRange: { from: body.from ?? null, to: body.to ?? null },
    processOrdersOnClose: cfg.processOrdersOnClose === true,
    calcOnOrderFills: cfg.calcOnOrderFills === true,
    marketOrderFill: cfg.processOrdersOnClose === true || cfg.marketOrderFill === "close" ? "bar_close" : "next_bar_open",
    marketOrderFillMode: cfg.processOrdersOnClose === true || cfg.marketOrderFill === "close" ? "bar_close" : "next_bar_open",
    slippageTicks: cfg.slippageTicks ?? 0,
    tickSize: cfg.tickSize ?? 0,
    commissionRate: cfg.commissionRate ?? 0,
    sizingMode: cfg.sizingMode ?? "equity",
    useBarMagnifier: cfg.useBarMagnifier === true,
    barMagnifierMode: result.barMagnifierMode ?? (cfg.useBarMagnifier ? "ohlc_fallback" : "off"),
    barMagnifierLowerTimeframe: result.barMagnifierLowerTimeframe ?? cfg.barMagnifierLowerTimeframe ?? null,
    barMagnifierCoveragePct: result.barMagnifierCoveragePct ?? null,
    barMagnifierBarsTotal: result.barMagnifierBarsTotal ?? 0,
    barMagnifierBarsWithLowerTf: result.barMagnifierBarsWithLowerTf ?? 0,
    barMagnifierFallbackBars: result.barMagnifierFallbackBars ?? 0,
    barMagnifierWarnings: result.barMagnifierWarnings ?? [],
    tradingViewBackfillMode: result.tradingViewBackfillMode ?? null,
    tradingViewBackfillPages: result.tradingViewBackfillPages ?? null,
    tradingViewBackfillReachedRequestedStart: result.tradingViewBackfillReachedRequestedStart ?? null,
    tradingViewBackfillStoppedReason: result.tradingViewBackfillStoppedReason ?? null,
    tradingViewEarliestLowerTfReturned: result.tradingViewEarliestLowerTfReturned ?? null,
    tradingViewLatestLowerTfReturned: result.tradingViewLatestLowerTfReturned ?? null,
    barMagnifierHistoricalBackfillWarning: result.barMagnifierHistoricalBackfillWarning ?? null,
    barMagnifierLowerTfExpectedBarsApprox: result.barMagnifierLowerTfExpectedBarsApprox ?? result.barMagnifierExpectedLowerTfCandlesApprox ?? null,
    barMagnifierLowerTfStartGapDays: result.barMagnifierLowerTfStartGapDays ?? null,
    barMagnifierLowerTfStartGapReason: result.barMagnifierLowerTfStartGapReason ?? null,
    barMagnifierLowerTfRequestedLimit: result.barMagnifierLowerTfRequestedLimit ?? null,
    barMagnifierLowerTfEffectiveLimit: result.barMagnifierLowerTfEffectiveLimit ?? null,
    barMagnifierLowerTfMaxBarsCap: result.barMagnifierLowerTfMaxBarsCap ?? null,
    barMagnifierLowerTfCapReason: result.barMagnifierLowerTfCapReason ?? null,
    barMagnifierLowerTfCapWarning: result.barMagnifierLowerTfCapWarning ?? null,
    barMagnifierLowerTfCachePath: result.barMagnifierLowerTfCachePath ?? null,
    barMagnifierLowerTfLoaderPath: result.barMagnifierLowerTfLoaderPath ?? null,
    barMagnifierLowerTfRequestStartMs: result.barMagnifierLowerTfRequestStartMs ?? null,
    barMagnifierLowerTfRequestEndMs: result.barMagnifierLowerTfRequestEndMs ?? null,
    barMagnifierLowerTfIntervalMs: result.barMagnifierLowerTfIntervalMs ?? null,
    backtestFillLimitsAssumptionTicks: cfg.backtestFillLimitsAssumptionTicks ?? 0,
    backtestFillLimitsAssumption: cfg.backtestFillLimitsAssumptionTicks ?? 0,
    pyramiding: cfg.pyramiding ?? 0,
    marginLong: cfg.marginLongPct ?? 100,
    marginShort: cfg.marginShortPct ?? 100,
    marginLongPct: cfg.marginLongPct ?? 100,
    marginShortPct: cfg.marginShortPct ?? 100,
    marginSimulationEnabled: cfg.marginSimulationEnabled === true,
    marginMode: cfg.marginSimulationEnabled === true ? "basic" : "off",
    marginCallCount: result.marginCallCount ?? 0,
    riskFreeRateAnnualPct: cfg.riskFreeRateAnnualPct ?? 2,
    warnings,
  };
}

function isPlainAmbiguousTradingViewSymbol(symbol) {
  const raw = String(symbol ?? "").trim();
  if (!raw || raw.includes(":")) return false;
  const candidates = tradingViewSymbolCandidates(raw);
  return candidates.length > 1;
}

function marketTypeFromInfo(info, requestedMarketType) {
  const requested = String(requestedMarketType ?? "auto").toLowerCase();
  const requestedLabels = {
    "tv-index": "TradingView Index",
    "binance-spot": "Binance Spot",
    "crypto-spot": "Crypto Spot",
    "metal-spot": "Metal/FX Spot",
    futures: "Futures",
  };
  if (requestedLabels[requested]) return requestedLabels[requested];

  const source = String(info.resolvedSource ?? info.requestedSource ?? "").toLowerCase();
  const symbol = String(info.resolvedSymbol ?? info.requestedSymbol ?? "").toUpperCase();
  if (source === "binance") return "Binance Spot";
  if (source === "cryptocompare" || source === "coinmarketcap" || source === "cmc") return "Crypto Spot";
  if (source === "stooq" || source === "stooq-spot" || source === "metalspot") return "Spot Metals";
  if (source === "yahoo" || source === "yf" || source === "yahoo-finance") return "Yahoo Futures/Market Data";
  if (source === "sample") return "Sample";
  if (source === "csv") return "CSV";
  if (symbol.startsWith("BINANCE:")) return "Binance Spot";
  if (symbol.startsWith("CRYPTO:")) return "TradingView Crypto Index";
  if (symbol.startsWith("TVC:")) return "TradingView Index";
  if (symbol.startsWith("OANDA:")) return "OANDA Spot";
  if (symbol.startsWith("CAPITALCOM:")) return "Capital.com Market Data";
  if (symbol.startsWith("COINBASE:")) return "Coinbase Spot";
  if (symbol.startsWith("BITSTAMP:")) return "Bitstamp Spot";
  return source || "Unknown";
}

function defaultGrid(body) {
  const strategyName = String(body.strategyName ?? "pine:auto");
  const normalizedStrategy = strategyName.toLowerCase();
  const detectedKind = normalizedStrategy === "pine:auto" || normalizedStrategy === "pine"
    ? analyzePine(body.pineSource ?? "").detectedKind
    : "";
  if (normalizedStrategy.includes("hull")) {
    return {
      modeSwitch: ["Hma", "Ehma", "Thma"],
      length: [34, 55, 89, 144, 180, 200],
      direction: ["long", "all", "short"],
    };
  }
  if (normalizedStrategy.includes("intraday-crypto-trend-runner")) {
    return {
      fastEmaLen: [8, 13],
      slowEmaLen: [34, 55],
      hmaLen: [21, 34],
      breakoutLookback: [8, 12],
      minAdx: [10, 14],
      stopAtr: [1.1, 1.35],
      trailAtr: [1.6, 2.0],
      breakEvenR: [0.7, 1.0],
      trailAfterR: [1.0, 1.4],
      maxHoldBars: [24, 36],
      cooldownBars: [1, 3],
      triggerMode: ["either", "breakout_or_turn"],
      useHtfFilter: [false, true],
    };
  }
  if (normalizedStrategy.includes("gaussian-channel-1h-ls")) {
    return {
      poles: [3, 4],
      samplingPeriod: [24, 48, 72],
      trMult: [0.9, 1.2, 1.6],
      modeLag: [true],
      modeFast: [true, false],
      entryBandBufferAtr: [0, 0.15],
      slopeLookback: [1, 2],
      breakoutLookback: [6, 10],
      triggerMode: ["band_or_breakout", "band"],
      useAdxFilter: [true],
      minAdx: [8, 12],
      stopAtr: [1.0, 1.3],
      trailAtr: [1.5, 2.0],
      maxHoldBars: [24, 36],
      useHtfFilter: [false, true],
    };
  }
  if (normalizedStrategy.includes("metal-trend-flow") || normalizedStrategy.includes("metal-flow-breaker") || detectedKind === "metal_trend_flow" || detectedKind === "metal_flow_breaker") {
    return {
      hmaLen: [50, 72, 89],
      zLen: [34, 50, 72],
      maxAbsZ: [1.8, 2.2, 2.6],
      offsetMult: [0.8, 1, 1.2],
      signalGap: [5, 8, 12],
      dmiLength: [10, 14],
      dmiSmoothing: [14, 21],
      minAdx: [8, 10, 14],
      regimeEmaLen: [50, 89, 100],
      stopAtr: [2.2, 2.6, 3],
      trailAfterR: [2.5, 3, 3.5],
      trailAtr: [1.8, 2, 2.5],
      maxHoldBars: [180, 240, 320],
    };
  }
  if (normalizedStrategy.includes("gaussian") || detectedKind === "gaussian_channel") {
    return { poles: [3, 4, 5], samplingPeriod: [72, 144, 200], trMult: [1, 1.414, 2], stopPct: [0, 2, 4] };
  }
  return {
    modeSwitch: ["Hma", "Ehma", "Thma"],
    length: [34, 55, 89, 144, 180, 200],
    direction: ["long", "all", "short"],
  };
}

async function serveStatic(pathname, res) {
  let requestedPath = "/";
  try {
    requestedPath = decodeURIComponent(pathname);
  } catch {
    return text(res, "Bad request", 400);
  }
  const safePath = requestedPath === "/" ? "index.html" : requestedPath.replace(/^\/+/, "");
  const filePath = resolve(join(PUBLIC_DIR, safePath));
  if (!isInsideDir(PUBLIC_DIR, filePath)) return text(res, "Forbidden", 403);
  try {
    const bytes = await readFile(filePath);
    res.writeHead(200, {
      "Content-Type": mime(filePath),
      "Cache-Control": "no-store, no-cache, must-revalidate, proxy-revalidate",
      "Pragma": "no-cache",
      "Expires": "0",
    });
    res.end(bytes);
  } catch {
    text(res, "Not found", 404);
  }
}

function isInsideDir(parent, child) {
  const rel = relative(parent, child);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

function readJson(req) {
  return new Promise((resolveRead, reject) => {
    let body = "";
    let tooLarge = false;
    req.on("data", (chunk) => {
      body += chunk;
      if (Buffer.byteLength(body) > MAX_JSON_BODY_BYTES) {
        tooLarge = true;
        req.destroy(new Error("Request body too large. CSV file ko 100MB se chhota rakho ya date range reduce karo."));
      }
    });
    req.on("end", () => {
      if (tooLarge) return;
      try {
        resolveRead(body ? JSON.parse(body) : {});
      } catch (error) {
        reject(error);
      }
    });
    req.on("error", reject);
  });
}

function parseOptionalDate(value, label) {
  if (value === undefined || value === null || value === "") return null;
  if (String(value).trim().toLowerCase() === "now" || String(value).trim().toLowerCase() === "latest") return Date.now();
  const time = new Date(value).getTime();
  if (!Number.isFinite(time)) throw new Error(`${label} invalid hai.`);
  return time;
}

function positiveNumber(value, label) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) throw new Error(`${label} positive number hona chahiye.`);
  return number;
}

function positiveInteger(value, label) {
  const number = positiveNumber(value, label);
  if (!Number.isInteger(number)) throw new Error(`${label} integer hona chahiye.`);
  return number;
}

function nonNegativeNumber(value, label) {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) throw new Error(`${label} negative nahi ho sakta.`);
  return number;
}

function nonNegativeInteger(value, label) {
  const number = nonNegativeNumber(value, label);
  if (!Number.isInteger(number)) throw new Error(`${label} integer hona chahiye.`);
  return number;
}

function boundedNumber(value, min, max, label) {
  const number = Number(value);
  if (!Number.isFinite(number) || number < min || number > max) {
    throw new Error(`${label} ${min} aur ${max} ke beech hona chahiye.`);
  }
  return number;
}

function oneOf(value, allowed, label) {
  const normalized = String(value ?? "");
  if (!allowed.includes(normalized)) {
    throw new Error(`${label} invalid hai. Allowed: ${allowed.join(", ")}.`);
  }
  return normalized;
}

function json(res, value, status = 200) {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(value));
}

function text(res, value, status = 200) {
  res.writeHead(status, { "Content-Type": "text/plain; charset=utf-8" });
  res.end(value);
}

function mime(filePath) {
  const map = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".json": "application/json",
  };
  return map[extname(filePath)] ?? "application/octet-stream";
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  startServer({ port: Number(process.env.PORT ?? 3000) });
}
