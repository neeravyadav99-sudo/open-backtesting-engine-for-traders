import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";

import { runBacktest } from "./backtest.mjs";
import { fetchTradingViewBarsForRange, intervalMs, loadBars, normalizeBinanceInterval, tradingViewSymbolCandidates } from "./data.mjs";
import { detectUnsupportedPineFeatureNames } from "./pineHelpers.mjs";
import { enforceCapabilityProfile, enforceEffectiveRunConfig } from "./pineCapabilityScanner.mjs";
import { analyzePine, createStrategy } from "./strategies.mjs";

const ENGINE_VERSION = JSON.parse(await readFile(new URL("../../package.json", import.meta.url), "utf8")).version ?? "0.0.0";
const LOWER_TF_CHUNK_TARGET_BARS = 20_000;
const TRADINGVIEW_LOWER_TF_PAGE_SIZE = 20_000;
const TRADINGVIEW_LOWER_TF_MAX_PAGES = 60;
const PREMIUM_BAR_MAGNIFIER_WARNING = "TradingView Bar Magnifier/use_bar_magnifier is a premium feature and is intentionally not simulated; using the standard OHLC broker emulator.";

export async function executeBacktestRun(input = {}, { pineSource = input.pineSource ?? "", params = input.params ?? {}, bars = null } = {}) {
  const signalDebugRows = [];
  const debugEnabled = boolValue(input.debugMode) || boolValue(input.signalDebug);
  const strategyParams = debugEnabled ? { ...params, __debugRows: signalDebugRows } : params;
  const context = buildRunContext(input, { pineSource, params });
  if (context.runConfig.executionRoute === "blocked") {
    throw new Error(context.runConfig.routeReason ?? "Execution blocked by capability scanner.");
  }
  const loadedBars = bars ?? await loadBars(context.dataRequest);
  const selectedBars = selectBacktestBars(loadedBars, {
    from: context.dataRequest.from,
    to: context.dataRequest.to,
    warmupBars: context.dataRequest.warmupBars,
    requiredWarmupBars: context.dataRequest.requiredWarmupBars,
    strictWarmupValidation: context.dataRequest.strictWarmupValidation,
  });
  const security = await loadRequestSecurityData(context, pineSource, params);
  Object.assign(context.backtestConfig, security.backtestConfigPatch);
  Object.assign(context.runConfig, security.runConfigPatch);
  const magnifier = await loadBarMagnifierData(context);
  Object.assign(context.backtestConfig, magnifier.backtestConfigPatch);
  Object.assign(context.runConfig, magnifier.runConfigPatch);
  const strategy = createStrategy(context.runConfig.strategyName, strategyParams, pineSource);
  const result = runBacktest({ bars: selectedBars, strategy, config: context.backtestConfig });
  const finalized = finalizeBacktestResult({ result, bars: selectedBars, runConfig: context.runConfig, pineSource, strategyParams: params });
  if (debugEnabled) finalized.signalDebugRows = signalDebugRows;
  return finalized;
}

export function selectBacktestBars(bars = [], {
  from = null,
  to = null,
  warmupBars = 0,
  requiredWarmupBars = 0,
  strictWarmupValidation = false,
} = {}) {
  if (!Array.isArray(bars) || bars.length === 0) throw new Error("Backtest needs at least one OHLCV candle.");
  const ordered = [...bars].sort((left, right) => new Date(left.timestamp).getTime() - new Date(right.timestamp).getTime());
  const startMs = parseWindowBoundary(from, "from");
  const endExclusiveMs = parseWindowEndExclusive(to);
  if (Number.isFinite(startMs) && Number.isFinite(endExclusiveMs) && startMs >= endExclusiveMs) {
    throw new Error(`Backtest date window is empty: from ${from} must be before to ${to}.`);
  }

  let firstTestIndex = 0;
  if (Number.isFinite(startMs)) {
    firstTestIndex = ordered.findIndex((bar) => new Date(bar.timestamp).getTime() >= startMs);
    if (firstTestIndex === -1) firstTestIndex = ordered.length;
  }
  const warmup = Math.max(0, Math.trunc(Number(warmupBars) || 0));
  const requiredWarmup = Math.max(0, Math.trunc(Number(requiredWarmupBars) || 0));
  const availableWarmup = Number.isFinite(startMs) ? firstTestIndex : 0;
  if (Number.isFinite(startMs) && strictWarmupValidation === true && availableWarmup < requiredWarmup) {
    throw new Error(
      `Insufficient warm-up history: strategy requires at least ${requiredWarmup} bars before ${from}, `
      + `but the loaded dataset provides ${availableWarmup}. Download earlier candles or explicitly disable strictWarmupValidation.`,
    );
  }
  const selected = ordered
    .slice(Math.max(0, firstTestIndex - warmup))
    .filter((bar) => !Number.isFinite(endExclusiveMs) || new Date(bar.timestamp).getTime() < endExclusiveMs);
  const testBars = selected.filter((bar) => {
    const time = new Date(bar.timestamp).getTime();
    return (!Number.isFinite(startMs) || time >= startMs) && (!Number.isFinite(endExclusiveMs) || time < endExclusiveMs);
  });
  if ((from || to) && testBars.length === 0) {
    throw new Error(`No candles fall inside requested backtest window ${from ?? "start"} to ${to ?? "end"}.`);
  }
  if (bars.dataFreshness) {
    Object.defineProperty(selected, "dataFreshness", {
      value: bars.dataFreshness,
      enumerable: false,
      configurable: true,
    });
  }
  Object.defineProperty(selected, "warmupInfo", {
    value: {
      requestedBars: warmup,
      requiredBars: requiredWarmup,
      availableBars: availableWarmup,
      usedBars: Number.isFinite(startMs) ? Math.min(firstTestIndex, warmup) : 0,
      sufficient: availableWarmup >= requiredWarmup,
      strictValidation: strictWarmupValidation === true,
    },
    enumerable: false,
    configurable: true,
  });
  return selected;
}

export function estimatePineHistoryBars(pineSource = "", params = {}) {
  const source = String(pineSource ?? "");
  if (!source.trim()) return 0;
  const inputValues = new Map();
  const inputPattern = /\b([A-Za-z_]\w*)\s*=\s*input\.(?:int|float)\s*\(\s*([-+]?\d+(?:\.\d+)?)/gu;
  for (const match of source.matchAll(inputPattern)) {
    const override = Number(params?.[match[1]]);
    const fallback = Number(match[2]);
    const value = Number.isFinite(override) ? override : fallback;
    if (Number.isFinite(value)) inputValues.set(match[1], Math.max(0, Math.trunc(value)));
  }
  let required = 0;
  const historyPattern = /\[\s*(\d+|[A-Za-z_]\w*)\s*\]/gu;
  for (const match of source.matchAll(historyPattern)) {
    const token = match[1];
    const value = /^\d+$/u.test(token) ? Number(token) : inputValues.get(token);
    if (Number.isFinite(value)) required = Math.max(required, Math.max(0, Math.trunc(value)));
  }

  const resolveLength = (token) => {
    const text = String(token ?? "").trim();
    const literal = Number(text);
    if (Number.isFinite(literal)) return Math.max(0, Math.trunc(literal));
    return inputValues.get(text);
  };
  const splitArgs = (text) => {
    const args = [];
    let start = 0;
    let depth = 0;
    let quoted = false;
    for (let index = 0; index < text.length; index += 1) {
      const char = text[index];
      if (char === "\"") quoted = !quoted;
      if (quoted) continue;
      if (char === "(") depth += 1;
      else if (char === ")") depth -= 1;
      else if (char === "," && depth === 0) {
        args.push(text.slice(start, index));
        start = index + 1;
      }
    }
    args.push(text.slice(start));
    return args;
  };
  const lengthIndexes = {
    sma: [1], ema: [1], rma: [1], wma: [1], hma: [1], rsi: [1],
    highest: [1], lowest: [1], stdev: [1], variance: [1], dev: [1], linreg: [1], bb: [1], mom: [1], roc: [1], change: [1],
    atr: [0], stoch: [3], dmi: [0, 1],
  };
  let indicatorWarmup = 0;
  const callPattern = /\bta\.(sma|ema|rma|wma|hma|rsi|highest|lowest|stdev|variance|dev|linreg|bb|mom|roc|change|atr|stoch|dmi)\s*\(/giu;
  for (const match of source.matchAll(callPattern)) {
    const openIndex = match.index + match[0].lastIndexOf("(");
    let depth = 1;
    let cursor = openIndex + 1;
    let quoted = false;
    while (cursor < source.length && depth > 0) {
      const char = source[cursor];
      if (char === "\"") quoted = !quoted;
      if (!quoted) {
        if (char === "(") depth += 1;
        else if (char === ")") depth -= 1;
      }
      cursor += 1;
    }
    if (depth !== 0) continue;
    const args = splitArgs(source.slice(openIndex + 1, cursor - 1)).map((arg) => arg.trim());
    const namedLength = args.find((arg) => /^length\s*=/u.test(arg));
    const positional = args.filter((arg) => !/^[A-Za-z_]\w*\s*=/u.test(arg));
    const lengths = lengthIndexes[match[1].toLowerCase()]
      .map((index) => resolveLength(namedLength ? namedLength.replace(/^length\s*=\s*/u, "") : positional[index]))
      .filter(Number.isFinite);
    if (lengths.length > 0) indicatorWarmup += Math.max(...lengths);
  }
  return Math.max(required, indicatorWarmup);
}

function parseWindowBoundary(value, label) {
  if (value === undefined || value === null || value === "") return Number.NaN;
  const parsed = new Date(value).getTime();
  if (!Number.isFinite(parsed)) throw new Error(`Backtest ${label} value is invalid: ${value}.`);
  return parsed;
}

function parseWindowEndExclusive(value) {
  if (value === undefined || value === null || value === "") return Number.NaN;
  const raw = String(value).trim();
  const parsed = parseWindowBoundary(raw, "to");
  return /^\d{4}-\d{2}-\d{2}$/u.test(raw) ? parsed + 86_400_000 : parsed;
}

export function buildRunContext(input = {}, { pineSource = input.pineSource ?? "", params = input.params ?? {} } = {}) {
  const strategyName = String(input.strategyName ?? input.strategy ?? "pine:auto");
  const strategyOrigin = String(input.strategyOrigin ?? (input.aiGenerated === true || input.aiGenerated === "true" ? "ai" : "manual")).toLowerCase();
  const aiSafeMode = input.aiSafeMode === true || input.aiSafeMode === "true" || strategyOrigin === "ai";
  const certificationProfile = aiSafeMode ? "TV_PARITY_SAFE_V1" : String(input.certificationProfile ?? "none");
  const pineSettings = strategyName === "pine:auto" || strategyName === "pine" ? analyzePine(pineSource) : {};
  const requestedSymbol = String(input.symbol ?? "BTCUSDT");
  const requestedSource = String(input.source ?? "sample");
  const resolvedSource = resolveDataSource(requestedSource, requestedSymbol);
  const timeframe = String(input.interval ?? input.tf ?? "1h");
  const commissionRate = numberValue(input.commissionRate ?? input.commission, pineSettings.commissionRate ?? 0);
  const defaultQtyValue = numberValue(input.defaultQtyValue ?? input.qtyPct, pineSettings.defaultQtyValue ?? 100);
  const processOrdersOnClose = input.processOrdersOnClose !== undefined
    ? boolValue(input.processOrdersOnClose)
    : defaultProcessOrdersOnCloseFor(strategyName, pineSettings);
  const route = determineExecutionRoute(strategyName, pineSource, certificationProfile, pineSettings);
  const defaultQtyType = String(input.defaultQtyType ?? pineSettings.defaultQtyType ?? "percent_of_equity");
  const startingEquity = numberValue(input.capital ?? input.startingEquity, pineSettings.initialCapital ?? 10_000);
  if (!Number.isFinite(startingEquity) || startingEquity <= 0) throw new Error("Capital positive number hona chahiye.");
  const marketOrderFill = processOrdersOnClose ? "close" : (input.marketOrderFill ?? "next_open");
  if (!["next_open", "close"].includes(String(marketOrderFill))) throw new Error("Market order fill invalid hai.");
  const explicitAllowedEntryDirection = normalizeAllowedEntryDirection(input.allowedEntryDirection ?? pineSettings.allowedEntryDirection);
  const marginSimulationEnabled = boolValue(input.marginSimulationEnabled);
  const marginLong = normalizeMarginInput(input.marginLongPct, pineSettings.marginLongPct, "marginLongPct", marginSimulationEnabled);
  const marginShort = normalizeMarginInput(input.marginShortPct, pineSettings.marginShortPct, "marginShortPct", marginSimulationEnabled);
  const marginWarnings = [...marginLong.warnings, ...marginShort.warnings];
  const refreshTradingViewData = boolValue(input.refreshTradingViewData);
  const includeRealtimeCandle = boolValue(input.includeRealtimeCandle);
  const requestedBarMagnifierLowerTimeframe = normalizeBarMagnifierLowerTimeframe(input.barMagnifierLowerTimeframe ?? input.magnifierInterval);
  const requestedBarMagnifier = boolValue(input.useBarMagnifier) || pineSettings.useBarMagnifier === true;
  const premiumFeatureWarnings = requestedBarMagnifier ? [PREMIUM_BAR_MAGNIFIER_WARNING] : [];
  const pineVersionWarnings = pineSettings.pineVersionWarning ? [pineSettings.pineVersionWarning] : [];
  const tradingViewParityWarnings = [...premiumFeatureWarnings, ...pineVersionWarnings];
  const requiredWarmupBars = estimatePineHistoryBars(pineSource, params);
  const strictWarmupValidation = input.strictWarmupValidation === undefined
    ? requiredWarmupBars > 0
    : boolValue(input.strictWarmupValidation);

  const dataRequest = {
    source: resolvedSource,
    csvPath: input.chartDataPath ?? input.csvPath ?? input.csv,
    datasetPath: input.datasetPath,
    symbol: requestedSymbol,
    interval: timeframe,
    from: input.from ?? null,
    to: input.to ?? null,
    limit: input.limit,
    warmupBars: input.warmupBars ?? defaultWarmupBars(resolvedSource, timeframe, input.from),
    requiredWarmupBars,
    strictWarmupValidation,
    convert: input.convert ?? "USD",
    apiKey: input.cmcApiKey ?? input.apiKey,
    refreshTradingViewData,
    includeRealtimeCandle,
    barMagnifierDataSource: input.barMagnifierDataSource ?? null,
    barMagnifierCsv: input.barMagnifierCsv ?? null,
    barMagnifierDatasetPath: input.barMagnifierDatasetPath ?? null,
    barMagnifierSourceMismatchWarning: input.barMagnifierSourceMismatchWarning ?? null,
    certificationProfile,
  };

  const backtestConfig = {
    symbol: requestedSymbol,
    timeframe,
    startingEquity,
    commissionRate,
    slippageTicks: numberValue(input.slippageTicks ?? input.slippage, pineSettings.slippageTicks ?? 0),
    tickSize: numberValue(input.tickSize, inferTickSize(requestedSymbol)),
    quantityStep: numberValue(input.quantityStep, 0),
    pointValue: Number(input.pointValue ?? input.point_value ?? input.chartDataMetadata?.pointValue ?? 1),
    defaultQtyType,
    defaultQtyValue,
    defaultQtyPct: numberValue(input.qtyPct ?? input.defaultQtyPct, defaultQtyValue),
    commissionAwarePercentSizing: input.commissionAwarePercentSizing === undefined ? true : boolValue(input.commissionAwarePercentSizing),
    allowShort: input.allowShort === undefined ? true : boolValue(input.allowShort),
    allowedEntryDirection: explicitAllowedEntryDirection ?? "all",
    sizingMode: input.sizingMode ?? "equity",
    marketOrderFill,
    processOrdersOnClose,
    sameBarRiskExit: boolValue(input.sameBarRiskExit),
    closeOpenAtEnd: boolValue(input.closeOpenAtEnd),
    backtestFillLimitsAssumptionTicks: numberValue(input.backtestFillLimitsAssumptionTicks ?? input.backtest_fill_limits_assumption, pineSettings.backtestFillLimitsAssumptionTicks ?? 0),
    riskFreeRateAnnualPct: numberValue(input.riskFreeRateAnnualPct, 2),
    useBarMagnifier: false,
    requestedBarMagnifier,
    barMagnifierLowerTimeframe: requestedBarMagnifierLowerTimeframe,
    barMagnifierRequestedLowerTimeframe: requestedBarMagnifierLowerTimeframe,
    barMagnifierWarnings: [],
    tradingViewParityWarnings,
    magnifierInterval: input.magnifierInterval ?? null,
    calcOnOrderFills: boolValue(input.calcOnOrderFills) || pineSettings.calcOnOrderFills === true,
    marginLongPct: marginLong.value,
    marginShortPct: marginShort.value,
    marginSimulationEnabled,
    marginWarnings,
    leverageLong: numberValue(input.leverageLong, 1),
    leverageShort: numberValue(input.leverageShort, 1),
    pyramiding: Math.max(0, Math.trunc(numberValue(input.pyramiding, pineSettings.pyramiding ?? 0))),
    tradeStart: input.from ?? null,
    tradeEnd: input.to ?? null,
    refreshTradingViewData,
    includeRealtimeCandle,
  };

  const runConfig = {
    engineVersion: ENGINE_VERSION,
    source: resolvedSource,
    requestedSource,
    resolvedSource,
    datasetPath: input.datasetPath ?? null,
    csvPath: input.csvPath ?? input.csv ?? null,
    chartDataSourceMode: input.chartDataSourceMode ?? null,
    chartDataPath: input.chartDataPath ?? null,
    chartDataMetadataPath: input.chartDataMetadataPath ?? null,
    chartDataFingerprintPath: input.chartDataFingerprintPath ?? null,
    chartDataSourceId: input.chartDataSourceId ?? null,
    chartDataExchange: input.chartDataExchange ?? null,
    chartDataSymbol: input.chartDataSymbol ?? input.chartDataMetadata?.symbol ?? null,
    chartDataTimeframe: input.chartDataTimeframe ?? input.chartDataMetadata?.timeframe ?? null,
    chartDataRequestedFrom: input.chartDataRequestedFrom ?? input.chartDataMetadata?.requestedFrom ?? null,
    chartDataRequestedTo: input.chartDataRequestedTo ?? input.chartDataMetadata?.requestedTo ?? null,
    chartDataActualFrom: input.chartDataActualFrom ?? input.chartDataMetadata?.actualFrom ?? null,
    chartDataActualTo: input.chartDataActualTo ?? input.chartDataMetadata?.actualTo ?? null,
    chartDataCandleCount: input.chartDataCandleCount ?? input.chartDataMetadata?.candleCount ?? null,
    chartDataMismatchWarnings: input.chartDataMismatchWarnings ?? [],
    requestedSymbol,
    resolvedSymbol: null,
    timeframe,
    from: input.from ?? null,
    to: input.to ?? null,
    startDate: input.from ?? null,
    endDate: input.to ?? null,
    limit: input.limit ?? null,
    warmupBars: input.warmupBars ?? defaultWarmupBars(resolvedSource, timeframe, input.from),
    requiredWarmupBars,
    strictWarmupValidation,
    initialCapital: backtestConfig.startingEquity,
    defaultQtyType,
    defaultQtyValue,
    commissionType: "percent",
    commissionValue: round6(commissionRate * 100),
    commissionRate,
    commissionAwarePercentSizing: backtestConfig.commissionAwarePercentSizing,
    slippageTicks: backtestConfig.slippageTicks,
    tickSize: backtestConfig.tickSize,
    quantityStep: backtestConfig.quantityStep,
    pointValue: backtestConfig.pointValue,
    marketOrderFill: backtestConfig.marketOrderFill,
    pyramiding: backtestConfig.pyramiding,
    processOrdersOnClose: backtestConfig.processOrdersOnClose,
    calcOnOrderFills: backtestConfig.calcOnOrderFills,
    closeOpenAtEnd: backtestConfig.closeOpenAtEnd,
    allowedEntryDirection: explicitAllowedEntryDirection,
    allowEntryInUnsupported: pineSettings.allowEntryInUnsupported === true,
    pineVersion: pineSettings.pineVersion ?? null,
    latestSupportedPineVersion: pineSettings.latestSupportedPineVersion ?? null,
    pineVersionWarning: pineSettings.pineVersionWarning ?? null,
    backtestFillLimitsAssumptionTicks: backtestConfig.backtestFillLimitsAssumptionTicks,
    useBarMagnifier: backtestConfig.useBarMagnifier,
    requestedBarMagnifier,
    premiumFeatureWarnings,
    pineVersionWarnings,
    barMagnifierLowerTimeframe: requestedBarMagnifierLowerTimeframe,
    barMagnifierRequestedLowerTimeframe: requestedBarMagnifierLowerTimeframe,
    barMagnifierDataSource: input.barMagnifierDataSource ?? null,
    barMagnifierCsv: input.barMagnifierCsv ?? null,
    barMagnifierDatasetPath: input.barMagnifierDatasetPath ?? null,
    marginLongPct: backtestConfig.marginLongPct,
    marginShortPct: backtestConfig.marginShortPct,
    marginSimulationEnabled,
    marginMode: marginSimulationEnabled ? "basic" : "off",
    marginWarnings,
    refreshTradingViewData,
    includeRealtimeCandle,
    dataFreshnessMode: route.certificationProfile === "TV_PARITY_SAFE_V1" ? "confirmed_only" : (includeRealtimeCandle ? "realtime_if_available" : (refreshTradingViewData ? "latest_available" : "confirmed_only")),
    leverageLong: backtestConfig.leverageLong,
    leverageShort: backtestConfig.leverageShort,
    strategyName,
    strategyOrigin,
    aiSafeMode,
    executionRoute: route.executionRoute,
    routeReason: route.routeReason,
    unsupportedPineFeatures: route.unsupportedPineFeatures,
    certificationProfile: route.certificationProfile,
    certificationStatus: route.certificationStatus,
    manifestVersion: route.manifestVersion,
    manifestSha256: route.manifestSha256,
    detectedFeatures: route.detectedFeatures,
    blockingReasons: route.blockingReasons,
    strategyParams: params,
    profile: params.profile ?? input.profile ?? null,
    pineSource: pineSource || null,
    pineSourceHash: pineSource ? sha256(pineSource) : null,
  };

  if (runConfig.executionRoute !== "blocked") {
    try {
      enforceEffectiveRunConfig(runConfig, backtestConfig, pineSettings);
    } catch (error) {
      runConfig.executionRoute = "blocked";
      runConfig.routeReason = error.message;
      runConfig.certificationStatus = error.message.startsWith("[BLOCKED_") ? error.message.split("]")[0].substring(1) : "BLOCKED";
      runConfig.blockingReasons = [error.message];
    }
  }

  return { dataRequest, backtestConfig, runConfig, pineSettings };
}

export function finalizeBacktestResult({ result, bars, runConfig, pineSource = "", strategyParams = {} }) {
  const candleFingerprint = computeCandleFingerprint(bars, runConfig);
  const freshness = bars?.dataFreshness ?? {};
  const warmupInfo = bars?.warmupInfo ?? {};
  const completedRunConfig = {
    ...runConfig,
    resolvedSymbol: candleFingerprint.resolvedSymbol,
    dataCachePath: candleFingerprint.dataCachePath,
    strategyParams,
    ...freshness,
    warmupRequestedBars: warmupInfo.requestedBars ?? runConfig.warmupBars ?? 0,
    warmupRequiredBars: warmupInfo.requiredBars ?? runConfig.requiredWarmupBars ?? 0,
    warmupAvailableBars: warmupInfo.availableBars ?? null,
    warmupUsedBars: warmupInfo.usedBars ?? 0,
    warmupSufficient: warmupInfo.sufficient ?? null,
    strictWarmupValidation: warmupInfo.strictValidation ?? runConfig.strictWarmupValidation === true,
  };
  if (runConfig.useBarMagnifier === true) {
    completedRunConfig.barMagnifierDataLimitWarning = result.barMagnifierDataLimitWarning ?? completedRunConfig.barMagnifierDataLimitWarning ?? null;
    completedRunConfig.barMagnifierLowerTfRequestedLimit = result.barMagnifierLowerTfRequestedLimit ?? completedRunConfig.barMagnifierLowerTfRequestedLimit ?? null;
    completedRunConfig.barMagnifierLowerTfEffectiveLimit = result.barMagnifierLowerTfEffectiveLimit ?? completedRunConfig.barMagnifierLowerTfEffectiveLimit ?? null;
    completedRunConfig.barMagnifierChunkCount = result.barMagnifierChunkCount ?? completedRunConfig.barMagnifierChunkCount ?? 0;
    completedRunConfig.tradingViewBackfillMode = result.tradingViewBackfillMode ?? completedRunConfig.tradingViewBackfillMode ?? null;
    completedRunConfig.tradingViewBackfillPages = result.tradingViewBackfillPages ?? completedRunConfig.tradingViewBackfillPages ?? null;
    completedRunConfig.tradingViewBackfillReachedRequestedStart = result.tradingViewBackfillReachedRequestedStart ?? completedRunConfig.tradingViewBackfillReachedRequestedStart ?? null;
    completedRunConfig.tradingViewBackfillStoppedReason = result.tradingViewBackfillStoppedReason ?? completedRunConfig.tradingViewBackfillStoppedReason ?? null;
    completedRunConfig.tradingViewEarliestLowerTfReturned = result.tradingViewEarliestLowerTfReturned ?? completedRunConfig.tradingViewEarliestLowerTfReturned ?? null;
    completedRunConfig.tradingViewLatestLowerTfReturned = result.tradingViewLatestLowerTfReturned ?? completedRunConfig.tradingViewLatestLowerTfReturned ?? null;
    completedRunConfig.barMagnifierHistoricalBackfillWarning = result.barMagnifierHistoricalBackfillWarning ?? completedRunConfig.barMagnifierHistoricalBackfillWarning ?? null;
    completedRunConfig.barMagnifierRequestedFrom = result.barMagnifierRequestedFrom ?? completedRunConfig.barMagnifierRequestedFrom ?? null;
    completedRunConfig.barMagnifierRequestedTo = result.barMagnifierRequestedTo ?? completedRunConfig.barMagnifierRequestedTo ?? null;
  }
  
  if (completedRunConfig.certificationProfile === "TV_PARITY_SAFE_V1" || completedRunConfig.certificationStatus === "TV_PARITY_SAFE") {
    if ((completedRunConfig.warmupRequiredBars ?? 0) > 0 && completedRunConfig.warmupSufficient !== true) {
      completedRunConfig.certificationStatus = "BLOCKED_DATA_CONTRACT";
      const reason = `[BLOCKED_DATA_CONTRACT] TV_PARITY_SAFE requires ${completedRunConfig.warmupRequiredBars} warm-up bars, but only ${completedRunConfig.warmupAvailableBars ?? 0} are available.`;
      completedRunConfig.blockingReasons.push(reason);
      completedRunConfig.executionRoute = "blocked";
      throw new Error(reason);
    }
    if (completedRunConfig.source === "tradingview" || completedRunConfig.source === "tv") {
      if (!String(completedRunConfig.requestedSymbol).includes(":")) {
        completedRunConfig.certificationStatus = "BLOCKED_DATA_CONTRACT";
        const reason = `[BLOCKED_DATA_CONTRACT] TV_PARITY_SAFE requires fully qualified symbol (e.g., BINANCE:BTCUSDT) for tradingview source, got ${completedRunConfig.requestedSymbol}.`;
        completedRunConfig.blockingReasons.push(reason);
        completedRunConfig.executionRoute = "blocked";
        throw new Error(reason);
      }
    }
  }

  const warnings = collectWarnings(result, completedRunConfig);

  if (completedRunConfig.certificationStatus === "TV_PARITY_SAFE") {
    if (completedRunConfig.dataFreshnessMode !== "confirmed_only") {
      completedRunConfig.certificationStatus = "UNVERIFIED";
      warnings.push("[DATA_CONTRACT] TV_PARITY_SAFE downgraded to UNVERIFIED because real-time/latest candles were used instead of confirmed_only.");
    }
    
    let needsDowngrade = false;
    if (completedRunConfig.tradingViewParityWarnings && completedRunConfig.tradingViewParityWarnings.length > 0) needsDowngrade = true;
    if (result.config?.requestSecurityWarnings && result.config.requestSecurityWarnings.length > 0) {
      needsDowngrade = true;
      if (!warnings.some(w => w.includes("request.security aggregation warnings"))) {
        warnings.push("[DATA_CONTRACT] TV_PARITY_SAFE downgraded to UNVERIFIED due to request.security aggregation warnings.");
      }
    }
    if (runConfig.dataStaleWarning) needsDowngrade = true;
    if (runConfig.intervalFallbackWarning) needsDowngrade = true;
    if (warnings.some(w => w.includes("TradingView alias used"))) needsDowngrade = true;

    if (needsDowngrade) {
      completedRunConfig.certificationStatus = "UNVERIFIED";
    }
  }
  const tradingViewParity = {
    ...(result.tradingViewParity ?? {}),
    warnings,
    useBarMagnifier: completedRunConfig.useBarMagnifier === true,
    barMagnifierMode: result.barMagnifierMode ?? "off",
    barMagnifierLowerTimeframe: result.barMagnifierLowerTimeframe ?? completedRunConfig.barMagnifierLowerTimeframe ?? null,
    barMagnifierCoveragePct: result.barMagnifierCoveragePct ?? null,
    barMagnifierBarsTotal: result.barMagnifierBarsTotal ?? 0,
    barMagnifierBarsWithLowerTf: result.barMagnifierBarsWithLowerTf ?? 0,
    barMagnifierFallbackBars: result.barMagnifierFallbackBars ?? 0,
    barMagnifierWarnings: result.barMagnifierWarnings ?? [],
    barMagnifierRequestedFrom: result.barMagnifierRequestedFrom ?? completedRunConfig.barMagnifierRequestedFrom ?? null,
    barMagnifierRequestedTo: result.barMagnifierRequestedTo ?? completedRunConfig.barMagnifierRequestedTo ?? null,
    barMagnifierLowerTfLoadedFrom: result.barMagnifierLowerTfLoadedFrom ?? completedRunConfig.barMagnifierLowerTfLoadedFrom ?? null,
    barMagnifierLowerTfLoadedTo: result.barMagnifierLowerTfLoadedTo ?? completedRunConfig.barMagnifierLowerTfLoadedTo ?? null,
    barMagnifierLowerTfCandlesLoaded: result.barMagnifierLowerTfCandlesLoaded ?? completedRunConfig.barMagnifierLowerTfCandlesLoaded ?? 0,
    barMagnifierExpectedLowerTfCandlesApprox: result.barMagnifierExpectedLowerTfCandlesApprox ?? completedRunConfig.barMagnifierExpectedLowerTfCandlesApprox ?? null,
    barMagnifierLowerTfExpectedBarsApprox: result.barMagnifierLowerTfExpectedBarsApprox ?? completedRunConfig.barMagnifierLowerTfExpectedBarsApprox ?? null,
    barMagnifierLowerTfStartGapDays: result.barMagnifierLowerTfStartGapDays ?? completedRunConfig.barMagnifierLowerTfStartGapDays ?? null,
    barMagnifierLowerTfStartGapReason: result.barMagnifierLowerTfStartGapReason ?? completedRunConfig.barMagnifierLowerTfStartGapReason ?? null,
    barMagnifierLowerTfRequestedLimit: result.barMagnifierLowerTfRequestedLimit ?? completedRunConfig.barMagnifierLowerTfRequestedLimit ?? null,
    barMagnifierLowerTfEffectiveLimit: result.barMagnifierLowerTfEffectiveLimit ?? completedRunConfig.barMagnifierLowerTfEffectiveLimit ?? null,
    barMagnifierLowerTfMaxBarsCap: result.barMagnifierLowerTfMaxBarsCap ?? completedRunConfig.barMagnifierLowerTfMaxBarsCap ?? null,
    barMagnifierLowerTfCapReason: result.barMagnifierLowerTfCapReason ?? completedRunConfig.barMagnifierLowerTfCapReason ?? null,
    barMagnifierLowerTfCapWarning: result.barMagnifierLowerTfCapWarning ?? completedRunConfig.barMagnifierLowerTfCapWarning ?? null,
    barMagnifierLowerTfCachePath: result.barMagnifierLowerTfCachePath ?? completedRunConfig.barMagnifierLowerTfCachePath ?? null,
    barMagnifierLowerTfLoaderPath: result.barMagnifierLowerTfLoaderPath ?? completedRunConfig.barMagnifierLowerTfLoaderPath ?? null,
    barMagnifierLowerTfRequestStartMs: result.barMagnifierLowerTfRequestStartMs ?? completedRunConfig.barMagnifierLowerTfRequestStartMs ?? null,
    barMagnifierLowerTfRequestEndMs: result.barMagnifierLowerTfRequestEndMs ?? completedRunConfig.barMagnifierLowerTfRequestEndMs ?? null,
    barMagnifierLowerTfIntervalMs: result.barMagnifierLowerTfIntervalMs ?? completedRunConfig.barMagnifierLowerTfIntervalMs ?? null,
    barMagnifierDataLimitWarning: result.barMagnifierDataLimitWarning ?? completedRunConfig.barMagnifierDataLimitWarning ?? null,
    barMagnifierChunkCount: result.barMagnifierChunkCount ?? completedRunConfig.barMagnifierChunkCount ?? 0,
    barMagnifierCacheFilesUsed: result.barMagnifierCacheFilesUsed ?? completedRunConfig.barMagnifierCacheFilesUsed ?? [],
    tradingViewBackfillMode: result.tradingViewBackfillMode ?? completedRunConfig.tradingViewBackfillMode ?? null,
    tradingViewBackfillPages: result.tradingViewBackfillPages ?? completedRunConfig.tradingViewBackfillPages ?? null,
    tradingViewBackfillReachedRequestedStart: result.tradingViewBackfillReachedRequestedStart ?? completedRunConfig.tradingViewBackfillReachedRequestedStart ?? null,
    tradingViewBackfillStoppedReason: result.tradingViewBackfillStoppedReason ?? completedRunConfig.tradingViewBackfillStoppedReason ?? null,
    tradingViewEarliestLowerTfReturned: result.tradingViewEarliestLowerTfReturned ?? completedRunConfig.tradingViewEarliestLowerTfReturned ?? null,
    tradingViewLatestLowerTfReturned: result.tradingViewLatestLowerTfReturned ?? completedRunConfig.tradingViewLatestLowerTfReturned ?? null,
    barMagnifierHistoricalBackfillWarning: result.barMagnifierHistoricalBackfillWarning ?? completedRunConfig.barMagnifierHistoricalBackfillWarning ?? null,
    barMagnifierRequestedLowerTimeframe: result.barMagnifierRequestedLowerTimeframe ?? completedRunConfig.barMagnifierRequestedLowerTimeframe ?? null,
    barMagnifierActualLowerTimeframe: result.barMagnifierActualLowerTimeframe ?? completedRunConfig.barMagnifierActualLowerTimeframe ?? null,
    barMagnifierLowerTimeframeFallbackReason: result.barMagnifierLowerTimeframeFallbackReason ?? completedRunConfig.barMagnifierLowerTimeframeFallbackReason ?? null,
    refreshTradingViewData: completedRunConfig.refreshTradingViewData === true,
    includeRealtimeCandle: completedRunConfig.includeRealtimeCandle === true,
    dataFreshnessMode: completedRunConfig.dataFreshnessMode ?? null,
    requestedToRaw: completedRunConfig.requestedToRaw ?? completedRunConfig.to ?? null,
    requestedToTimestamp: completedRunConfig.requestedToTimestamp ?? null,
    effectiveToTimestamp: completedRunConfig.effectiveToTimestamp ?? null,
    toWasDateOnly: completedRunConfig.toWasDateOnly === true,
    toResolvedToNow: completedRunConfig.toResolvedToNow === true,
    toResolutionReason: completedRunConfig.toResolutionReason ?? null,
    actualLastCandleTimestamp: completedRunConfig.actualLastCandleTimestamp ?? candleFingerprint.lastBarTime ?? null,
    actualLastCandleAgeSeconds: completedRunConfig.actualLastCandleAgeSeconds ?? null,
    includesRealtimeCandle: completedRunConfig.includesRealtimeCandle === true,
    dataStaleWarning: completedRunConfig.dataStaleWarning ?? null,
    realtimeCandleWarning: completedRunConfig.realtimeCandleWarning ?? null,
    cacheUsed: completedRunConfig.cacheUsed === true,
    cacheRefreshed: completedRunConfig.cacheRefreshed === true,
    cacheFilePath: completedRunConfig.cacheFilePath ?? candleFingerprint.dataCachePath ?? null,
    requestedInterval: completedRunConfig.requestedInterval ?? completedRunConfig.timeframe ?? null,
    actualInterval: completedRunConfig.actualInterval ?? completedRunConfig.timeframe ?? null,
    intervalFallbackWarning: completedRunConfig.intervalFallbackWarning ?? null,
    requestSecurityTimeframes: completedRunConfig.requestSecurityTimeframes ?? [],
    requestSecurityDataMode: completedRunConfig.requestSecurityDataMode ?? "off",
    requestSecurityBarCounts: completedRunConfig.requestSecurityBarCounts ?? {},
    warmupRequestedBars: completedRunConfig.warmupRequestedBars,
    warmupRequiredBars: completedRunConfig.warmupRequiredBars,
    warmupAvailableBars: completedRunConfig.warmupAvailableBars,
    warmupUsedBars: completedRunConfig.warmupUsedBars,
    warmupSufficient: completedRunConfig.warmupSufficient,
    strictWarmupValidation: completedRunConfig.strictWarmupValidation === true,
  };
  const runFingerprint = buildRunFingerprint(completedRunConfig, candleFingerprint, tradingViewParity);
  const useLowerDatasetBackfill = Boolean(completedRunConfig.barMagnifierDataSource);
  return {
    ...result,
    ...freshness,
    tradingViewBackfillMode: useLowerDatasetBackfill ? completedRunConfig.tradingViewBackfillMode : (result.tradingViewBackfillMode ?? freshness.tradingViewBackfillMode ?? null),
    tradingViewBackfillPages: useLowerDatasetBackfill ? completedRunConfig.tradingViewBackfillPages : (result.tradingViewBackfillPages ?? freshness.tradingViewBackfillPages ?? null),
    tradingViewBackfillReachedRequestedStart: useLowerDatasetBackfill ? completedRunConfig.tradingViewBackfillReachedRequestedStart : (result.tradingViewBackfillReachedRequestedStart ?? freshness.tradingViewBackfillReachedRequestedStart ?? null),
    tradingViewBackfillStoppedReason: useLowerDatasetBackfill ? completedRunConfig.tradingViewBackfillStoppedReason : (result.tradingViewBackfillStoppedReason ?? freshness.tradingViewBackfillStoppedReason ?? null),
    tradingViewEarliestLowerTfReturned: useLowerDatasetBackfill ? completedRunConfig.tradingViewEarliestLowerTfReturned : (result.tradingViewEarliestLowerTfReturned ?? freshness.tradingViewEarliestLowerTfReturned ?? null),
    tradingViewLatestLowerTfReturned: useLowerDatasetBackfill ? completedRunConfig.tradingViewLatestLowerTfReturned : (result.tradingViewLatestLowerTfReturned ?? freshness.tradingViewLatestLowerTfReturned ?? null),
    barMagnifierHistoricalBackfillWarning: result.barMagnifierHistoricalBackfillWarning ?? null,
    runConfig: completedRunConfig,
    candleFingerprint,
    runFingerprint,
    tradingViewParity: {
      ...tradingViewParity,
      requestedSymbol: completedRunConfig.requestedSymbol,
      resolvedSymbol: completedRunConfig.resolvedSymbol,
      sourceSymbol: completedRunConfig.resolvedSymbol ?? completedRunConfig.requestedSymbol,
      source: completedRunConfig.source,
      timeframe: completedRunConfig.timeframe,
      initialCapital: completedRunConfig.initialCapital,
      defaultQtyType: completedRunConfig.defaultQtyType,
      defaultQtyValue: completedRunConfig.defaultQtyValue,
      commission: completedRunConfig.commissionRate,
      slippageTicks: completedRunConfig.slippageTicks,
      tickSize: completedRunConfig.tickSize,
      marketOrderFill: completedRunConfig.marketOrderFill ?? marketOrderFillLabel(completedRunConfig),
      processOrdersOnClose: completedRunConfig.processOrdersOnClose,
      calcOnOrderFills: completedRunConfig.calcOnOrderFills,
      backtestFillLimitsAssumptionTicks: completedRunConfig.backtestFillLimitsAssumptionTicks,
      backtestFillLimitsAssumption: completedRunConfig.backtestFillLimitsAssumptionTicks,
      allowedEntryDirection: completedRunConfig.allowedEntryDirection ?? "all",
      pyramiding: completedRunConfig.pyramiding,
      useBarMagnifier: completedRunConfig.useBarMagnifier === true,
      barMagnifierMode: result.barMagnifierMode ?? "off",
      barMagnifierLowerTimeframe: result.barMagnifierLowerTimeframe ?? completedRunConfig.barMagnifierLowerTimeframe ?? null,
      barMagnifierCoveragePct: result.barMagnifierCoveragePct ?? null,
      barMagnifierBarsTotal: result.barMagnifierBarsTotal ?? 0,
      barMagnifierBarsWithLowerTf: result.barMagnifierBarsWithLowerTf ?? 0,
      barMagnifierFallbackBars: result.barMagnifierFallbackBars ?? 0,
      barMagnifierWarnings: result.barMagnifierWarnings ?? [],
      barMagnifierRequestedFrom: result.barMagnifierRequestedFrom ?? completedRunConfig.barMagnifierRequestedFrom ?? null,
      barMagnifierRequestedTo: result.barMagnifierRequestedTo ?? completedRunConfig.barMagnifierRequestedTo ?? null,
      barMagnifierLowerTfLoadedFrom: result.barMagnifierLowerTfLoadedFrom ?? completedRunConfig.barMagnifierLowerTfLoadedFrom ?? null,
      barMagnifierLowerTfLoadedTo: result.barMagnifierLowerTfLoadedTo ?? completedRunConfig.barMagnifierLowerTfLoadedTo ?? null,
      barMagnifierLowerTfCandlesLoaded: result.barMagnifierLowerTfCandlesLoaded ?? completedRunConfig.barMagnifierLowerTfCandlesLoaded ?? 0,
      barMagnifierExpectedLowerTfCandlesApprox: result.barMagnifierExpectedLowerTfCandlesApprox ?? completedRunConfig.barMagnifierExpectedLowerTfCandlesApprox ?? null,
      barMagnifierLowerTfExpectedBarsApprox: result.barMagnifierLowerTfExpectedBarsApprox ?? completedRunConfig.barMagnifierLowerTfExpectedBarsApprox ?? null,
      barMagnifierLowerTfStartGapDays: result.barMagnifierLowerTfStartGapDays ?? completedRunConfig.barMagnifierLowerTfStartGapDays ?? null,
      barMagnifierLowerTfStartGapReason: result.barMagnifierLowerTfStartGapReason ?? completedRunConfig.barMagnifierLowerTfStartGapReason ?? null,
      barMagnifierLowerTfRequestedLimit: result.barMagnifierLowerTfRequestedLimit ?? completedRunConfig.barMagnifierLowerTfRequestedLimit ?? null,
      barMagnifierLowerTfEffectiveLimit: result.barMagnifierLowerTfEffectiveLimit ?? completedRunConfig.barMagnifierLowerTfEffectiveLimit ?? null,
      barMagnifierLowerTfMaxBarsCap: result.barMagnifierLowerTfMaxBarsCap ?? completedRunConfig.barMagnifierLowerTfMaxBarsCap ?? null,
      barMagnifierLowerTfCapReason: result.barMagnifierLowerTfCapReason ?? completedRunConfig.barMagnifierLowerTfCapReason ?? null,
      barMagnifierLowerTfCapWarning: result.barMagnifierLowerTfCapWarning ?? completedRunConfig.barMagnifierLowerTfCapWarning ?? null,
      barMagnifierLowerTfCachePath: result.barMagnifierLowerTfCachePath ?? completedRunConfig.barMagnifierLowerTfCachePath ?? null,
      barMagnifierLowerTfLoaderPath: result.barMagnifierLowerTfLoaderPath ?? completedRunConfig.barMagnifierLowerTfLoaderPath ?? null,
      barMagnifierLowerTfRequestStartMs: result.barMagnifierLowerTfRequestStartMs ?? completedRunConfig.barMagnifierLowerTfRequestStartMs ?? null,
      barMagnifierLowerTfRequestEndMs: result.barMagnifierLowerTfRequestEndMs ?? completedRunConfig.barMagnifierLowerTfRequestEndMs ?? null,
      barMagnifierLowerTfIntervalMs: result.barMagnifierLowerTfIntervalMs ?? completedRunConfig.barMagnifierLowerTfIntervalMs ?? null,
      barMagnifierDataLimitWarning: result.barMagnifierDataLimitWarning ?? completedRunConfig.barMagnifierDataLimitWarning ?? null,
      barMagnifierChunkCount: result.barMagnifierChunkCount ?? completedRunConfig.barMagnifierChunkCount ?? 0,
      barMagnifierCacheFilesUsed: result.barMagnifierCacheFilesUsed ?? completedRunConfig.barMagnifierCacheFilesUsed ?? [],
      tradingViewBackfillMode: result.tradingViewBackfillMode ?? completedRunConfig.tradingViewBackfillMode ?? null,
      tradingViewBackfillPages: result.tradingViewBackfillPages ?? completedRunConfig.tradingViewBackfillPages ?? null,
      tradingViewBackfillReachedRequestedStart: result.tradingViewBackfillReachedRequestedStart ?? completedRunConfig.tradingViewBackfillReachedRequestedStart ?? null,
      tradingViewBackfillStoppedReason: result.tradingViewBackfillStoppedReason ?? completedRunConfig.tradingViewBackfillStoppedReason ?? null,
      tradingViewEarliestLowerTfReturned: result.tradingViewEarliestLowerTfReturned ?? completedRunConfig.tradingViewEarliestLowerTfReturned ?? null,
      tradingViewLatestLowerTfReturned: result.tradingViewLatestLowerTfReturned ?? completedRunConfig.tradingViewLatestLowerTfReturned ?? null,
      barMagnifierHistoricalBackfillWarning: result.barMagnifierHistoricalBackfillWarning ?? completedRunConfig.barMagnifierHistoricalBackfillWarning ?? null,
      barMagnifierRequestedLowerTimeframe: result.barMagnifierRequestedLowerTimeframe ?? completedRunConfig.barMagnifierRequestedLowerTimeframe ?? null,
      barMagnifierActualLowerTimeframe: result.barMagnifierActualLowerTimeframe ?? completedRunConfig.barMagnifierActualLowerTimeframe ?? null,
      barMagnifierLowerTimeframeFallbackReason: result.barMagnifierLowerTimeframeFallbackReason ?? completedRunConfig.barMagnifierLowerTimeframeFallbackReason ?? null,
      refreshTradingViewData: completedRunConfig.refreshTradingViewData === true,
      includeRealtimeCandle: completedRunConfig.includeRealtimeCandle === true,
      dataFreshnessMode: completedRunConfig.dataFreshnessMode ?? null,
      requestedToRaw: completedRunConfig.requestedToRaw ?? completedRunConfig.to ?? null,
      requestedToTimestamp: completedRunConfig.requestedToTimestamp ?? null,
      effectiveToTimestamp: completedRunConfig.effectiveToTimestamp ?? null,
      toWasDateOnly: completedRunConfig.toWasDateOnly === true,
      toResolvedToNow: completedRunConfig.toResolvedToNow === true,
      toResolutionReason: completedRunConfig.toResolutionReason ?? null,
      actualLastCandleTimestamp: completedRunConfig.actualLastCandleTimestamp ?? candleFingerprint.lastBarTime ?? null,
      actualLastCandleAgeSeconds: completedRunConfig.actualLastCandleAgeSeconds ?? null,
      includesRealtimeCandle: completedRunConfig.includesRealtimeCandle === true,
      dataStaleWarning: completedRunConfig.dataStaleWarning ?? null,
      realtimeCandleWarning: completedRunConfig.realtimeCandleWarning ?? null,
      cacheUsed: completedRunConfig.cacheUsed === true,
      cacheRefreshed: completedRunConfig.cacheRefreshed === true,
      cacheFilePath: completedRunConfig.cacheFilePath ?? candleFingerprint.dataCachePath ?? null,
      requestedInterval: completedRunConfig.requestedInterval ?? completedRunConfig.timeframe ?? null,
      actualInterval: completedRunConfig.actualInterval ?? completedRunConfig.timeframe ?? null,
      intervalFallbackWarning: completedRunConfig.intervalFallbackWarning ?? null,
      marginLongPct: completedRunConfig.marginLongPct ?? 100,
      marginShortPct: completedRunConfig.marginShortPct ?? 100,
      marginSimulationEnabled: completedRunConfig.marginSimulationEnabled === true,
      marginMode: result.marginMode ?? completedRunConfig.marginMode ?? "off",
      marginCallCount: result.marginCallCount ?? 0,
      marginCalls: result.marginCalls ?? [],
      marketOrderFillMode: marketOrderFillMode(completedRunConfig),
    },
    researchSafetyLabels: buildResearchSafetyLabels(completedRunConfig, tradingViewParity),
    dataInfo: result.dataInfo ?? {
      requestedSource: completedRunConfig.requestedSource,
      resolvedSource: completedRunConfig.resolvedSource,
      requestedSymbol: completedRunConfig.requestedSymbol,
      resolvedSymbol: completedRunConfig.resolvedSymbol,
      requestedFrom: completedRunConfig.from,
      requestedTo: completedRunConfig.to,
      bars: candleFingerprint.barCount,
      first: candleFingerprint.firstBarTime,
      last: candleFingerprint.lastBarTime,
      refreshTradingViewData: completedRunConfig.refreshTradingViewData === true,
      includeRealtimeCandle: completedRunConfig.includeRealtimeCandle === true,
      dataFreshnessMode: completedRunConfig.dataFreshnessMode ?? null,
      requestedToRaw: completedRunConfig.requestedToRaw ?? completedRunConfig.to ?? null,
      requestedToTimestamp: completedRunConfig.requestedToTimestamp ?? null,
      effectiveToTimestamp: completedRunConfig.effectiveToTimestamp ?? null,
      toWasDateOnly: completedRunConfig.toWasDateOnly === true,
      toResolvedToNow: completedRunConfig.toResolvedToNow === true,
      toResolutionReason: completedRunConfig.toResolutionReason ?? null,
      actualLastCandleTimestamp: completedRunConfig.actualLastCandleTimestamp ?? candleFingerprint.lastBarTime ?? null,
      actualLastCandleAgeSeconds: completedRunConfig.actualLastCandleAgeSeconds ?? null,
      includesRealtimeCandle: completedRunConfig.includesRealtimeCandle === true,
      dataStaleWarning: completedRunConfig.dataStaleWarning ?? null,
      realtimeCandleWarning: completedRunConfig.realtimeCandleWarning ?? null,
      cacheUsed: completedRunConfig.cacheUsed === true,
      cacheRefreshed: completedRunConfig.cacheRefreshed === true,
      cacheFilePath: completedRunConfig.cacheFilePath ?? candleFingerprint.dataCachePath ?? null,
      requestedInterval: completedRunConfig.requestedInterval ?? completedRunConfig.timeframe ?? null,
      actualInterval: completedRunConfig.actualInterval ?? completedRunConfig.timeframe ?? null,
      intervalFallbackWarning: completedRunConfig.intervalFallbackWarning ?? null,
      warmupRequestedBars: completedRunConfig.warmupRequestedBars,
      warmupRequiredBars: completedRunConfig.warmupRequiredBars,
      warmupAvailableBars: completedRunConfig.warmupAvailableBars,
      warmupUsedBars: completedRunConfig.warmupUsedBars,
      warmupSufficient: completedRunConfig.warmupSufficient,
      strictWarmupValidation: completedRunConfig.strictWarmupValidation === true,
    },
    pineSourceHash: pineSource ? sha256(pineSource) : completedRunConfig.pineSourceHash,
  };
}

export function computeCandleFingerprint(bars = [], runConfig = {}) {
  const normalized = [...bars].sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
  return {
    barCount: normalized.length,
    firstBarTime: normalized[0]?.timestamp ?? null,
    lastBarTime: normalized.at(-1)?.timestamp ?? null,
    candleChecksum: sha256(normalized.map((bar) => [
      bar.timestamp,
      finiteText(bar.open),
      finiteText(bar.high),
      finiteText(bar.low),
      finiteText(bar.close),
      finiteText(bar.volume ?? 0),
    ].join("|")).join("\n")),
    source: runConfig.source ?? runConfig.resolvedSource ?? "unknown",
    provider: runConfig.source ?? runConfig.resolvedSource ?? "unknown",
    requestedSymbol: runConfig.requestedSymbol ?? null,
    resolvedSymbol: normalized.find((bar) => bar.sourceSymbol)?.sourceSymbol ?? runConfig.resolvedSymbol ?? runConfig.requestedSymbol ?? null,
    timeframe: runConfig.timeframe ?? null,
    dataCachePath: normalized.find((bar) => bar.dataCachePath)?.dataCachePath ?? null,
  };
}

export function buildRunFingerprint(runConfig, candleFingerprint, tradingViewParity = {}) {
  return {
    engineVersion: runConfig.engineVersion ?? ENGINE_VERSION,
    executionRoute: runConfig.executionRoute,
    routeReason: runConfig.routeReason,
    certificationProfile: runConfig.certificationProfile,
    certificationStatus: runConfig.certificationStatus || "UNVERIFIED",
    manifestVersion: runConfig.manifestVersion,
    manifestSha256: runConfig.manifestSha256,
    detectedFeatures: runConfig.detectedFeatures ?? [],
    blockingReasons: runConfig.blockingReasons ?? [],
    unsupportedPineFeatures: runConfig.unsupportedPineFeatures ?? [],
    tradingViewParity: { warnings: tradingViewParity.warnings ?? [] },
    source: runConfig.source,
    requestedSymbol: runConfig.requestedSymbol,
    resolvedSymbol: candleFingerprint.resolvedSymbol,
    timeframe: runConfig.timeframe,
    barCount: candleFingerprint.barCount,
    firstBarTime: candleFingerprint.firstBarTime,
    lastBarTime: candleFingerprint.lastBarTime,
    startDate: runConfig.startDate,
    endDate: runConfig.endDate,
    initialCapital: runConfig.initialCapital,
    defaultQtyType: runConfig.defaultQtyType,
    defaultQtyValue: runConfig.defaultQtyValue,
    commissionType: runConfig.commissionType,
    commissionValue: runConfig.commissionValue,
    commissionAwarePercentSizing: runConfig.commissionAwarePercentSizing !== false,
    warmupRequestedBars: runConfig.warmupRequestedBars ?? runConfig.warmupBars ?? 0,
    warmupRequiredBars: runConfig.warmupRequiredBars ?? runConfig.requiredWarmupBars ?? 0,
    warmupAvailableBars: runConfig.warmupAvailableBars ?? null,
    warmupUsedBars: runConfig.warmupUsedBars ?? 0,
    warmupSufficient: runConfig.warmupSufficient ?? null,
    strictWarmupValidation: runConfig.strictWarmupValidation === true,
    slippageTicks: runConfig.slippageTicks,
    tickSize: runConfig.tickSize,
    quantityStep: runConfig.quantityStep ?? 0,
    pointValue: runConfig.pointValue ?? 1,
    pyramiding: runConfig.pyramiding,
    processOrdersOnClose: runConfig.processOrdersOnClose,
    calcOnOrderFills: runConfig.calcOnOrderFills,
    closeOpenAtEnd: runConfig.closeOpenAtEnd,
    allowedEntryDirection: runConfig.allowedEntryDirection ?? null,
    backtestFillLimitsAssumptionTicks: runConfig.backtestFillLimitsAssumptionTicks,
    marketOrderFill: runConfig.marketOrderFill,
    useBarMagnifier: runConfig.useBarMagnifier === true,
    barMagnifierMode: tradingViewParity.barMagnifierMode ?? null,
    barMagnifierLowerTimeframe: runConfig.barMagnifierLowerTimeframe ?? null,
    barMagnifierCoveragePct: tradingViewParity.barMagnifierCoveragePct ?? null,
    barMagnifierFallbackBars: tradingViewParity.barMagnifierFallbackBars ?? null,
    barMagnifierRequestedFrom: tradingViewParity.barMagnifierRequestedFrom ?? null,
    barMagnifierRequestedTo: tradingViewParity.barMagnifierRequestedTo ?? null,
    barMagnifierLowerTfLoadedFrom: tradingViewParity.barMagnifierLowerTfLoadedFrom ?? null,
    barMagnifierLowerTfLoadedTo: tradingViewParity.barMagnifierLowerTfLoadedTo ?? null,
    barMagnifierLowerTfCandlesLoaded: tradingViewParity.barMagnifierLowerTfCandlesLoaded ?? 0,
    barMagnifierExpectedLowerTfCandlesApprox: tradingViewParity.barMagnifierExpectedLowerTfCandlesApprox ?? null,
    barMagnifierLowerTfExpectedBarsApprox: tradingViewParity.barMagnifierLowerTfExpectedBarsApprox ?? null,
    barMagnifierLowerTfStartGapDays: tradingViewParity.barMagnifierLowerTfStartGapDays ?? null,
    barMagnifierLowerTfStartGapReason: tradingViewParity.barMagnifierLowerTfStartGapReason ?? null,
    barMagnifierLowerTfRequestedLimit: tradingViewParity.barMagnifierLowerTfRequestedLimit ?? null,
    barMagnifierLowerTfEffectiveLimit: tradingViewParity.barMagnifierLowerTfEffectiveLimit ?? null,
    barMagnifierLowerTfMaxBarsCap: tradingViewParity.barMagnifierLowerTfMaxBarsCap ?? null,
    barMagnifierLowerTfCapReason: tradingViewParity.barMagnifierLowerTfCapReason ?? null,
    barMagnifierLowerTfCapWarning: tradingViewParity.barMagnifierLowerTfCapWarning ?? null,
    barMagnifierLowerTfCachePath: tradingViewParity.barMagnifierLowerTfCachePath ?? null,
    barMagnifierLowerTfLoaderPath: tradingViewParity.barMagnifierLowerTfLoaderPath ?? null,
    barMagnifierLowerTfRequestStartMs: tradingViewParity.barMagnifierLowerTfRequestStartMs ?? null,
    barMagnifierLowerTfRequestEndMs: tradingViewParity.barMagnifierLowerTfRequestEndMs ?? null,
    barMagnifierLowerTfIntervalMs: tradingViewParity.barMagnifierLowerTfIntervalMs ?? null,
    barMagnifierDataLimitWarning: tradingViewParity.barMagnifierDataLimitWarning ?? null,
    barMagnifierChunkCount: tradingViewParity.barMagnifierChunkCount ?? 0,
    tradingViewBackfillMode: tradingViewParity.tradingViewBackfillMode ?? null,
    tradingViewBackfillPages: tradingViewParity.tradingViewBackfillPages ?? null,
    tradingViewBackfillReachedRequestedStart: tradingViewParity.tradingViewBackfillReachedRequestedStart ?? null,
    tradingViewBackfillStoppedReason: tradingViewParity.tradingViewBackfillStoppedReason ?? null,
    tradingViewEarliestLowerTfReturned: tradingViewParity.tradingViewEarliestLowerTfReturned ?? null,
    tradingViewLatestLowerTfReturned: tradingViewParity.tradingViewLatestLowerTfReturned ?? null,
    barMagnifierHistoricalBackfillWarning: tradingViewParity.barMagnifierHistoricalBackfillWarning ?? null,
    barMagnifierRequestedLowerTimeframe: tradingViewParity.barMagnifierRequestedLowerTimeframe ?? null,
    barMagnifierActualLowerTimeframe: tradingViewParity.barMagnifierActualLowerTimeframe ?? null,
    barMagnifierLowerTimeframeFallbackReason: tradingViewParity.barMagnifierLowerTimeframeFallbackReason ?? null,
    refreshTradingViewData: runConfig.refreshTradingViewData === true,
    includeRealtimeCandle: runConfig.includeRealtimeCandle === true,
    dataFreshnessMode: tradingViewParity.dataFreshnessMode ?? runConfig.dataFreshnessMode ?? null,
    requestedToRaw: tradingViewParity.requestedToRaw ?? runConfig.requestedToRaw ?? runConfig.to ?? null,
    requestedToTimestamp: tradingViewParity.requestedToTimestamp ?? runConfig.requestedToTimestamp ?? null,
    effectiveToTimestamp: tradingViewParity.effectiveToTimestamp ?? runConfig.effectiveToTimestamp ?? null,
    toWasDateOnly: tradingViewParity.toWasDateOnly === true || runConfig.toWasDateOnly === true,
    toResolvedToNow: tradingViewParity.toResolvedToNow === true || runConfig.toResolvedToNow === true,
    toResolutionReason: tradingViewParity.toResolutionReason ?? runConfig.toResolutionReason ?? null,
    actualLastCandleTimestamp: tradingViewParity.actualLastCandleTimestamp ?? runConfig.actualLastCandleTimestamp ?? null,
    actualLastCandleAgeSeconds: tradingViewParity.actualLastCandleAgeSeconds ?? runConfig.actualLastCandleAgeSeconds ?? null,
    includesRealtimeCandle: tradingViewParity.includesRealtimeCandle === true,
    dataStaleWarning: tradingViewParity.dataStaleWarning ?? runConfig.dataStaleWarning ?? null,
    realtimeCandleWarning: tradingViewParity.realtimeCandleWarning ?? runConfig.realtimeCandleWarning ?? null,
    cacheUsed: tradingViewParity.cacheUsed === true,
    cacheRefreshed: tradingViewParity.cacheRefreshed === true,
    cacheFilePath: tradingViewParity.cacheFilePath ?? runConfig.cacheFilePath ?? null,
    requestedInterval: tradingViewParity.requestedInterval ?? runConfig.requestedInterval ?? runConfig.timeframe ?? null,
    actualInterval: tradingViewParity.actualInterval ?? runConfig.actualInterval ?? runConfig.timeframe ?? null,
    intervalFallbackWarning: tradingViewParity.intervalFallbackWarning ?? runConfig.intervalFallbackWarning ?? null,
    requestSecurityTimeframes: runConfig.requestSecurityTimeframes ?? [],
    requestSecurityDataMode: runConfig.requestSecurityDataMode ?? "off",
    requestSecurityBarCounts: runConfig.requestSecurityBarCounts ?? {},
    marginLongPct: runConfig.marginLongPct,
    marginShortPct: runConfig.marginShortPct,
    marginSimulationEnabled: runConfig.marginSimulationEnabled === true,
    marginMode: runConfig.marginMode ?? (runConfig.marginSimulationEnabled === true ? "basic" : "off"),
    candleChecksum: candleFingerprint.candleChecksum,
    dataCachePath: candleFingerprint.dataCachePath,
  };
}

export async function loadBarMagnifierData(context = {}) {
  const cfg = context.backtestConfig ?? {};
  const runConfig = context.runConfig ?? {};
  const emptyDiagnostics = emptyBarMagnifierDiagnostics(context.dataRequest, null);
  if (cfg.useBarMagnifier !== true) {
    return {
      backtestConfigPatch: {
        barMagnifierLowerBars: [],
        barMagnifierLowerTimeframe: null,
        barMagnifierWarnings: [],
        ...emptyDiagnostics,
      },
      runConfigPatch: {
        barMagnifierLowerTimeframe: null,
        ...emptyDiagnostics,
      },
    };
  }

  const lowerTimeframe = runConfig.barMagnifierRequestedLowerTimeframe ?? selectBarMagnifierLowerTimeframe(runConfig.timeframe);
  const baseDiagnostics = emptyBarMagnifierDiagnostics(context.dataRequest, lowerTimeframe);
  if (!lowerTimeframe) {
    const warning = `Bar Magnifier has no supported lower timeframe for ${runConfig.timeframe}; using OHLC fallback heuristic.`;
    return {
      backtestConfigPatch: {
        barMagnifierLowerBars: [],
        barMagnifierLowerTimeframe: null,
        barMagnifierWarnings: [warning],
        ...baseDiagnostics,
      },
      runConfigPatch: {
        barMagnifierLowerTimeframe: null,
        ...baseDiagnostics,
      },
    };
  }

  try {
    const loaded = await loadChunkedLowerTimeframeBars(context.dataRequest, runConfig.timeframe, lowerTimeframe);
    const diagnostics = buildLowerTimeframeDiagnostics({
      dataRequest: context.dataRequest,
      higherTimeframe: runConfig.timeframe,
      lowerTimeframe,
      lowerBars: loaded.lowerBars,
      chunkCount: loaded.chunkCount,
      cacheFilesUsed: loaded.cacheFilesUsed,
      loadWarnings: loaded.warnings,
      actualLowerTimeframe: loaded.actualLowerTimeframe,
      lowerTimeframeFallbackReason: loaded.lowerTimeframeFallbackReason,
      tradingViewBackfillMode: loaded.tradingViewBackfillMode,
      tradingViewBackfillPages: loaded.tradingViewBackfillPages,
      tradingViewBackfillReachedRequestedStart: loaded.tradingViewBackfillReachedRequestedStart,
      tradingViewBackfillStoppedReason: loaded.tradingViewBackfillStoppedReason,
      tradingViewEarliestLowerTfReturned: loaded.tradingViewEarliestLowerTfReturned,
      tradingViewLatestLowerTfReturned: loaded.tradingViewLatestLowerTfReturned,
      lowerTimeframeRequest: loaded.lowerTimeframeRequest,
      lowerTimeframeFreshness: loaded.lowerTimeframeFreshness,
    });
    return {
      backtestConfigPatch: {
        barMagnifierLowerBars: loaded.lowerBars,
        barMagnifierLowerTimeframe: lowerTimeframe,
        barMagnifierRequestedLowerTimeframe: lowerTimeframe,
        barMagnifierActualLowerTimeframe: loaded.actualLowerTimeframe ?? lowerTimeframe,
        barMagnifierLowerTimeframeFallbackReason: loaded.lowerTimeframeFallbackReason ?? null,
        barMagnifierWarnings: loaded.warnings,
        ...diagnostics,
      },
      runConfigPatch: {
        barMagnifierLowerTimeframe: lowerTimeframe,
        barMagnifierRequestedLowerTimeframe: lowerTimeframe,
        barMagnifierActualLowerTimeframe: loaded.actualLowerTimeframe ?? lowerTimeframe,
        barMagnifierLowerTimeframeFallbackReason: loaded.lowerTimeframeFallbackReason ?? null,
        ...diagnostics,
      },
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const diagnostics = {
      ...baseDiagnostics,
      barMagnifierDataLimitWarning: `Bar Magnifier lower-timeframe load failed for ${lowerTimeframe}: ${message}`,
    };
    return {
      backtestConfigPatch: {
        barMagnifierLowerBars: [],
        barMagnifierLowerTimeframe: lowerTimeframe,
        barMagnifierWarnings: [`Bar Magnifier lower-timeframe load failed for ${lowerTimeframe}: ${message}`],
        ...diagnostics,
      },
      runConfigPatch: {
        barMagnifierLowerTimeframe: lowerTimeframe,
        ...diagnostics,
      },
    };
  }
}

export async function loadRequestSecurityData(context = {}, pineSource = "", params = {}) {
  const runConfig = context.runConfig ?? {};
  if (!["pine:auto", "pine"].includes(String(runConfig.strategyName ?? "").toLowerCase()) || !/\brequest\.security\s*\(/iu.test(pineSource)) {
    return {
      backtestConfigPatch: { requestSecurityData: {}, requestSecurityWarnings: [] },
      runConfigPatch: { requestSecurityTimeframes: [], requestSecurityDataMode: "off", requestSecurityWarnings: [] },
    };
  }

  const specs = extractRequestSecuritySpecs(pineSource, params);
  const timeframes = [...new Set(specs.map((spec) => spec.timeframe).filter(Boolean))];
  if (timeframes.length === 0) {
    throw new Error("request.security() timeframe could not be resolved. Use a literal timeframe or input.timeframe with a resolvable default/parameter.");
  }
  const source = String(context.dataRequest?.source ?? "sample").toLowerCase();
  const providerNative = ["tradingview", "tv", "binance", "binance_spot"].includes(source);
  const warnings = [];
  const data = {};

  if (providerNative) {
    for (const timeframe of timeframes) {
      try {
        const bars = await loadBars({
          ...context.dataRequest,
          interval: timeframe,
          warmupBars: defaultWarmupBars(source, timeframe, context.dataRequest?.from),
          purpose: "request_security",
        });
        const symbol = normalizeSecuritySymbolKey(runConfig.requestedSymbol);
        data[`${symbol}|${timeframe}`] = bars;
        data[timeframe] = bars;
      } catch (error) {
        throw new Error(`request.security(${timeframe}) provider-native candles could not be loaded: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  } else {
    warnings.push("request.security higher-timeframe values will be aggregated from chart candles because this source has no separate provider-native HTF loader; exchange-session parity is not guaranteed.");
  }

  return {
    backtestConfigPatch: { requestSecurityData: data, requestSecurityWarnings: warnings },
    runConfigPatch: {
      requestSecurityTimeframes: timeframes,
      requestSecurityDataMode: providerNative ? "provider_native" : "chart_aggregation",
      requestSecurityWarnings: warnings,
      requestSecurityBarCounts: Object.fromEntries(timeframes.map((timeframe) => [timeframe, Array.isArray(data[timeframe]) ? data[timeframe].length : 0])),
    },
  };
}

export function selectBarMagnifierLowerTimeframe(timeframe = "1h") {
  const normalized = normalizeBinanceInterval(timeframe);
  const map = {
    "1d": "1h",
    "4h": "15m",
    "1h": "5m",
    "30m": "5m",
    "15m": "1m",
  };
  return map[normalized] ?? null;
}

async function loadChunkedLowerTimeframeBars(dataRequest = {}, higherTimeframe = "1h", lowerTimeframe = "5m") {
  const lowerSource = normalizeOptionalLowerDataSource(dataRequest.barMagnifierDataSource);
  if (lowerSource === "csv" || lowerSource === "dataset") {
    const loaded = await loadBars({
      source: lowerSource,
      csvPath: dataRequest.barMagnifierCsv,
      datasetPath: dataRequest.barMagnifierDatasetPath,
      symbol: dataRequest.symbol,
      interval: lowerTimeframe,
      from: dataRequest.from,
      to: dataRequest.to,
      warmupBars: 0,
    });
    const lowerBars = mergeLowerTimeframeBars([filterBarsToRange(loaded, dataRequest.from, dataRequest.to, higherTimeframe)]);
    const sourceLabel = lowerSource === "csv" ? "CSV" : "dataset";
    const mismatch = dataRequest.barMagnifierSourceMismatchWarning ? [dataRequest.barMagnifierSourceMismatchWarning] : [];
    return {
      lowerBars,
      chunkCount: 1,
      cacheFilesUsed: dataRequest.barMagnifierCsv ? [dataRequest.barMagnifierCsv] : dataRequest.barMagnifierDatasetPath ? [dataRequest.barMagnifierDatasetPath] : [],
      warnings: [
        `Bar Magnifier lower timeframe uses ${sourceLabel} dataset candles; exact TradingView Bar Magnifier parity is not guaranteed when higher/lower sources differ.`,
        ...mismatch,
      ],
      actualLowerTimeframe: lowerTimeframe,
      lowerTimeframeFallbackReason: null,
      tradingViewBackfillMode: "dataset",
      tradingViewBackfillPages: null,
      tradingViewBackfillReachedRequestedStart: lowerBars[0]?.timestamp ? lowerBars[0].timestamp.slice(0, 10) <= String(dataRequest.from ?? "").slice(0, 10) : false,
      tradingViewBackfillStoppedReason: null,
      tradingViewEarliestLowerTfReturned: lowerBars[0]?.timestamp ?? null,
      tradingViewLatestLowerTfReturned: lowerBars.at(-1)?.timestamp ?? null,
      lowerTimeframeRequest: {
        ...dataRequest,
        source: lowerSource,
        csvPath: dataRequest.barMagnifierCsv ?? null,
        datasetPath: dataRequest.barMagnifierDatasetPath ?? null,
        interval: lowerTimeframe,
        from: dataRequest.from ?? null,
        to: dataRequest.to ?? null,
        limit: lowerTimeframeLimit(dataRequest, higherTimeframe, lowerTimeframe),
      },
      lowerTimeframeFreshness: {
        requestedFromRaw: dataRequest.from ?? null,
        requestedToRaw: dataRequest.to ?? null,
        requestedLimit: lowerTimeframeLimit(dataRequest, higherTimeframe, lowerTimeframe),
        effectiveLimit: lowerBars.length,
        cacheFilePath: dataRequest.barMagnifierCsv ?? dataRequest.barMagnifierDatasetPath ?? null,
        loaderPath: `${lowerSource}_bar_magnifier_dataset`,
      },
    };
  }
  if (isTradingViewSource(dataRequest.source)) {
    const lowerRequest = buildBarMagnifierLowerTimeframeRequest(dataRequest, higherTimeframe, lowerTimeframe);
    const lowerBars = await fetchTradingViewBarsForRange(lowerRequest);
    const freshness = lowerBars?.dataFreshness ?? {};
    return {
      lowerBars,
      chunkCount: 1,
      cacheFilesUsed: [...new Set(lowerBars.map((bar) => bar?.dataCachePath).filter(Boolean))],
      warnings: [],
      actualLowerTimeframe: freshness.actualInterval ?? lowerTimeframe,
      lowerTimeframeFallbackReason: freshness.intervalFallbackWarning ?? null,
      tradingViewBackfillMode: freshness.tradingViewBackfillMode ?? "latest_n_only",
      tradingViewBackfillPages: freshness.tradingViewBackfillPages ?? 1,
      tradingViewBackfillReachedRequestedStart: freshness.tradingViewBackfillReachedRequestedStart ?? null,
      tradingViewBackfillStoppedReason: freshness.tradingViewBackfillStoppedReason ?? null,
      tradingViewEarliestLowerTfReturned: freshness.tradingViewEarliestLowerTfReturned ?? lowerBars[0]?.timestamp ?? null,
      tradingViewLatestLowerTfReturned: freshness.tradingViewLatestLowerTfReturned ?? lowerBars.at(-1)?.timestamp ?? null,
      lowerTimeframeRequest: lowerRequest,
      lowerTimeframeFreshness: freshness,
    };
  }
  const chunks = buildLowerTimeframeChunks(dataRequest, higherTimeframe, lowerTimeframe);
  const warnings = [];
  const chunkResults = [];
  for (const chunk of chunks) {
    try {
      chunkResults.push(await loadBars({
        ...dataRequest,
        interval: lowerTimeframe,
        from: chunk.from,
        to: chunk.to,
        warmupBars: 0,
        limit: chunk.limit,
      }));
    } catch (error) {
      warnings.push(`Bar Magnifier lower-timeframe chunk ${chunk.from ?? "start"} to ${chunk.to ?? "latest"} failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  const lowerBars = mergeLowerTimeframeBars(chunkResults);
  const cacheFilesUsed = [...new Set(chunkResults.flat().map((bar) => bar?.dataCachePath).filter(Boolean))];
  const firstFreshness = chunkResults.find((bars) => bars?.dataFreshness)?.dataFreshness ?? {};
  return {
    lowerBars,
    chunkCount: chunks.length,
    cacheFilesUsed,
      warnings,
      actualLowerTimeframe: firstFreshness.actualInterval ?? lowerTimeframe,
      lowerTimeframeFallbackReason: firstFreshness.intervalFallbackWarning ?? null,
      tradingViewBackfillMode: null,
      tradingViewBackfillPages: null,
      tradingViewBackfillReachedRequestedStart: null,
      tradingViewBackfillStoppedReason: null,
      tradingViewEarliestLowerTfReturned: null,
      tradingViewLatestLowerTfReturned: null,
  };
}

function normalizeOptionalLowerDataSource(value) {
  const normalized = String(value ?? "").trim().toLowerCase().replace(/-/g, "_");
  if (!normalized) return null;
  if (normalized === "csv") return "csv";
  if (normalized === "dataset") return "dataset";
  return null;
}

function filterBarsToRange(bars = [], from, to, timeframe = "1d") {
  const start = from ? new Date(from).getTime() : Number.NEGATIVE_INFINITY;
  const end = to ? dateEndMs(to, timeframe) : Number.POSITIVE_INFINITY;
  return bars.filter((bar) => {
    const ms = new Date(bar.timestamp).getTime();
    return Number.isFinite(ms) && ms >= start && ms < end;
  });
}

export function buildBarMagnifierLowerTimeframeRequest(dataRequest = {}, higherTimeframe = "1h", lowerTimeframe = "5m") {
  const limit = lowerTimeframeLimit(dataRequest, higherTimeframe, lowerTimeframe);
  return {
    ...dataRequest,
    interval: lowerTimeframe,
    from: dataRequest.from ?? null,
    to: dataRequest.to ?? null,
    warmupBars: 0,
    limit,
    purpose: "bar_magnifier",
  };
}

export function buildLowerTimeframeChunks(dataRequest = {}, higherTimeframe = "1h", lowerTimeframe = "5m") {
  const startMs = dateStartMs(dataRequest.from);
  const endMs = dateEndMs(dataRequest.to, higherTimeframe);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
    return [{
      from: dataRequest.from ?? null,
      to: dataRequest.to ?? null,
      limit: lowerTimeframeLimit(dataRequest, higherTimeframe, lowerTimeframe),
    }];
  }
  const lowerStep = intervalMs(lowerTimeframe);
  const chunkSpan = Math.max(lowerStep, lowerStep * LOWER_TF_CHUNK_TARGET_BARS);
  const chunks = [];
  for (let chunkStart = startMs; chunkStart < endMs; chunkStart += chunkSpan) {
    const chunkEndExclusive = Math.min(endMs, chunkStart + chunkSpan);
    chunks.push({
      from: isoDate(chunkStart),
      to: isoDate(Math.max(chunkStart, chunkEndExclusive - lowerStep)),
      limit: LOWER_TF_CHUNK_TARGET_BARS,
    });
  }
  return chunks.length > 0 ? chunks : [{
    from: dataRequest.from ?? null,
    to: dataRequest.to ?? null,
    limit: lowerTimeframeLimit(dataRequest, higherTimeframe, lowerTimeframe),
  }];
}

export function mergeLowerTimeframeBars(chunks = []) {
  const byTimestamp = new Map();
  for (const bar of chunks.flat()) {
    if (!isValidLowerTimeframeBar(bar)) continue;
    const timestamp = new Date(bar.timestamp).toISOString();
    if (!byTimestamp.has(timestamp)) byTimestamp.set(timestamp, { ...bar, timestamp });
  }
  return [...byTimestamp.values()].sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
}

export function buildLowerTimeframeDiagnostics({
  dataRequest = {},
  higherTimeframe = "1h",
  lowerTimeframe = null,
  lowerBars = [],
  chunkCount = 0,
  cacheFilesUsed = [],
  loadWarnings = [],
  actualLowerTimeframe = lowerTimeframe,
  lowerTimeframeFallbackReason = null,
  tradingViewBackfillMode = null,
  tradingViewBackfillPages = null,
  tradingViewBackfillReachedRequestedStart = null,
  tradingViewBackfillStoppedReason = null,
  tradingViewEarliestLowerTfReturned = null,
  tradingViewLatestLowerTfReturned = null,
  lowerTimeframeRequest = null,
  lowerTimeframeFreshness = null,
} = {}) {
  const base = emptyBarMagnifierDiagnostics(dataRequest, lowerTimeframe);
  const first = lowerBars[0]?.timestamp ?? null;
  const last = lowerBars.at(-1)?.timestamp ?? null;
  const expected = expectedLowerCandlesApprox(dataRequest, higherTimeframe, lowerTimeframe);
  const loaded = lowerBars.length;
  const startGap = lowerTfStartGapDiagnostics({
    requestedFrom: dataRequest.from,
    loadedFrom: first,
    lowerTimeframe,
    expected,
    loaded,
    tradingViewBackfillMode,
    tradingViewBackfillStoppedReason,
    lowerTimeframeFreshness,
  });
  const warning = buildLowerTfDataLimitWarning({
    lowerTimeframe,
    loaded,
    expected,
    first,
    last,
    loadWarnings,
    dataRequest,
    tradingViewBackfillMode,
    tradingViewBackfillReachedRequestedStart,
    tradingViewBackfillStoppedReason,
    tradingViewEarliestLowerTfReturned,
  });
  const historicalWarning = buildBarMagnifierHistoricalBackfillWarning({
    dataRequest,
    lowerTimeframe,
    loaded,
    expected,
    first,
    fallbackBars: null,
    coveragePct: null,
    tradingViewBackfillMode,
    tradingViewBackfillReachedRequestedStart,
    tradingViewBackfillStoppedReason,
    tradingViewEarliestLowerTfReturned,
  });
  return {
    ...base,
    barMagnifierLowerTfLoadedFrom: first,
    barMagnifierLowerTfLoadedTo: last,
    barMagnifierLowerTfCandlesLoaded: loaded,
    barMagnifierExpectedLowerTfCandlesApprox: expected,
    barMagnifierLowerTfExpectedBarsApprox: expected,
    barMagnifierLowerTfStartGapDays: startGap.days,
    barMagnifierLowerTfStartGapReason: startGap.reason,
    barMagnifierLowerTfRequestedLimit: lowerTimeframeRequest?.limit ?? lowerTimeframeFreshness?.requestedLimit ?? null,
    barMagnifierLowerTfEffectiveLimit: lowerTimeframeFreshness?.effectiveLimit ?? null,
    barMagnifierLowerTfMaxBarsCap: lowerTimeframeFreshness?.maxBarsCap ?? (TRADINGVIEW_LOWER_TF_MAX_PAGES * TRADINGVIEW_LOWER_TF_PAGE_SIZE),
    barMagnifierLowerTfCapReason: startGap.capReason,
    barMagnifierLowerTfCapWarning: lowerTimeframeFreshness?.capWarning ?? null,
    barMagnifierLowerTfCachePath: lowerTimeframeFreshness?.cacheFilePath ?? cacheFilesUsed[0] ?? null,
    barMagnifierLowerTfLoaderPath: lowerTimeframeFreshness?.loaderPath ?? null,
    barMagnifierLowerTfRequestStartMs: lowerTimeframeFreshness?.startMs ?? null,
    barMagnifierLowerTfRequestEndMs: lowerTimeframeFreshness?.endMs ?? null,
    barMagnifierLowerTfIntervalMs: lowerTimeframe ? intervalMs(lowerTimeframe) : null,
    barMagnifierDataLimitWarning: warning,
    barMagnifierChunkCount: chunkCount,
    barMagnifierCacheFilesUsed: [...new Set(cacheFilesUsed)].slice(0, 50),
    tradingViewBackfillMode,
    tradingViewBackfillPages,
    tradingViewBackfillReachedRequestedStart,
    tradingViewBackfillStoppedReason,
    tradingViewEarliestLowerTfReturned,
    tradingViewLatestLowerTfReturned,
    barMagnifierHistoricalBackfillWarning: historicalWarning,
    barMagnifierRequestedLowerTimeframe: lowerTimeframe,
    barMagnifierActualLowerTimeframe: actualLowerTimeframe ?? lowerTimeframe,
    barMagnifierLowerTimeframeFallbackReason: lowerTimeframeFallbackReason ?? null,
  };
}

function emptyBarMagnifierDiagnostics(dataRequest = {}, lowerTimeframe = null) {
  return {
    barMagnifierRequestedFrom: dataRequest.from ?? null,
    barMagnifierRequestedTo: dataRequest.to ?? null,
    barMagnifierLowerTfLoadedFrom: null,
    barMagnifierLowerTfLoadedTo: null,
    barMagnifierLowerTfCandlesLoaded: 0,
    barMagnifierExpectedLowerTfCandlesApprox: expectedLowerCandlesApprox(dataRequest, dataRequest.interval ?? "1h", lowerTimeframe),
    barMagnifierLowerTfExpectedBarsApprox: expectedLowerCandlesApprox(dataRequest, dataRequest.interval ?? "1h", lowerTimeframe),
    barMagnifierLowerTfStartGapDays: null,
    barMagnifierLowerTfStartGapReason: null,
    barMagnifierLowerTfRequestedLimit: null,
    barMagnifierLowerTfEffectiveLimit: null,
    barMagnifierLowerTfMaxBarsCap: null,
    barMagnifierLowerTfCapReason: null,
    barMagnifierLowerTfCapWarning: null,
    barMagnifierLowerTfCachePath: null,
    barMagnifierLowerTfLoaderPath: null,
    barMagnifierLowerTfRequestStartMs: null,
    barMagnifierLowerTfRequestEndMs: null,
    barMagnifierLowerTfIntervalMs: lowerTimeframe ? intervalMs(lowerTimeframe) : null,
    barMagnifierDataLimitWarning: null,
    barMagnifierChunkCount: 0,
    barMagnifierCacheFilesUsed: [],
    tradingViewBackfillMode: null,
    tradingViewBackfillPages: null,
    tradingViewBackfillReachedRequestedStart: null,
    tradingViewBackfillStoppedReason: null,
    tradingViewEarliestLowerTfReturned: null,
    tradingViewLatestLowerTfReturned: null,
    barMagnifierHistoricalBackfillWarning: null,
    barMagnifierRequestedLowerTimeframe: lowerTimeframe,
    barMagnifierActualLowerTimeframe: lowerTimeframe,
    barMagnifierLowerTimeframeFallbackReason: null,
  };
}

function expectedLowerCandlesApprox(dataRequest = {}, higherTimeframe = "1h", lowerTimeframe = null) {
  if (!lowerTimeframe) return null;
  const startMs = dateStartMs(dataRequest.from);
  const endMs = dateEndMs(dataRequest.to, higherTimeframe);
  const lowerStep = intervalMs(lowerTimeframe);
  if (![startMs, endMs, lowerStep].every(Number.isFinite) || endMs <= startMs || lowerStep <= 0) return null;
  return Math.max(0, Math.ceil((endMs - startMs) / lowerStep));
}

function buildLowerTfDataLimitWarning({
  lowerTimeframe,
  loaded,
  expected,
  first,
  last,
  loadWarnings = [],
  dataRequest = {},
  tradingViewBackfillMode = null,
  tradingViewBackfillReachedRequestedStart = null,
  tradingViewBackfillStoppedReason = null,
  tradingViewEarliestLowerTfReturned = null,
} = {}) {
  if (isTradingViewSource(dataRequest.source)) {
    const historical = buildBarMagnifierHistoricalBackfillWarning({
      dataRequest,
      lowerTimeframe,
      loaded,
      expected,
      first,
      tradingViewBackfillMode,
      tradingViewBackfillReachedRequestedStart,
      tradingViewBackfillStoppedReason,
      tradingViewEarliestLowerTfReturned,
    });
    if (historical) return historical;
  }
  const cleanWarnings = compactChunkWarnings(loadWarnings);
  if (cleanWarnings.length > 0 && loaded === 0) return cleanWarnings.join(" ");
  if (!Number.isFinite(expected) || expected <= 0) return cleanWarnings.length > 0 ? cleanWarnings.join(" ") : null;
  if (loaded >= Math.floor(expected * 0.8)) return loadWarnings.length > 0 ? loadWarnings.join(" ") : null;
  const percent = round2((loaded / expected) * 100);
  const range = first && last ? ` Loaded range ${first} to ${last}.` : "";
  const prefix = cleanWarnings.length > 0 ? `${cleanWarnings.join(" ")} ` : "";
  return `${prefix}Bar Magnifier lower-timeframe data appears limited: loaded ${loaded}/${expected} expected ${lowerTimeframe ?? "lower-timeframe"} candles (${percent}%).${range}`;
}

export function buildBarMagnifierHistoricalBackfillWarning({
  dataRequest = {},
  lowerTimeframe = null,
  loaded = 0,
  expected = null,
  first = null,
  fallbackBars = null,
  coveragePct = null,
  tradingViewBackfillMode = null,
  tradingViewBackfillReachedRequestedStart = null,
  tradingViewBackfillStoppedReason = null,
  tradingViewEarliestLowerTfReturned = null,
} = {}) {
  if (!isTradingViewSource(dataRequest.source)) return null;
  if (tradingViewBackfillMode === "paged_backfill" && tradingViewBackfillReachedRequestedStart === true) {
    return null;
  }
  if (!Number.isFinite(Number(expected)) || Number(expected) <= 0) return null;
  const percent = round2((Number(loaded) / Number(expected)) * 100);
  if (percent >= 80 && tradingViewBackfillMode !== "provider_limited") return null;
  const requestedStart = dataRequest.from ?? "start";
  const earliest = tradingViewEarliestLowerTfReturned ?? first ?? "none";
  const fallbackText = Number.isFinite(Number(fallbackBars))
    ? ` ${fallbackBars}/${dataRequest.__higherBarsTotal ?? "?"} higher bars used OHLC fallback.`
    : "";
  const coverageText = Number.isFinite(Number(coveragePct)) ? ` Coverage ${coveragePct}%.` : ` Loaded ${loaded}/${expected} expected ${lowerTimeframe ?? "lower-timeframe"} candles (${percent}%).`;
  const reason = tradingViewBackfillStoppedReason ? ` Stopped reason: ${tradingViewBackfillStoppedReason}.` : "";
  const dateAnchorNote = tradingViewBackfillMode === "provider_limited"
    ? " TradingView loader returned latest-N/backfilled lower-timeframe candles only; it could not date-anchor old lower-TF history through the current websocket path. Use an alternate lower-TF source or CSV for full historical Bar Magnifier."
    : "";
  return `Bar Magnifier TradingView lower-timeframe backfill could not reach requested start. Requested ${requestedStart}, earliest returned ${earliest}.${coverageText}${fallbackText} This is a TradingView/source backfill limitation or loader pagination limitation.${dateAnchorNote}${reason}`;
}

function compactChunkWarnings(warnings = []) {
  const filtered = [...new Set((warnings ?? []).filter(Boolean))];
  if (filtered.length <= 1) return filtered;
  const chunkFailures = filtered.filter((warning) => /lower-timeframe chunk .* failed/iu.test(warning));
  if (chunkFailures.length === filtered.length) {
    return [`${chunkFailures.length} Bar Magnifier lower-timeframe chunks failed; see provider/source backfill diagnostics for loaded range and coverage.`];
  }
  return filtered;
}

function isTradingViewSource(source) {
  return ["tradingview", "tv"].includes(String(source ?? "").toLowerCase());
}

function isValidLowerTimeframeBar(bar) {
  if (!bar?.timestamp) return false;
  const time = new Date(bar.timestamp).getTime();
  const values = [bar.open, bar.high, bar.low, bar.close].map(Number);
  return (
    Number.isFinite(time) &&
    values.every((value) => Number.isFinite(value) && value > 0) &&
    Number(bar.high) >= Math.max(Number(bar.open), Number(bar.close)) &&
    Number(bar.low) <= Math.min(Number(bar.open), Number(bar.close))
  );
}

function dateStartMs(value) {
  if (!value) return NaN;
  const ms = new Date(value).getTime();
  return Number.isFinite(ms) ? ms : NaN;
}

function dateEndMs(value, higherTimeframe = "1h") {
  if (!value) return NaN;
  const ms = new Date(value).getTime();
  return Number.isFinite(ms) ? ms + intervalMs(higherTimeframe) : NaN;
}

function isoDate(ms) {
  return new Date(ms).toISOString().slice(0, 10);
}

function lowerTimeframeLimit(dataRequest = {}, higherTimeframe = "1h", lowerTimeframe = "5m") {
  const requested = Number(dataRequest.limit ?? 1000) || 1000;
  const expected = expectedLowerCandlesApprox(dataRequest, higherTimeframe, lowerTimeframe);
  if (Number.isFinite(expected) && expected > 0) return Math.max(Math.ceil(expected) + 25, requested);
  const ratio = Math.max(1, Math.ceil(intervalMs(higherTimeframe) / intervalMs(lowerTimeframe)));
  return Math.max(requested * ratio + 100, requested);
}

function lowerTfStartGapDiagnostics({
  requestedFrom = null,
  loadedFrom = null,
  lowerTimeframe = null,
  expected = null,
  loaded = 0,
  tradingViewBackfillMode = null,
  tradingViewBackfillStoppedReason = null,
  lowerTimeframeFreshness = null,
} = {}) {
  const requestedMs = requestedFrom ? new Date(requestedFrom).getTime() : NaN;
  const loadedMs = loadedFrom ? new Date(loadedFrom).getTime() : NaN;
  const days = Number.isFinite(requestedMs) && Number.isFinite(loadedMs) && loadedMs > requestedMs
    ? round2((loadedMs - requestedMs) / 86_400_000)
    : 0;
  const requestedLimit = Number(lowerTimeframeFreshness?.requestedLimit ?? expected);
  const effectiveLimit = Number(lowerTimeframeFreshness?.effectiveLimit ?? requestedLimit);
  const maxBarsCap = Number(lowerTimeframeFreshness?.maxBarsCap);
  const capWarning = lowerTimeframeFreshness?.capWarning ?? null;
  const capReason = capWarning
    ? `Requested ${lowerTimeframe ?? "lower-timeframe"} range requires approximately ${requestedLimit} candles, but this TradingView websocket loader safety cap is ${effectiveLimit}.`
    : null;
  if (!Number.isFinite(days) || days <= 0) {
    return { days: 0, reason: null, capReason };
  }
  if (capWarning) {
    return {
      days,
      reason: `${capReason} Loaded data starts ${days} days after requested start; results use OHLC fallback before ${loadedFrom}.`,
      capReason,
    };
  }
  if (tradingViewBackfillMode === "provider_limited") {
    return {
      days,
      reason: `TradingView websocket backfill stopped before requested start (${tradingViewBackfillStoppedReason ?? "provider_limited"}). Requested ${requestedFrom}, earliest returned ${loadedFrom}; loaded ${loaded}/${expected ?? "?"} expected candles, so earlier higher bars use OHLC fallback.`,
      capReason,
    };
  }
  if (Number.isFinite(maxBarsCap) && Number.isFinite(requestedLimit) && requestedLimit > maxBarsCap) {
    return {
      days,
      reason: `Requested ${lowerTimeframe ?? "lower-timeframe"} history needs ${requestedLimit} candles, above current cap ${maxBarsCap}; loaded data starts ${days} days late.`,
      capReason: capReason ?? `Requested ${requestedLimit} candles exceeds cap ${maxBarsCap}.`,
    };
  }
  return {
    days,
    reason: `Loaded lower-timeframe data starts ${days} days after requested start. Requested ${requestedFrom}, earliest returned ${loadedFrom}.`,
    capReason,
  };
}

function normalizeBarMagnifierLowerTimeframe(value) {
  if (value === undefined || value === null || value === "") return null;
  const normalized = normalizeBinanceInterval(value);
  const supported = new Set(["1m", "5m", "15m", "30m", "1h"]);
  return supported.has(normalized) ? normalized : null;
}

export function buildResearchSafetyLabels(runConfig = {}, tradingViewParity = {}, aggregateComparison = null) {
  const labels = ["research-only", "reproducible-local-run", "data-fingerprint-locked"];
  if (runConfig.executionRoute) labels.push(runConfig.executionRoute);
  if ((tradingViewParity.warnings ?? []).length > 0) labels.push("has-parity-warnings");
  if (aggregateComparison?.severity === "green") labels.push("tradingview-aggregate-close");
  if (["yellow", "red"].includes(aggregateComparison?.severity)) labels.push("tradingview-aggregate-mismatch");
  if (runConfig.executionRoute === "manual-adapter" && !runConfig.manualAdapterTested) labels.push("manual-adapter-untested");
  return [...new Set(labels)];
}

export function determineExecutionRoute(strategyName = "pine:auto", pineSource = "", certificationProfile = "none", preAnalysis = null) {
  const normalized = String(strategyName ?? "").toLowerCase();
  const unsupportedPineFeatures = detectUnsupportedPineFeatures(pineSource);
  
  let certificationStatus = "UNVERIFIED";
  let manifestVersion = null;
  let manifestSha256 = null;
  let blockingReasons = [];
  const detectedFeatures = preAnalysis ? preAnalysis.detectedKind : analyzePine(pineSource).detectedKind;

  if (certificationProfile && certificationProfile !== "none" && certificationProfile !== "UNVERIFIED") {
    manifestVersion = certificationProfile;
    try {
      const enforced = enforceCapabilityProfile(pineSource, preAnalysis ?? analyzePine(pineSource), certificationProfile);
      manifestSha256 = enforced.manifestSha;
      certificationStatus = "TV_PARITY_SAFE";
    } catch (error) {
      const match = error.message.match(/^\[(.*?)\]/);
      certificationStatus = match ? match[1] : "BLOCKED_UNSUPPORTED";
      blockingReasons.push(error.message);
      return { 
        executionRoute: "blocked", 
        routeReason: error.message, 
        unsupportedPineFeatures,
        certificationProfile,
        certificationStatus,
        manifestVersion,
        manifestSha256: error.manifestSha || null,
        detectedFeatures,
        blockingReasons
      };
    }
  }

  if (normalized !== "pine:auto" && normalized !== "pine") {
    return { executionRoute: "preset", routeReason: `Explicit strategy ${strategyName}`, unsupportedPineFeatures, certificationProfile, certificationStatus, manifestVersion, manifestSha256, detectedFeatures, blockingReasons };
  }
  const analysis = preAnalysis ?? analyzePine(pineSource);
  if (analysis.detectedKind === "manual_required") {
    return {
      executionRoute: "manual-adapter",
      routeReason: "pine:auto detected Pine features that require a dedicated manual adapter",
      unsupportedPineFeatures,
      certificationProfile,
      certificationStatus,
      manifestVersion,
      manifestSha256,
      detectedFeatures,
      blockingReasons
    };
  }
  if (["metal_flow_breaker", "metal_trend_flow", "gaussian_channel"].includes(analysis.detectedKind)) {
    return {
      executionRoute: "manual-adapter",
      routeReason: `pine:auto detected known manual route ${analysis.detectedKind}`,
      unsupportedPineFeatures,
      certificationProfile,
      certificationStatus,
      manifestVersion,
      manifestSha256,
      detectedFeatures,
      blockingReasons
    };
  }
  return {
    executionRoute: "generic-pine",
    routeReason: unsupportedPineFeatures.length > 0
      ? "Generic Pine route requested but unsupported features were detected."
      : "pine:auto fell through to generic Pine adapter.",
    unsupportedPineFeatures,
    certificationProfile,
    certificationStatus,
    manifestVersion,
    manifestSha256,
    detectedFeatures,
    blockingReasons
  };
}

export function detectUnsupportedPineFeatures(source = "") {
  return detectUnsupportedPineFeatureNames(source);
}

export function resolveDataSource(source = "sample", symbol = "") {
  const normalizedSource = String(source ?? "sample").toLowerCase();
  const allowedSources = [
    "sample",
    "csv",
    "dataset",
    "binance",
    "binance_spot",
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
  if (!allowedSources.includes(normalizedSource)) throw new Error(`Data source invalid hai: ${source}.`);
  if (isMetalSymbol(String(symbol ?? "").trim().toUpperCase()) && !["csv", "dataset", "tradingview", "tv", "stooq", "stooq-spot", "metalspot", "yahoo", "yf", "yahoo-finance"].includes(normalizedSource)) {
    return "tradingview";
  }
  return normalizedSource;
}

function defaultWarmupBars(source, timeframe, from) {
  if (!from) return 0;
  const normalizedInterval = String(timeframe ?? "1d").toLowerCase();
  if (normalizedInterval === "1d" || normalizedInterval === "d") return 5000;
  if (normalizedInterval.endsWith("h")) return 3000;
  return 1500;
}

function extractRequestSecuritySpecs(source, params = {}) {
  const defaults = extractTimeframeInputDefaults(source);
  const values = { ...defaults, ...params };
  const calls = extractNamedCalls(source, "request.security");
  return calls.map((argsText) => {
    const args = splitPineArgs(argsText);
    const timeframeArg = args[1] ?? namedPineArg(args, "timeframe");
    return {
      timeframe: resolveSecurityTimeframeArg(timeframeArg, values),
      symbolExpression: args[0] ?? namedPineArg(args, "symbol") ?? "syminfo.tickerid",
    };
  });
}

function extractTimeframeInputDefaults(source) {
  const values = {};
  for (const match of String(source ?? "").matchAll(/^\s*(?:var\s+|varip\s+)?(?:string\s+)?([A-Za-z_]\w*)\s*=\s*input\.timeframe\s*\((.*)\)\s*$/gimu)) {
    const args = splitPineArgs(match[2]);
    const value = args.find((arg) => !/^\s*[A-Za-z_]\w*\s*=/u.test(arg)) ?? namedPineArg(args, "defval");
    values[match[1]] = stripPineString(value);
  }
  return values;
}

function resolveSecurityTimeframeArg(raw, values = {}) {
  const text = String(raw ?? "").trim();
  if (!text) return null;
  if (/^input\.timeframe\s*\(/iu.test(text)) {
    const open = text.indexOf("(");
    const close = matchingPineParen(text, open);
    const args = splitPineArgs(text.slice(open + 1, close));
    return normalizeSecurityTimeframeValue(stripPineString(args[0] ?? namedPineArg(args, "defval")));
  }
  if (/^['"]/u.test(text)) return normalizeSecurityTimeframeValue(stripPineString(text));
  if (Object.prototype.hasOwnProperty.call(values, text)) return normalizeSecurityTimeframeValue(values[text]);
  return null;
}

function normalizeSecurityTimeframeValue(value) {
  const raw = String(value ?? "").trim();
  if (!raw) return null;
  if (/^\d+$/u.test(raw)) return Number(raw) % 60 === 0 ? `${Number(raw) / 60}h` : `${Number(raw)}m`;
  if (/^\d*D$/iu.test(raw)) return `${Number.parseInt(raw, 10) || 1}d`;
  if (/^\d*W$/iu.test(raw)) return `${Number.parseInt(raw, 10) || 1}w`;
  if (/^\d*M$/u.test(raw)) return `${Number.parseInt(raw, 10) || 1}M`;
  return normalizeBinanceInterval(raw);
}

function extractNamedCalls(source, name) {
  const calls = [];
  const text = String(source ?? "");
  const pattern = new RegExp(`\\b${name.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")}\\s*\\(`, "giu");
  for (const match of text.matchAll(pattern)) {
    const open = text.indexOf("(", match.index);
    const close = matchingPineParen(text, open);
    if (close > open) calls.push(text.slice(open + 1, close));
  }
  return calls;
}

function matchingPineParen(text, openIndex) {
  let depth = 0;
  let quoted = false;
  for (let index = openIndex; index < text.length; index += 1) {
    const char = text[index];
    if ((char === '"' || char === "'") && text[index - 1] !== "\\") quoted = !quoted;
    if (quoted) continue;
    if (char === "(") depth += 1;
    if (char === ")") {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return -1;
}

function splitPineArgs(source) {
  const args = [];
  let current = "";
  let depth = 0;
  let quoted = false;
  for (const char of String(source ?? "")) {
    if (char === '"') quoted = !quoted;
    if (!quoted) {
      if ("([{".includes(char)) depth += 1;
      if (")]}".includes(char)) depth -= 1;
      if (char === "," && depth === 0) {
        args.push(current.trim());
        current = "";
        continue;
      }
    }
    current += char;
  }
  if (current.trim()) args.push(current.trim());
  return args;
}

function namedPineArg(args, name) {
  const match = args.find((arg) => new RegExp(`^\\s*${name}\\s*=`, "iu").test(arg));
  return match ? match.replace(new RegExp(`^\\s*${name}\\s*=\\s*`, "iu"), "") : null;
}

function stripPineString(value) {
  return String(value ?? "").trim().replace(/^["']|["']$/gu, "");
}

function normalizeSecuritySymbolKey(value) {
  return String(value ?? "").trim().toUpperCase();
}

export function inferTickSize(symbol) {
  const normalized = String(symbol ?? "").toUpperCase();
  if (normalized.includes("XAU") || normalized.includes("GOLD")) return 0.01;
  if (normalized.includes("XAG") || normalized.includes("SILVER")) return 0.001;
  if (normalized.includes("BTC")) return 0.01;
  if (normalized.includes("ETH")) return 0.01;
  return 0.01;
}

export function defaultProcessOrdersOnCloseFor(strategyName, pineSettings = {}) {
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

export function isPlainAmbiguousTradingViewSymbol(symbol) {
  const raw = String(symbol ?? "").trim();
  return Boolean(raw && !raw.includes(":") && tradingViewSymbolCandidates(raw).length > 1);
}

function collectWarnings(result, runConfig) {
  const warnings = [...(result.tradingViewParity?.warnings ?? []), ...(result.config?.tradingViewParityWarnings ?? []), ...(runConfig.tradingViewParityWarnings ?? [])];
  if (isPlainAmbiguousTradingViewSymbol(runConfig.requestedSymbol) && ["tradingview", "tv"].includes(String(runConfig.source).toLowerCase())) {
    if (runConfig.resolvedSymbol && runConfig.resolvedSymbol !== runConfig.requestedSymbol) {
      warnings.push(`TradingView alias used: requested "${runConfig.requestedSymbol}" resolved to "${runConfig.resolvedSymbol}". For exact chart parity, paste the exact TradingView chart symbol.`);
    } else {
      warnings.push(`TradingView alias used: requested "${runConfig.requestedSymbol}". For exact chart parity, paste the exact TradingView chart symbol.`);
    }
  }
  if ((runConfig.unsupportedPineFeatures ?? []).length > 0) {
    warnings.push(`Unsupported Pine features detected: ${runConfig.unsupportedPineFeatures.join(", ")}.`);
  }
  if (runConfig.allowEntryInUnsupported === true) {
    warnings.push("Unsupported strategy.risk.allow_entry_in() form detected; use strategy.direction.long, strategy.direction.short, or strategy.direction.all.");
  }
  if (runConfig.useBarMagnifier) {
    const barWarnings = result.barMagnifierWarnings ?? [];
    if (barWarnings.length > 0) {
      warnings.push(...barWarnings);
    } else if (result.barMagnifierMode === "lower_tf") {
      warnings.push("Bar Magnifier uses lower-timeframe candles when available; exact TradingView Bar Magnifier parity is not guaranteed.");
    } else {
      warnings.push("Bar Magnifier requested but lower timeframe data unavailable; using OHLC heuristic.");
    }
  }
  if (runConfig.dataStaleWarning) warnings.push(runConfig.dataStaleWarning);
  if (runConfig.realtimeCandleWarning) warnings.push(runConfig.realtimeCandleWarning);
  if (runConfig.intervalFallbackWarning) warnings.push(runConfig.intervalFallbackWarning);
  if (runConfig.calcOnOrderFills) {
    warnings.push("calc_on_order_fills uses synthetic OHLC ticks; same-bar recalculation remains approximate in the non-premium broker model.");
  }
  if (runConfig.marginSimulationEnabled === true) warnings.push(...(runConfig.marginWarnings ?? []));
  const hasCustomMargin = runConfig.marginSimulationEnabled === true && (
    (runConfig.marginLongPct ?? 100) !== 100 ||
    (runConfig.marginShortPct ?? 100) !== 100 ||
    (runConfig.leverageLong ?? 1) !== 1 ||
    (runConfig.leverageShort ?? 1) !== 1
  );
  const hasMarginCalls = (result.marginCallCount ?? result.marginCalls?.length ?? 0) > 0;
  if (hasCustomMargin || hasMarginCalls) {
    warnings.push("Margin simulation uses basic full-position liquidation approximation and may differ from TradingView partial margin-call behavior.");
  }
  return [...new Set(warnings.filter(Boolean))];
}

function marketOrderFillLabel(runConfig = {}) {
  if (runConfig.processOrdersOnClose === true || runConfig.marketOrderFill === "close") return "close";
  return runConfig.marketOrderFill ?? "next_open";
}

function normalizeAllowedEntryDirection(value) {
  if (value === null || value === undefined || value === "") return null;
  const normalized = String(value).toLowerCase();
  if (["long", "short", "all"].includes(normalized)) return normalized;
  throw new Error(`allowedEntryDirection invalid hai: ${value}.`);
}

function marketOrderFillMode(runConfig = {}) {
  return marketOrderFillLabel(runConfig) === "close" ? "bar_close" : "next_bar_open";
}

function isMetalSymbol(symbol) {
  return ["GOLD", "XAU", "XAUUSD", "XAU/USD", "GC=F", "SILVER", "XAG", "XAGUSD", "XAG/USD", "SI=F"].includes(symbol);
}

function boolValue(value) {
  return value === true || value === "true";
}

function numberValue(value, fallback) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function normalizeMarginInput(inputValue, pineValue, label, enabled = false) {
  const raw = inputValue ?? pineValue;
  if (raw === undefined || raw === null || raw === "") return { value: 100, warnings: [] };
  const parsed = Number(raw);
  if (Number.isFinite(parsed) && parsed >= 0) return { value: parsed, warnings: [] };
  return {
    value: 100,
    warnings: enabled ? [`${label} was invalid; falling back to 100% margin.`] : [],
  };
}

function sha256(value) {
  return createHash("sha256").update(String(value)).digest("hex");
}

function finiteText(value) {
  const number = Number(value);
  return Number.isFinite(number) ? String(number) : "";
}

function round6(value) {
  return Math.round(Number(value) * 1_000_000) / 1_000_000;
}

function round2(value) {
  return Math.round(Number(value) * 100) / 100;
}
