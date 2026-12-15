import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { intervalMs, normalizeBinanceInterval, parseCsv } from "./data.mjs";

const BINANCE_SPOT_KLINES_URL = "https://api.binance.com/api/v3/klines";
const BINANCE_USDM_KLINES_URL = "https://fapi.binance.com/fapi/v1/klines";
const REQUIRED_DATASET_TIMEFRAMES = new Set(["5m", "15m", "30m", "1h", "2h", "3h", "4h", "1d"]);
const BINANCE_NATIVE_INTERVALS = new Set(["5m", "15m", "30m", "1h", "2h", "4h", "1d"]);
const ROOT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const WORK_DIR = dirname(ROOT_DIR);
export const ALL_CHARTS_DATA_DIR = join(WORK_DIR, "all charts data");
const REQUIRED_CSV_COLUMNS = ["time", "open", "high", "low", "close", "volume"];

export function buildSymbolVerification(input = {}) {
  return {
    tradingViewSymbol: stringOrNull(input.tradingViewSymbol),
    tradingViewExchangeCode: stringOrNull(input.tradingViewExchangeCode ?? input.tradingViewExchange),
    tradingViewExchangeName: stringOrNull(input.tradingViewExchangeName),
    tradingViewName: stringOrNull(input.tradingViewName),
    assetType: stringOrNull(input.assetType),
    currency: stringOrNull(input.currency),
    tickSize: finiteOrNull(input.tickSize),
    session: stringOrNull(input.session),
    timezone: stringOrNull(input.timezone),
    screenshotProvided: boolValue(input.screenshotProvided) || Boolean(stringOrNull(input.screenshotNotes)),
    screenshotNotes: stringOrNull(input.screenshotNotes),
    userConfirmed: boolValue(input.userConfirmed),
  };
}

export function buildDownloadPlan(input = {}) {
  const source = normalizeDownloadSource(input.source ?? "binance_spot");
  const timeframe = normalizeDatasetTimeframe(input.tf ?? input.interval ?? "1h");
  const symbolVerification = input.symbolVerification ?? buildSymbolVerification(input);
  const requestedSymbol = String(input.symbol ?? input.resolvedDownloadSymbol ?? "").trim();
  const resolvedDownloadSymbol = resolveDownloadSymbol({ source, symbol: requestedSymbol, symbolVerification });
  const requestedFrom = requiredDate(input.from, "from");
  const requestedTo = requiredDate(input.to, "to");
  const selectedMarketType = marketTypeForSource(source, input.marketType);
  const expectedCandlesApprox = expectedCandles(requestedFrom, requestedTo, timeframe);
  const candidates = resolveDataCandidates({
    symbol: requestedSymbol,
    exchange: symbolVerification.tradingViewExchangeCode ?? input.exchange,
    source,
    marketType: selectedMarketType,
    timeframe,
    currency: symbolVerification.currency,
    session: symbolVerification.session,
    timezone: symbolVerification.timezone,
    from: requestedFrom,
    to: requestedTo,
  });
  const sourceMismatchWarning = sourceMismatchWarningFor({
    source,
    resolvedDownloadSymbol,
    symbolVerification,
  });
  const unsupportedWarning = unsupportedWarningFor(source);
  const aggregationWarning = timeframe === "3h" && (source === "binance_spot" || source === "binance_usdm_futures")
    ? "3h is not requested natively here; downloader aggregates complete 1h candles into 3h candles and records this in metadata."
    : null;
  const screenshotWarning = symbolVerification.screenshotProvided
    ? "Screenshot attached for verification only; please confirm symbol/exchange manually."
    : null;
  return {
    tradingViewSymbol: symbolVerification.tradingViewSymbol,
    tradingViewExchange: symbolVerification.tradingViewExchangeCode,
    selectedDataSource: source,
    selectedMarketType,
    resolvedDownloadSymbol,
    requestedTimeframe: timeframe,
    requestedFrom,
    requestedTo,
    expectedCandlesApprox,
    sourceMismatchWarning,
    unsupportedWarning,
    aggregationWarning,
    screenshotWarning,
    userConfirmed: boolValue(input.userConfirmed) || boolValue(input.confirmSourceMismatch) || boolValue(input.allowSourceMismatch),
    candidates,
    exactCandidates: candidates.filter((candidate) => candidate.matchType === "exact"),
    closestCandidates: candidates.filter((candidate) => candidate.matchType !== "exact"),
    symbolVerification,
  };
}

export function resolveChartDataRequest(input = {}) {
  const source = normalizeDownloadSource(input.sourceId ?? input.source ?? "binance_spot");
  const timeframe = normalizeDatasetTimeframe(input.tf ?? input.interval ?? input.timeframe ?? "1h");
  const symbolVerification = input.symbolVerification ?? buildSymbolVerification(input);
  const requestedSymbol = String(input.symbol ?? symbolVerification.tradingViewSymbol ?? "").trim();
  const normalizedSymbol = requestedSymbol ? normalizeLooseSymbol(requestedSymbol) : null;
  const exchangeCode = normalizeExchangeCode(input.exchange ?? input.tradingViewExchangeCode ?? input.tradingViewExchange ?? symbolVerification.tradingViewExchangeCode, source);
  const marketType = marketTypeForSource(source, input.marketType);
  const requestedFrom = stringOrNull(input.from);
  const requestedTo = stringOrNull(input.to);
  const requested = {
    symbol: requestedSymbol || null,
    normalizedSymbol,
    exchange: exchangeNameForCode(exchangeCode) ?? exchangeCode ?? null,
    exchangeCode,
    sourceId: sourceIdForSource(source),
    source,
    marketType,
    timeframe,
    from: requestedFrom,
    to: requestedTo,
    currency: stringOrNull(input.currency),
    session: stringOrNull(input.session),
    timezone: stringOrNull(input.timezone),
    screenshotEvidence: input.screenshotProvided === true || input.screenshotProvided === "true",
    screenshotNote: stringOrNull(input.screenshotNotes ?? input.screenshotNote),
  };
  const candidates = resolveDataCandidates({
    symbol: requestedSymbol,
    exchange: exchangeCode,
    source,
    marketType,
    timeframe,
    currency: requested.currency,
    session: requested.session,
    timezone: requested.timezone,
    from: requestedFrom,
    to: requestedTo,
  });
  const exactCandidates = candidates.filter((candidate) => candidate.matchType === "exact" || candidate.matchType === "unsupported_exact");
  const closestCandidates = candidates.filter((candidate) => candidate.matchType === "closest");
  const resolvedSymbol = resolveDownloadSymbolSafe({ source, symbol: requestedSymbol || normalizedSymbol || "UNKNOWN", symbolVerification });
  const savePath = chartDataFolder({ source, symbol: resolvedSymbol, timeframe });
  const csvPath = join(savePath, "candles.csv");
  const metadataPath = join(savePath, "metadata.json");
  const fingerprintPath = join(savePath, "candle_fingerprint.json");
  const localDataStatus = {
    status: existsSync(csvPath) && existsSync(metadataPath) && existsSync(fingerprintPath) ? "found" : "not_found",
    candlesCsvExists: existsSync(csvPath),
    metadataExists: existsSync(metadataPath),
    fingerprintExists: existsSync(fingerprintPath),
    csvPath,
    metadataPath,
    fingerprintPath,
  };
  const unsupportedWarning = unsupportedWarningFor(source);
  const missing = [];
  if (!requestedSymbol) missing.push("symbol");
  if (!requestedFrom) missing.push("from");
  if (!requestedTo) missing.push("to");
  if (!timeframe) missing.push("timeframe");
  const sourceMismatchWarning = sourceMismatchWarningFor({ source, resolvedDownloadSymbol: resolvedSymbol, symbolVerification });
  const mismatchWarnings = [sourceMismatchWarning].filter(Boolean);
  const requiredConfirmations = [
    ...missing.map((field) => `Missing ${field}; confirm the chart data request before downloading/backtesting.`),
    ...(sourceMismatchWarning ? ["Source mismatch confirmation required before download/backtest."] : []),
  ];
  const downloadable = !unsupportedWarning && missing.length === 0 && exactCandidates.some((candidate) => candidate.downloadable);
  const downloadableStatus = unsupportedWarning
    ? { status: "unsupported_source", downloadable: false, message: unsupportedWarning }
    : { status: downloadable ? "downloadable" : "not_downloadable", downloadable, message: downloadable ? "Exact source can be downloaded." : "No exact downloadable source found." };
  const recommendedNextAction = missing.length > 0
    ? "complete_required_fields"
    : localDataStatus.status === "found"
      ? "use_local_data"
      : downloadable
        ? "download_supported_data"
        : "generate_ai_request_or_manual_import";
  const saveDirectory = ALL_CHARTS_DATA_DIR;
  return {
    requested,
    exactCandidates,
    closestCandidates,
    localDataStatus,
    downloadableStatus,
    mismatchWarnings,
    requiredConfirmations,
    recommendedNextAction,
    saveDirectory,
    savePath,
    csvPath,
    metadataPath,
    fingerprintPath,
    chartDataRequest: generateChartDataRequest({ ...input, source, symbol: requestedSymbol, timeframe, from: requestedFrom, to: requestedTo }),
  };
}

export function generateChartDataRequest(input = {}) {
  const source = normalizeDownloadSource(input.sourceId ?? input.source ?? "binance_spot");
  return {
    task: "download_chart_data",
    symbol: stringOrNull(input.symbol),
    exchange: stringOrNull(input.exchange ?? input.tradingViewExchangeCode ?? input.tradingViewExchange),
    sourceId: sourceIdForSource(source),
    marketType: stringOrNull(input.marketType) ?? marketTypeForSource(source),
    timeframe: stringOrNull(input.timeframe ?? input.tf ?? input.interval),
    from: stringOrNull(input.from),
    to: stringOrNull(input.to),
    currency: stringOrNull(input.currency),
    session: stringOrNull(input.session),
    timezone: stringOrNull(input.timezone),
    screenshotEvidencePath: stringOrNull(input.screenshotEvidencePath),
    saveDirectory: ALL_CHARTS_DATA_DIR,
    requirements: [
      "download exact chart candles for this source",
      "do not substitute exchange without warning",
      "save candles.csv metadata.json candle_fingerprint.json",
      "report availability and missing ranges",
    ],
  };
}

export async function downloadChartData(input = {}) {
  const resolved = resolveChartDataRequest(input);
  if (resolved.downloadableStatus.status === "unsupported_source") {
    return {
      ok: false,
      reason: "unsupported_source",
      message: resolved.downloadableStatus.message,
      sourceId: resolved.requested.sourceId,
      symbol: resolved.requested.symbol,
      timeframe: resolved.requested.timeframe,
      savePath: resolved.savePath,
      candleCount: 0,
      actualFrom: null,
      actualTo: null,
      warnings: resolved.mismatchWarnings,
      errors: [resolved.downloadableStatus.message],
      resolved,
    };
  }
  const result = await downloadDataset({ ...input, out: input.out ?? ALL_CHARTS_DATA_DIR });
  return {
    ok: true,
    sourceId: result.metadata.sourceId ?? result.metadata.source,
    symbol: result.metadata.symbol ?? result.metadata.resolvedSymbol,
    timeframe: result.metadata.timeframe,
    savePath: result.datasetPath,
    candleCount: result.metadata.candleCount ?? result.metadata.candlesLoaded,
    actualFrom: result.metadata.actualFrom,
    actualTo: result.metadata.actualTo,
    warnings: [
      result.metadata.sourceMismatchWarning,
      result.metadata.aggregationWarning,
      result.metadata.sourceLimitWarning,
      result.metadata.rateLimitWarning,
    ].filter(Boolean),
    errors: [],
    ...result,
  };
}

export function parseScreenshotEvidence(evidence = {}) {
  const text = String(evidence.text ?? evidence.screenshotNotes ?? "").trim();
  if (!text) {
    return {
      status: "not_detected",
      confidence: 0,
      warning: "Screenshot evidence is context only; manual fields are the source of truth.",
      detected: {},
      fieldsAutoFilled: [],
      fieldsNeedingManualConfirmation: ["symbol", "exchange/source", "timeframe", "market type"],
    };
  }
  const upper = text.toUpperCase();
  const symbol = detectSymbolFromText(text);
  const exchange = detectExchangeFromText(text);
  const timeframe = detectTimeframeFromText(text);
  const currency = /\bUSD\b/iu.test(text) ? "USD" : null;
  const marketType = /PERP|PERPETUAL|FUTURES|SWAP/iu.test(text)
    ? "perpetual/futures"
    : /SPOT/iu.test(text)
      ? "spot"
      : null;
  const confidence = (symbol ? 0.35 : 0) + (exchange ? 0.35 : 0) + (marketType ? 0.15 : 0) + (timeframe ? 0.1 : 0) + (currency ? 0.05 : 0);
  const high = confidence >= 0.7 && symbol && exchange;
  const fieldsAutoFilled = high
    ? Object.entries({ symbol, exchange, timeframe, marketType, currency }).filter(([, value]) => value).map(([key]) => key)
    : [];
  return {
    status: high ? "detected" : "needs_confirmation",
    confidence: round(confidence),
    warning: high ? null : "Screenshot detected but source details need confirmation.",
    detected: {
      symbol,
      exchange,
      exchangeName: exchangeNameForCode(exchange, upper),
      source: sourceForExchange(exchange),
      marketType,
      timeframe,
      currency,
    },
    fieldsAutoFilled,
    fieldsNeedingManualConfirmation: confirmationFieldsNeedingManual(fieldsAutoFilled),
  };
}

export function resolveDataCandidates({
  symbol,
  exchange,
  source,
  marketType,
  timeframe,
  currency,
  session,
  timezone,
  from,
  to,
} = {}) {
  const normalizedSymbol = normalizeLooseSymbol(symbol);
  const normalizedExchange = normalizeExchangeCode(exchange, source);
  const normalizedSource = source ? normalizeDownloadSource(source) : sourceForExchange(normalizedExchange);
  const requestedTimeframe = timeframe ? normalizeDatasetTimeframe(timeframe) : null;
  const approxCandles = from && to && requestedTimeframe ? expectedCandles(from, to, requestedTimeframe) : null;
  const exact = candidateForSource({
    source: normalizedSource,
    symbol: normalizedSymbol,
    exchange: normalizedExchange,
    marketType,
    timeframe: requestedTimeframe,
    currency,
    session,
    timezone,
    from,
    to,
    approxCandles,
    matchType: "exact",
  });
  const candidates = exact ? [exact] : [];
  if (!exact && normalizedSource) {
    candidates.push(candidateForSource({
      source: normalizedSource,
      symbol: normalizedSymbol,
      exchange: normalizedExchange,
      marketType,
      timeframe: requestedTimeframe,
      currency,
      session,
      timezone,
      from,
      to,
      approxCandles,
      matchType: "unsupported_exact",
    }));
  }
  return candidates.filter(Boolean);
}

export async function downloadDataset(input = {}) {
  const started = new Date().toISOString();
  const plan = buildDownloadPlan(input);
  if (plan.sourceMismatchWarning && !boolValue(input.allowSourceMismatch) && !boolValue(input.confirmSourceMismatch)) {
    throw new Error(`${plan.sourceMismatchWarning} Pass --confirmSourceMismatch true or --allowSourceMismatch true to continue.`);
  }
  if (plan.unsupportedWarning) throw new Error(plan.unsupportedWarning);

  const source = plan.selectedDataSource;
  let rawBars = [];
  let sourceLimitWarning = null;
  let rateLimitWarning = null;
  let chunkCount = 0;
  if (source === "binance_spot" || source === "binance_usdm_futures") {
    const downloaded = await downloadBinanceDatasetBars({
      source,
      symbol: plan.resolvedDownloadSymbol,
      timeframe: plan.requestedTimeframe,
      from: plan.requestedFrom,
      to: plan.requestedTo,
    });
    rawBars = downloaded.bars;
    chunkCount = downloaded.chunkCount;
    sourceLimitWarning = downloaded.sourceLimitWarning;
    rateLimitWarning = downloaded.rateLimitWarning;
  } else if (source === "csv") {
    rawBars = await loadInputCsv(input);
    chunkCount = 1;
  } else if (source === "dataset") {
    rawBars = await loadDatasetCsv(input.datasetPath);
    chunkCount = 1;
  }

  const cleaned = cleanDatasetBars(rawBars);
  const gapInfo = detectGaps(cleaned.bars, plan.requestedTimeframe);
  const datasetPath = datasetFolderForPlan(plan, input.out ?? input.datasetRoot ?? ALL_CHARTS_DATA_DIR);
  assertInsideAllChartsDataDir(datasetPath);
  const csvPath = join(datasetPath, "candles.csv");
  const metadataPath = join(datasetPath, "metadata.json");
  const fingerprintPath = join(datasetPath, "candle_fingerprint.json");
  const jsonPath = join(datasetPath, "candles.json");
  const finished = new Date().toISOString();
  const metadata = {
    symbol: plan.resolvedDownloadSymbol,
    normalizedSymbol: plan.resolvedDownloadSymbol,
    sourceId: sourceIdForSource(source),
    source,
    exchange: plan.tradingViewExchange ?? exchangeCodeForSource(source),
    marketType: plan.selectedMarketType,
    requestedSymbol: input.symbol ?? null,
    resolvedSymbol: plan.resolvedDownloadSymbol,
    timeframe: plan.requestedTimeframe,
    requestedFrom: plan.requestedFrom,
    requestedTo: plan.requestedTo,
    actualFrom: cleaned.bars[0]?.timestamp ?? null,
    actualTo: cleaned.bars.at(-1)?.timestamp ?? null,
    candleCount: cleaned.bars.length,
    candlesLoaded: cleaned.bars.length,
    currency: plan.symbolVerification.currency ?? input.currency ?? null,
    session: plan.symbolVerification.session ?? input.session ?? null,
    timezone: plan.symbolVerification.timezone ?? input.timezone ?? null,
    downloaderName: downloaderNameForSource(source),
    downloadedAt: finished,
    savedAt: finished,
    timeFormat: "iso",
    fetchCommand: input.fetchCommand ?? null,
    warnings: [
      sourceLimitWarning,
      rateLimitWarning,
      plan.aggregationWarning,
      plan.sourceMismatchWarning,
    ].filter(Boolean),
    dataQualityWarnings: [
      sourceLimitWarning,
      rateLimitWarning,
      plan.aggregationWarning,
      plan.sourceMismatchWarning,
    ].filter(Boolean),
    sourceUrlOrApi: sourceUrlForSource(source),
    notes: input.notes ?? null,
    expectedCandlesApprox: plan.expectedCandlesApprox,
    chunkCount,
    duplicatesRemoved: cleaned.duplicatesRemoved,
    invalidCandlesRemoved: cleaned.invalidCandlesRemoved,
    gapsDetected: gapInfo.gapCount > 0,
    gapCount: gapInfo.gapCount,
    largestGap: gapInfo.largestGap,
    gapExamples: gapInfo.gapExamples,
    sourceLimitWarning,
    rateLimitWarning,
    aggregationWarning: plan.aggregationWarning,
    sourceMismatchWarning: plan.sourceMismatchWarning,
    unsupportedWarning: plan.unsupportedWarning,
    symbolVerification: plan.symbolVerification,
    downloadPlan: plan,
    datasetPath,
    csvPath,
    metadataPath,
    fingerprintPath,
    downloadStartedAt: started,
    downloadFinishedAt: finished,
  };

  if (cleaned.bars.length === 0) throw new Error(`No valid candles downloaded for ${source} ${plan.resolvedDownloadSymbol} ${plan.requestedTimeframe}.`);
  await mkdir(datasetPath, { recursive: true });
  await writeFile(csvPath, barsToCsv(cleaned.bars), "utf8");
  await writeFile(fingerprintPath, JSON.stringify(buildCandleFingerprint(cleaned.bars, {
    symbol: plan.resolvedDownloadSymbol,
    exchange: metadata.exchange,
    sourceId: metadata.sourceId,
    timeframe: plan.requestedTimeframe,
  }), null, 2), "utf8");
  if (String(input.format ?? "").toLowerCase() === "json" || boolValue(input.writeJson)) {
    await writeFile(jsonPath, JSON.stringify(cleaned.bars, null, 2), "utf8");
  }
  await writeFile(metadataPath, JSON.stringify(metadata, null, 2), "utf8");
  return { downloadPlan: plan, metadata, bars: cleaned.bars, datasetPath, csvPath, metadataPath, fingerprintPath };
}

export async function loadDatasetCsv(datasetPath) {
  if (!datasetPath) throw new Error("Dataset source needs --datasetPath <folder>.");
  const validation = await validateLocalCandlesCsv(resolve(datasetPath, "candles.csv"));
  return validation.bars;
}

export function cleanDatasetBars(rawBars = []) {
  const byTimestamp = new Map();
  let invalidCandlesRemoved = 0;
  let duplicatesRemoved = 0;
  for (const bar of rawBars) {
    const normalized = normalizeBar(bar);
    if (!normalized) {
      invalidCandlesRemoved += 1;
      continue;
    }
    if (byTimestamp.has(normalized.timestamp)) {
      duplicatesRemoved += 1;
      continue;
    }
    byTimestamp.set(normalized.timestamp, normalized);
  }
  return {
    bars: [...byTimestamp.values()].sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()),
    duplicatesRemoved,
    invalidCandlesRemoved,
  };
}

export function detectGaps(bars = [], timeframe = "1h", maxExamples = 5) {
  const step = intervalMs(timeframe);
  const examples = [];
  let gapCount = 0;
  let largestGapMs = 0;
  for (let index = 1; index < bars.length; index += 1) {
    const previous = new Date(bars[index - 1].timestamp).getTime();
    const current = new Date(bars[index].timestamp).getTime();
    const delta = current - previous;
    if (!Number.isFinite(delta) || delta <= step * 1.5) continue;
    gapCount += 1;
    largestGapMs = Math.max(largestGapMs, delta);
    if (examples.length < maxExamples) {
      examples.push({
        from: bars[index - 1].timestamp,
        to: bars[index].timestamp,
        missingApprox: Math.max(0, Math.round(delta / step) - 1),
      });
    }
  }
  return {
    gapCount,
    largestGap: largestGapMs > 0 ? formatDuration(largestGapMs) : null,
    largestGapMs: largestGapMs || null,
    gapExamples: examples,
  };
}

export function aggregateBars(bars = [], timeframe = "3h") {
  const step = intervalMs(timeframe);
  const buckets = new Map();
  for (const bar of cleanDatasetBars(bars).bars) {
    const ts = new Date(bar.timestamp).getTime();
    const bucket = Math.floor(ts / step) * step;
    const key = new Date(bucket).toISOString();
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(bar);
  }
  const aggregated = [];
  for (const [timestamp, rows] of buckets) {
    rows.sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
    if (rows.length === 0) continue;
    aggregated.push({
      timestamp,
      open: rows[0].open,
      high: Math.max(...rows.map((row) => row.high)),
      low: Math.min(...rows.map((row) => row.low)),
      close: rows.at(-1).close,
      volume: round(rows.reduce((sum, row) => sum + (Number(row.volume) || 0), 0)),
    });
  }
  return aggregated.sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
}

export function datasetFolderForPlan(plan, root = ALL_CHARTS_DATA_DIR) {
  const outputRoot = assertOutputRoot(root);
  return join(
    outputRoot,
    safePathPart(sourceIdForSource(plan.selectedDataSource)),
    safePathPart(plan.resolvedDownloadSymbol),
    safePathPart(plan.requestedTimeframe),
  );
}

export function chartDataFolder({ source, symbol, timeframe, root = ALL_CHARTS_DATA_DIR } = {}) {
  const normalizedSource = normalizeDownloadSource(source ?? "binance_spot");
  const outputRoot = assertOutputRoot(root);
  return join(
    outputRoot,
    safePathPart(sourceIdForSource(normalizedSource)),
    safePathPart(resolveDownloadSymbolSafe({ source: normalizedSource, symbol: symbol ?? "UNKNOWN", symbolVerification: {} })),
    safePathPart(timeframe ?? "1h"),
  );
}

export function buildCandleFingerprint(bars = [], { symbol = null, exchange = null, sourceId = null, timeframe = null } = {}) {
  const normalizedBars = cleanDatasetBars(bars).bars;
  const hashInput = normalizedBars.map((bar) => [bar.timestamp, bar.open, bar.high, bar.low, bar.close, bar.volume ?? 0].join(",")).join("\n");
  return {
    symbol,
    exchange,
    sourceId,
    timeframe,
    firstCandleTime: normalizedBars[0]?.timestamp ?? null,
    lastCandleTime: normalizedBars.at(-1)?.timestamp ?? null,
    candleCount: normalizedBars.length,
    hash: createHash("sha256").update(hashInput).digest("hex"),
    generatedAt: new Date().toISOString(),
  };
}

export function validateManualCsv(csvText, timeframe = "1h") {
  const validation = validateCandlesCsvText(csvText, timeframe);
  return {
    bars: validation.bars,
    invalidCandlesRemoved: 0,
    gaps: validation.gaps,
    warnings: validation.warnings,
  };
}

export async function validateLocalCandlesCsv(csvPath, timeframe = "1h") {
  if (!csvPath) throw new Error("Local candles.csv path is required.");
  try {
    const info = await stat(csvPath);
    if (!info.isFile()) throw new Error("not a file");
  } catch {
    throw new Error(`Local candles.csv does not exist: ${csvPath}`);
  }
  return validateCandlesCsvText(await readFile(csvPath, "utf8"), timeframe);
}

export function validateCandlesCsvText(csvText, timeframe = "1h") {
  const rows = String(csvText ?? "")
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter(Boolean)
    .map(parseCsvLineStrict);
  if (rows.length < 2) throw new Error("Local candles.csv is empty or has no candle rows.");
  const headers = rows[0].map((header) => header.trim().toLowerCase());
  const missing = REQUIRED_CSV_COLUMNS.filter((header) => !headers.includes(header));
  if (missing.length > 0) throw new Error(`Local candles.csv missing required columns: ${missing.join(", ")}.`);
  const index = Object.fromEntries(REQUIRED_CSV_COLUMNS.map((header) => [header, headers.indexOf(header)]));
  const seen = new Set();
  let previousMs = -Infinity;
  const bars = [];
  for (let i = 1; i < rows.length; i += 1) {
    const rowNumber = i + 1;
    const row = rows[i];
    const timestamp = normalizeTimestamp(row[index.time]);
    if (!timestamp) throw new Error(`Local candles.csv row ${rowNumber} has invalid time.`);
    const ms = new Date(timestamp).getTime();
    if (seen.has(timestamp)) throw new Error(`Local candles.csv contains duplicate timestamps: ${timestamp}`);
    if (ms <= previousMs) throw new Error(`Local candles.csv timestamps must be sorted ascending. Problem row: ${rowNumber}.`);
    seen.add(timestamp);
    previousMs = ms;
    const open = strictNumber(row[index.open], rowNumber, "open");
    const high = strictNumber(row[index.high], rowNumber, "high");
    const low = strictNumber(row[index.low], rowNumber, "low");
    const close = strictNumber(row[index.close], rowNumber, "close");
    const volume = strictNumber(row[index.volume], rowNumber, "volume");
    if (high < open) throw new Error(`Local candles.csv row ${rowNumber} invalid OHLC: high < open.`);
    if (high < close) throw new Error(`Local candles.csv row ${rowNumber} invalid OHLC: high < close.`);
    if (high < low) throw new Error(`Local candles.csv row ${rowNumber} invalid OHLC: high < low.`);
    if (low > open) throw new Error(`Local candles.csv row ${rowNumber} invalid OHLC: low > open.`);
    if (low > close) throw new Error(`Local candles.csv row ${rowNumber} invalid OHLC: low > close.`);
    if (low > high) throw new Error(`Local candles.csv row ${rowNumber} invalid OHLC: low > high.`);
    bars.push({ timestamp, open, high, low, close, volume });
  }
  if (bars.length === 0) throw new Error("Local candles.csv has no candle rows.");
  const gaps = detectGaps(bars, timeframe);
  const warnings = gaps.gapCount > 0 ? [`Local candles.csv has ${gaps.gapCount} gap(s).`] : [];
  return { ok: true, bars, gaps, warnings };
}

export async function importManualChartData(input = {}) {
  const resolved = resolveChartDataRequest({ ...input, source: input.source ?? "csv" });
  const validation = validateManualCsv(input.csvText ?? await readFile(resolve(input.csvPath ?? input.csv), "utf8"), resolved.requested.timeframe);
  const cleaned = cleanDatasetBars(validation.bars);
  const datasetPath = resolved.savePath;
  const csvPath = join(datasetPath, "candles.csv");
  const metadataPath = join(datasetPath, "metadata.json");
  const fingerprintPath = join(datasetPath, "candle_fingerprint.json");
  const now = new Date().toISOString();
  const fingerprint = buildCandleFingerprint(cleaned.bars, {
    symbol: resolved.requested.normalizedSymbol,
    exchange: resolved.requested.exchange,
    sourceId: resolved.requested.sourceId,
    timeframe: resolved.requested.timeframe,
  });
  const metadata = {
    symbol: resolved.requested.symbol,
    normalizedSymbol: resolved.requested.normalizedSymbol,
    exchange: resolved.requested.exchange,
    sourceId: resolved.requested.sourceId,
    marketType: resolved.requested.marketType,
    timeframe: resolved.requested.timeframe,
    requestedFrom: resolved.requested.from,
    requestedTo: resolved.requested.to,
    actualFrom: cleaned.bars[0]?.timestamp ?? null,
    actualTo: cleaned.bars.at(-1)?.timestamp ?? null,
    candleCount: cleaned.bars.length,
    currency: resolved.requested.currency,
    session: resolved.requested.session,
    timezone: resolved.requested.timezone,
    downloaderName: "manual_csv_import",
    downloadedAt: now,
    savedAt: now,
    timeFormat: "iso",
    fetchCommand: input.fetchCommand ?? null,
    warnings: validation.gaps.gapCount > 0 ? [`Manual CSV has ${validation.gaps.gapCount} gap(s).`] : [],
    dataQualityWarnings: validation.gaps.gapCount > 0 ? [`Manual CSV has ${validation.gaps.gapCount} gap(s).`] : [],
    sourceUrlOrApi: null,
    notes: input.notes ?? "Manual CSV import",
    gapCount: validation.gaps.gapCount,
    largestGap: validation.gaps.largestGap,
    gapExamples: validation.gaps.gapExamples,
    datasetPath,
    csvPath,
    metadataPath,
    fingerprintPath,
    symbolVerification: buildSymbolVerification(input),
  };
  await mkdir(datasetPath, { recursive: true });
  await writeFile(csvPath, barsToCsv(cleaned.bars), "utf8");
  await writeFile(metadataPath, JSON.stringify(metadata, null, 2), "utf8");
  await writeFile(fingerprintPath, JSON.stringify(fingerprint, null, 2), "utf8");
  return { ok: true, metadata, fingerprint, datasetPath, csvPath, metadataPath, fingerprintPath };
}

export function sourceMismatchWarningFor({ source, resolvedDownloadSymbol, symbolVerification } = {}) {
  const tvSymbol = String(symbolVerification?.tradingViewSymbol ?? "").trim().toUpperCase();
  const tvExchange = String(symbolVerification?.tradingViewExchangeCode ?? tvSymbol.split(":")[0] ?? "").trim().toUpperCase();
  if (!tvSymbol && !tvExchange) return null;
  const expected = expectedSourceForTradingViewExchange(tvExchange);
  if (!expected || expected.includes(source)) return null;
  return `Source mismatch: TradingView chart is ${tvExchange || "unknown exchange"} ${tvSymbol || "unknown symbol"}, but downloaded data is ${dataSourceLabel(source)} ${resolvedDownloadSymbol}. Prices, funding, sessions, tick size, and execution behavior may differ. This is not TradingView parity.`;
}

export function normalizeDownloadSource(source = "binance_spot") {
  const value = String(source ?? "").trim().toLowerCase().replace(/-/g, "_");
  const aliases = {
    binance: "binance_spot",
    binance_spot: "binance_spot",
    binance_usdm: "binance_usdm_futures",
    binance_usdm_futures: "binance_usdm_futures",
    bybit: "bybit",
    delta: "delta_india",
    deltain: "delta_india",
    delta_india: "delta_india",
    delta_exchange_india: "delta_india",
    csv: "csv",
    dataset: "dataset",
    tradingview: "tradingview",
    tv: "tradingview",
  };
  if (!aliases[value]) throw new Error(`Dataset source unsupported: ${source}.`);
  return aliases[value];
}

async function downloadBinanceDatasetBars({ source, symbol, timeframe, from, to }) {
  const requestedInterval = normalizeDatasetTimeframe(timeframe);
  if (requestedInterval === "3h") {
    const oneHour = await fetchBinanceKlines({
      endpoint: source === "binance_usdm_futures" ? BINANCE_USDM_KLINES_URL : BINANCE_SPOT_KLINES_URL,
      symbol,
      interval: "1h",
      from,
      to,
    });
    return {
      bars: aggregateBars(oneHour.bars, "3h"),
      chunkCount: oneHour.chunkCount,
      sourceLimitWarning: oneHour.sourceLimitWarning,
      rateLimitWarning: oneHour.rateLimitWarning,
    };
  }
  if (!BINANCE_NATIVE_INTERVALS.has(requestedInterval)) {
    throw new Error(`Binance dataset downloader supports 5m/15m/30m/1h/2h/3h/4h/1d. Unsupported timeframe: ${timeframe}`);
  }
  return fetchBinanceKlines({
    endpoint: source === "binance_usdm_futures" ? BINANCE_USDM_KLINES_URL : BINANCE_SPOT_KLINES_URL,
    symbol,
    interval: requestedInterval,
    from,
    to,
  });
}

async function fetchBinanceKlines({ endpoint, symbol, interval, from, to }) {
  const bars = [];
  const step = intervalMs(interval);
  let cursor = new Date(from).getTime();
  const endMs = dateEndMs(to, interval);
  let chunkCount = 0;
  let rateLimitWarning = null;
  while (cursor < endMs) {
    const url = new URL(endpoint);
    url.searchParams.set("symbol", String(symbol).trim().toUpperCase());
    url.searchParams.set("interval", interval);
    url.searchParams.set("startTime", String(cursor));
    url.searchParams.set("endTime", String(endMs));
    url.searchParams.set("limit", "1000");
    const response = await fetchWithRetry(url);
    if (response.status === 429 || response.status === 418) rateLimitWarning = `Binance returned ${response.status}; downloader retried with backoff.`;
    if (!response.ok) {
      const detail = await response.text();
      throw new Error(`Binance dataset request failed: ${response.status} ${response.statusText}. ${detail.slice(0, 220)}`);
    }
    const rows = await response.json();
    if (!Array.isArray(rows) || rows.length === 0) break;
    chunkCount += 1;
    for (const row of rows) {
      bars.push({
        timestamp: new Date(Number(row[0])).toISOString(),
        open: Number(row[1]),
        high: Number(row[2]),
        low: Number(row[3]),
        close: Number(row[4]),
        volume: Number(row[5]),
      });
    }
    const lastOpen = Number(rows.at(-1)?.[0]);
    const next = lastOpen + step;
    if (!Number.isFinite(next) || next <= cursor) break;
    cursor = next;
    await sleep(35);
  }
  return { bars, chunkCount, sourceLimitWarning: null, rateLimitWarning };
}

async function fetchWithRetry(url, retries = 2) {
  let lastResponse = null;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    lastResponse = await fetch(url, { headers: { Accept: "application/json" } });
    if (lastResponse.ok || ![418, 429, 500, 502, 503, 504].includes(lastResponse.status)) return lastResponse;
    await sleep(300 * (attempt + 1));
  }
  return lastResponse;
}

async function loadInputCsv(input) {
  if (input.csvText) return parseCsv(input.csvText);
  if (input.csvPath || input.csv) return parseCsv(await readFile(resolve(input.csvPath ?? input.csv), "utf8"));
  throw new Error("CSV dataset download needs csvText or --csv <path>.");
}

function unsupportedWarningFor(source) {
  if (source === "bybit") return "Bybit historical candle adapter is not implemented yet; use CSV import or implement adapter next.";
  if (source === "delta_india") return "Delta Exchange India downloader is not implemented. No data was downloaded.";
  if (source === "tradingview") return "TradingView dataset downloads should use existing chart data or cache; exchange dataset downloader does not save TradingView datasets in this task.";
  return null;
}

function candidateForSource({
  source,
  symbol,
  exchange,
  marketType,
  timeframe,
  currency,
  session,
  timezone,
  from,
  to,
  approxCandles,
  matchType,
  warning = null,
} = {}) {
  if (!source) return null;
  const supported = source === "binance_spot" || source === "binance_usdm_futures" || source === "csv" || source === "dataset";
  const unsupported = unsupportedWarningFor(source);
  const downloadable = supported && !unsupported && matchType === "exact";
  return {
    symbol,
    normalizedSymbol: resolveDownloadSymbol({ source, symbol: symbol || "UNKNOWN", symbolVerification: {} }),
    exchange: exchangeNameForCode(exchange) ?? exchangeCodeForSource(source) ?? exchange ?? null,
    exchangeCode: exchange ?? exchangeCodeForSource(source) ?? null,
    sourceId: sourceIdForSource(source),
    source,
    marketType: marketTypeForSource(source, marketType),
    timeframe,
    currency: currency ?? null,
    session: session ?? null,
    timezone: timezone ?? null,
    availableFrom: source === "binance_spot" || source === "binance_usdm_futures" ? from ?? null : null,
    availableTo: source === "binance_spot" || source === "binance_usdm_futures" ? to ?? null : null,
    approxCandles,
    downloadable,
    warning: warning ?? unsupported ?? (downloadable ? null : "No exact downloadable source found for the selected source/exchange."),
    confidence: matchType === "exact" && downloadable ? 0.95 : matchType === "unsupported_exact" ? 0.75 : 0.35,
    matchType,
  };
}

function normalizeLooseSymbol(symbol) {
  const raw = String(symbol ?? "").trim().toUpperCase();
  return raw.includes(":") ? raw.split(":").at(-1) : raw;
}

function normalizeExchangeCode(exchange, source) {
  const raw = String(exchange ?? "").trim().toUpperCase();
  if (raw) {
    if (raw.includes("DELTA")) return "DELTAIN";
    if (raw.includes("BINANCE")) return "BINANCE";
    if (raw.includes("BYBIT")) return "BYBIT";
    return raw;
  }
  const normalizedSource = source ? normalizeDownloadSource(source) : null;
  if (normalizedSource === "delta_india") return "DELTAIN";
  if (normalizedSource === "binance_spot" || normalizedSource === "binance_usdm_futures") return "BINANCE";
  if (normalizedSource === "bybit") return "BYBIT";
  return null;
}

function detectSymbolFromText(text) {
  const raw = String(text ?? "");
  const prefixed = /\b([A-Z]{2,12}:[A-Z0-9._-]{3,30})\b/iu.exec(raw);
  if (prefixed) return prefixed[1].toUpperCase().split(":").at(-1);
  const symbolLine = /\b(?:symbol|ticker)\s*[:=-]\s*([A-Z0-9._-]{3,30})\b/iu.exec(raw);
  if (symbolLine) return symbolLine[1].toUpperCase().split(":").at(-1);
  const perpetual = /\b([A-Z]{2,12}USD[TP]?\.?P?)\b/iu.exec(raw);
  return perpetual ? perpetual[1].toUpperCase() : null;
}

function detectExchangeFromText(text) {
  const upper = String(text ?? "").toUpperCase();
  if (upper.includes("DELTAIN") || upper.includes("DELTA EXCHANGE")) return "DELTAIN";
  if (upper.includes("BINANCE")) return "BINANCE";
  if (upper.includes("BYBIT")) return "BYBIT";
  const exchangeLine = /\b(?:listed exchange|exchange)\s*[:=-]\s*([A-Z][A-Z0-9 _.-]{2,40})/iu.exec(text);
  return exchangeLine ? normalizeExchangeCode(exchangeLine[1]) : null;
}

function detectTimeframeFromText(text) {
  const match = /\b(5m|15m|30m|1h|2h|3h|4h|1d)\b/iu.exec(String(text ?? ""));
  return match ? normalizeDatasetTimeframe(match[1]) : null;
}

function sourceForExchange(exchange) {
  const code = normalizeExchangeCode(exchange);
  if (code === "DELTAIN") return "delta_india";
  if (code === "BINANCE") return "binance_spot";
  if (code === "BYBIT") return "bybit";
  return null;
}

function exchangeNameForCode(exchange, haystack = "") {
  const code = normalizeExchangeCode(exchange);
  if (code === "DELTAIN") return "Delta Exchange India";
  if (code === "BINANCE") return "Binance";
  if (code === "BYBIT") return "Bybit";
  if (String(haystack).includes("DELTA EXCHANGE INDIA")) return "Delta Exchange India";
  return null;
}

function confirmationFieldsNeedingManual(fieldsAutoFilled = []) {
  const checks = [
    ["symbol", "symbol"],
    ["exchange/source", "exchange"],
    ["timeframe", "timeframe"],
    ["market type", "marketType"],
  ];
  return checks.filter(([, key]) => !fieldsAutoFilled.includes(key)).map(([label]) => label);
}

function resolveDownloadSymbol({ source, symbol, symbolVerification }) {
  const raw = String(symbol ?? symbolVerification?.tradingViewSymbol ?? "").trim();
  if (!raw) throw new Error("Download symbol required.");
  if (source === "binance_spot" || source === "binance_usdm_futures") {
    return raw.toUpperCase().replace(/^BINANCE:/u, "").replace(/[^A-Z0-9]/gu, "");
  }
  return raw.toUpperCase().replace(/^[A-Z]+:/u, "");
}

function resolveDownloadSymbolSafe({ source, symbol, symbolVerification }) {
  try {
    return resolveDownloadSymbol({ source, symbol, symbolVerification });
  } catch {
    return safePathPart(symbol ?? "UNKNOWN").toUpperCase();
  }
}

function normalizeDatasetTimeframe(value) {
  const normalized = normalizeBinanceInterval(value);
  if (!REQUIRED_DATASET_TIMEFRAMES.has(normalized)) {
    throw new Error(`Dataset timeframe unsupported: ${value}. Supported: 5m, 15m, 30m, 1h, 2h, 3h, 4h, 1d.`);
  }
  return normalized;
}

function expectedCandles(from, to, timeframe) {
  const start = new Date(from).getTime();
  const end = dateEndMs(to, timeframe);
  const step = intervalMs(timeframe);
  if (![start, end, step].every(Number.isFinite) || end <= start || step <= 0) return null;
  return Math.ceil((end - start) / step);
}

function dateEndMs(to, timeframe) {
  const raw = String(to ?? "");
  const parsed = new Date(raw).getTime();
  if (!Number.isFinite(parsed)) throw new Error(`to date invalid: ${to}`);
  return /^\d{4}-\d{2}-\d{2}$/u.test(raw) ? parsed + intervalMs("1d") : parsed;
}

function requiredDate(value, label) {
  if (!value) throw new Error(`Dataset ${label} date required.`);
  const ms = new Date(value).getTime();
  if (!Number.isFinite(ms)) throw new Error(`Dataset ${label} date invalid: ${value}`);
  return String(value).slice(0, 10);
}

function normalizeBar(bar) {
  const timestamp = normalizeTimestamp(bar?.timestamp ?? bar?.time);
  const open = Number(bar?.open);
  const high = Number(bar?.high);
  const low = Number(bar?.low);
  const close = Number(bar?.close);
  const volume = Number(bar?.volume ?? 0);
  if (!timestamp || ![open, high, low, close].every(Number.isFinite)) return null;
  if (open <= 0 || high <= 0 || low <= 0 || close <= 0 || high < low) return null;
  return { timestamp, open, high, low, close, volume: Number.isFinite(volume) ? volume : 0 };
}

function normalizeTimestamp(value) {
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.toISOString() : null;
  const raw = String(value ?? "").trim();
  if (!raw) return null;
  const numeric = Number(raw);
  const ms = Number.isFinite(numeric) && raw.length >= 10 ? (numeric < 10_000_000_000 ? numeric * 1000 : numeric) : new Date(raw).getTime();
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

function expectedSourceForTradingViewExchange(exchange) {
  const upper = String(exchange ?? "").toUpperCase();
  if (!upper) return null;
  if (upper === "BINANCE") return ["binance_spot", "binance_usdm_futures"];
  if (upper === "DELTAIN") return ["delta_india"];
  if (upper === "BYBIT") return ["bybit"];
  return null;
}

function marketTypeForSource(source, requested) {
  if (requested && String(requested).toLowerCase() !== "auto") return String(requested);
  if (source === "binance_spot") return "spot";
  if (source === "binance_usdm_futures") return "futures/perpetual";
  if (source === "delta_india") return "futures/perpetual";
  if (source === "bybit") return "spot/contract";
  if (source === "csv") return "csv";
  if (source === "dataset") return "dataset";
  return "unknown";
}

function exchangeCodeForSource(source) {
  const map = {
    binance_spot: "BINANCE",
    binance_usdm_futures: "BINANCE",
    delta_india: "DELTAIN",
    bybit: "BYBIT",
  };
  return map[source] ?? null;
}

function dataSourceLabel(source) {
  const labels = {
    binance_spot: "Binance Spot",
    binance_usdm_futures: "Binance USD-M Futures",
    bybit: "Bybit",
    delta_india: "Delta India",
    csv: "CSV",
    dataset: "Dataset",
    tradingview: "TradingView",
  };
  return labels[source] ?? source;
}

function downloaderNameForSource(source) {
  const map = {
    binance_spot: "binance_spot_rest_klines",
    binance_usdm_futures: "binance_usdm_futures_rest_klines",
    csv: "manual_csv_import",
    dataset: "existing_dataset_loader",
  };
  return map[source] ?? `${source}_unsupported`;
}

function sourceUrlForSource(source) {
  const map = {
    binance_spot: BINANCE_SPOT_KLINES_URL,
    binance_usdm_futures: BINANCE_USDM_KLINES_URL,
  };
  return map[source] ?? null;
}

function sourceIdForSource(source) {
  return source === "delta_india" ? "delta_exchange_india" : source;
}

function barsToCsv(bars) {
  return [
    "time,open,high,low,close,volume",
    ...bars.map((bar) => [bar.timestamp, bar.open, bar.high, bar.low, bar.close, bar.volume ?? 0].join(",")),
  ].join("\n");
}

function parseCsvLineStrict(line) {
  const values = [];
  let current = "";
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (char === "\"") {
      if (quoted && line[i + 1] === "\"") {
        current += "\"";
        i += 1;
      } else {
        quoted = !quoted;
      }
      continue;
    }
    if (char === "," && !quoted) {
      values.push(current.trim());
      current = "";
      continue;
    }
    current += char;
  }
  values.push(current.trim());
  return values;
}

function strictNumber(value, rowNumber, column) {
  const parsed = Number(String(value ?? "").replace(/,/gu, ""));
  if (!Number.isFinite(parsed)) throw new Error(`Local candles.csv row ${rowNumber} has non-numeric ${column}.`);
  return parsed;
}

function assertOutputRoot(root) {
  const outputRoot = resolve(root ?? ALL_CHARTS_DATA_DIR);
  assertInsideAllChartsDataDir(outputRoot);
  return outputRoot;
}

function assertInsideAllChartsDataDir(targetPath) {
  const base = resolve(ALL_CHARTS_DATA_DIR);
  const target = resolve(targetPath);
  const rel = relative(base, target);
  if (rel === "" || (!rel.startsWith("..") && !isAbsolute(rel))) return target;
  throw new Error(`Output path must stay inside ${ALL_CHARTS_DATA_DIR}`);
}

function safePathPart(value) {
  return String(value ?? "unknown").trim().replace(/[^a-z0-9._=-]+/giu, "_").replace(/^_+|_+$/gu, "") || "unknown";
}

function formatDuration(ms) {
  const days = ms / 86_400_000;
  if (days >= 1) return `${round(days)}d`;
  const hours = ms / 3_600_000;
  if (hours >= 1) return `${round(hours)}h`;
  return `${round(ms / 60_000)}m`;
}

function finiteOrNull(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function stringOrNull(value) {
  const text = String(value ?? "").trim();
  return text ? text : null;
}

function boolValue(value) {
  return value === true || value === "true";
}

function round(value) {
  return Math.round(Number(value) * 1e8) / 1e8;
}

function sleep(ms) {
  return new Promise((resolveSleep) => setTimeout(resolveSleep, ms));
}
