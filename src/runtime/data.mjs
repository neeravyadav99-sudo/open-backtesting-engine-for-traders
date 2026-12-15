import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

const BINANCE_BASE_URL = "https://api.binance.com/api/v3/klines";
const CMC_BASE_URL = "https://pro-api.coinmarketcap.com/v2/cryptocurrency/ohlcv/historical";
const CRYPTOCOMPARE_BASE_URL = "https://min-api.cryptocompare.com/data/v2";
const YAHOO_CHART_BASE_URL = "https://query1.finance.yahoo.com/v8/finance/chart";
const STOOQ_DAILY_CSV_URL = "https://stooq.pl/q/d/l/";
const TRADINGVIEW_WS_URL = "wss://data.tradingview.com/socket.io/websocket";
const TRADINGVIEW_MAX_SERIES_BARS = 20_000;
const TRADINGVIEW_BACKFILL_PAGE_BARS = 20_000;
const TRADINGVIEW_BACKFILL_MAX_PAGES = 60;

export async function loadBars(options = {}) {
  const source = options.source ?? "sample";
  if (source === "csv") {
    if (!options.csvPath) throw new Error("CSV source needs --csv <path>.");
    return parseStrictCandlesCsvForBacktest(await readFile(options.csvPath, "utf8"));
  }
  if (source === "dataset") {
    if (!options.datasetPath) throw new Error("Dataset source needs --datasetPath <folder>.");
    return parseStrictCandlesCsvForBacktest(await readFile(join(options.datasetPath, "candles.csv"), "utf8"));
  }
  if (source === "binance" || source === "binance_spot") {
    return fetchBinanceBars(options);
  }
  if (source === "coinmarketcap" || source === "cmc") {
    return fetchCoinMarketCapBars(options);
  }
  if (source === "cryptocompare" || source === "cc") {
    return fetchCryptoCompareBars(options);
  }
  if (source === "yahoo" || source === "yf" || source === "yahoo-finance") {
    return fetchYahooFinanceBars(options);
  }
  if (source === "stooq" || source === "stooq-spot" || source === "metalspot") {
    return fetchStooqBars(options);
  }
  if (source === "tradingview" || source === "tv") {
    return fetchTradingViewBars(options);
  }
  return sampleBars(Number(options.limit ?? 600), options.symbol ?? "SAMPLE", {
    from: options.from,
    interval: options.interval,
  });
}

export async function fetchTradingViewBars({
  symbol = "TVC:SILVER",
  interval = "1d",
  from,
  to,
  limit = 5000,
  warmupBars = 0,
  cacheDir = "data/tradingview",
  refreshTradingViewData = false,
  includeRealtimeCandle = false,
  purpose = "default",
  certificationProfile = "none",
} = {}) {
  const intervalPlan = tradingViewIntervalPlan(interval);
  const tvInterval = intervalPlan.tvInterval;
  const actualInterval = intervalPlan.actualInterval;
  const nowMs = Date.now();
  const toResolution = resolveTradingViewEndTime({
    to,
    interval: actualInterval,
    refreshTradingViewData,
    includeRealtimeCandle,
    nowMs,
  });
  const requestedStartMs = from ? new Date(from).getTime() : 0;
  const warmupMs = Math.max(0, Number(warmupBars) || 0) * intervalMs(actualInterval);
  const startMs = requestedStartMs > 0 ? Math.max(0, requestedStartMs - warmupMs) : 0;
  const endMs = toResolution.effectiveEndMs;
  const requestedLimit = Math.max(1, Math.trunc(Number(limit) || 5000));
  const requiredLimit = tradingViewRequiredLimit({
    from: startMs > 0 ? new Date(startMs).toISOString().slice(0, 10) : from,
    to: toResolution.effectiveToTimestamp ?? to,
    interval: actualInterval,
    requestedLimit: requestedLimit + Math.max(0, Number(warmupBars) || 0),
  });
  const backfillMaxPages = tradingViewBackfillMaxPagesForLimit(requiredLimit);
  const effectiveLimit = Math.min(requiredLimit, backfillMaxPages * TRADINGVIEW_BACKFILL_PAGE_BARS);
  const limitWarning = requiredLimit > effectiveLimit
    ? `TradingView lower-timeframe request needs approximately ${requiredLimit} candles, but this loader is capped at ${effectiveLimit} candles (${backfillMaxPages} pages of ${TRADINGVIEW_BACKFILL_PAGE_BARS}).`
    : null;
  const candidates = tradingViewSymbolCandidates(symbol);
  const freshnessBase = {
    source: "tradingview",
    requestedInterval: interval,
    actualInterval,
    intervalFallbackWarning: intervalPlan.warning,
    requestedFromRaw: from ?? null,
    requestedFromTimestamp: Number.isFinite(startMs) && startMs > 0 ? new Date(startMs).toISOString() : null,
    startMs: Number.isFinite(startMs) ? startMs : null,
    endMs: Number.isFinite(endMs) ? endMs : null,
    requestedLimit,
    requiredLimit,
    effectiveLimit,
    maxBarsCap: backfillMaxPages * TRADINGVIEW_BACKFILL_PAGE_BARS,
    capWarning: limitWarning,
    loaderPath: purpose === "bar_magnifier" ? "tradingview_websocket_create_series_request_more_data_bar_magnifier" : "tradingview_websocket_create_series_request_more_data",
    refreshTradingViewData: boolValue(refreshTradingViewData),
    includeRealtimeCandle: boolValue(includeRealtimeCandle),
    dataFreshnessMode: dataFreshnessMode({ refreshTradingViewData, includeRealtimeCandle, to, toResolvedToNow: toResolution.toResolvedToNow, certificationProfile }),
    requestedToRaw: to ?? null,
    requestedToTimestamp: toResolution.requestedToTimestamp,
    effectiveToTimestamp: toResolution.effectiveToTimestamp,
    toWasDateOnly: toResolution.toWasDateOnly,
    toResolvedToNow: toResolution.toResolvedToNow,
    toResolutionReason: toResolution.toResolutionReason,
  };

  const errors = [];
  for (const tvSymbol of candidates) {
    const purposePart = purpose && purpose !== "default" ? `_${safeFilePart(purpose)}` : "";
    const cachePath = join(cacheDir, `${safeFilePart(tvSymbol)}_${tvInterval}_${startMs}_${Number.isFinite(endMs) ? endMs : "latest"}_${effectiveLimit}${purposePart}.json`);

    if (!boolValue(refreshTradingViewData)) {
      try {
        const cachedPayload = parseTradingViewCachePayload(JSON.parse(await readFile(cachePath, "utf8")));
        const cached = finalizeTradingViewBars(cachedPayload.bars, {
          ...freshnessBase,
          tvSymbol,
          cachePath,
          cacheUsed: true,
          cacheRefreshed: false,
          tradingViewBackfill: cachedPayload.tradingViewBackfill ?? inferTradingViewBackfillMetadata(cachedPayload.bars, startMs),
          nowMs,
        });
        if (cached.length > 0) return cached;
      } catch {
        // Cache miss is expected.
      }
    }

    try {
      const series = await fetchTradingViewSeriesRange(tvSymbol, tvInterval, {
        limit: effectiveLimit,
        requestedStartMs: startMs,
        maxPages: backfillMaxPages,
      });
      const rawBars = series.bars;
      const bars = rawBars.filter((bar) => {
        const time = new Date(bar.timestamp).getTime();
        return time >= startMs && time < endMs;
      });
      await mkdir(dirname(cachePath), { recursive: true });
      await writeFile(cachePath, JSON.stringify({
        bars,
        tradingViewBackfill: series.tradingViewBackfill,
      }, null, 2), "utf8");
      const finalized = finalizeTradingViewBars(bars, {
        ...freshnessBase,
        tvSymbol,
        cachePath,
        cacheUsed: false,
        cacheRefreshed: true,
        tradingViewBackfill: series.tradingViewBackfill,
        nowMs,
      });
      if (finalized.length > 0) return finalized;
      errors.push(`${tvSymbol}: empty`);
    } catch (error) {
      errors.push(`${tvSymbol}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  throw new Error(`TradingView se candles nahi mili. Symbol ${symbol}, candidates ${candidates.join(", ")}. ${errors.join(" | ")}`);
}

export async function fetchTradingViewBarsForRange(options = {}) {
  return fetchTradingViewBars({
    ...options,
    purpose: options.purpose ?? "bar_magnifier",
    from: options.from,
    to: options.to,
  });
}

function finalizeTradingViewBars(rawBars, {
  tvSymbol,
  cachePath,
  cacheUsed,
  cacheRefreshed,
  requestedInterval,
  actualInterval,
  intervalFallbackWarning,
  requestedFromRaw,
  requestedFromTimestamp,
  startMs,
  endMs,
  requestedLimit,
  requiredLimit,
  effectiveLimit,
  maxBarsCap,
  capWarning,
  loaderPath,
  refreshTradingViewData,
  includeRealtimeCandle,
  dataFreshnessMode,
  requestedToRaw,
  requestedToTimestamp,
  effectiveToTimestamp,
  toWasDateOnly,
  toResolvedToNow,
  toResolutionReason,
  tradingViewBackfill = null,
  nowMs = Date.now(),
}) {
  const prepared = sanitizePositiveBars(rawBars)
    .map((bar) => ({ ...bar, sourceSymbol: tvSymbol, dataCachePath: cachePath }))
    .sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
  const realtimeIndexes = new Set();
  const step = intervalMs(actualInterval);
  for (let index = 0; index < prepared.length; index += 1) {
    const start = new Date(prepared[index].timestamp).getTime();
    if (Number.isFinite(start) && start + step > nowMs) realtimeIndexes.add(index);
  }
  const filtered = includeRealtimeCandle
    ? prepared
    : prepared.filter((_, index) => !realtimeIndexes.has(index));
  const includedRealtimeIndexes = includeRealtimeCandle ? realtimeIndexes : new Set();
  for (let index = 0; index < filtered.length; index += 1) {
    const originalIndex = prepared.findIndex((bar) => bar.timestamp === filtered[index].timestamp);
    if (includedRealtimeIndexes.has(originalIndex)) filtered[index].isRealtimeCandle = true;
  }
  const metadata = computeDataFreshnessMetadata({
    source: "tradingview",
    requestedInterval,
    actualInterval,
    intervalFallbackWarning,
    requestedFromRaw,
    requestedFromTimestamp,
    startMs,
    endMs,
    requestedLimit,
    requiredLimit,
    effectiveLimit,
    maxBarsCap,
    capWarning,
    loaderPath,
    refreshTradingViewData,
    includeRealtimeCandle,
    dataFreshnessMode,
    requestedToRaw,
    requestedToTimestamp,
    effectiveToTimestamp,
    toWasDateOnly,
    toResolvedToNow,
    toResolutionReason,
    actualLastCandleTimestamp: filtered.at(-1)?.timestamp ?? null,
    includesRealtimeCandle: filtered.some((bar) => bar.isRealtimeCandle === true),
    cacheUsed,
    cacheRefreshed,
    cacheFilePath: cachePath,
    ...normalizeTradingViewBackfillMetadata(tradingViewBackfill, filtered),
    nowMs,
  });
  attachArrayMetadata(filtered, metadata);
  return filtered;
}

function attachArrayMetadata(bars, metadata) {
  Object.defineProperty(bars, "dataFreshness", {
    value: metadata,
    enumerable: false,
    configurable: true,
  });
  return bars;
}

export function computeDataFreshnessMetadata({
  source = "tradingview",
  requestedInterval = "1d",
  actualInterval = requestedInterval,
  intervalFallbackWarning = null,
  requestedFromRaw = null,
  requestedFromTimestamp = null,
  startMs = null,
  endMs = null,
  requestedLimit = null,
  requiredLimit = null,
  effectiveLimit = null,
  maxBarsCap = null,
  capWarning = null,
  loaderPath = null,
  refreshTradingViewData = false,
  includeRealtimeCandle = false,
  dataFreshnessMode = "confirmed_only",
  requestedToRaw = null,
  requestedToTimestamp = null,
  effectiveToTimestamp = null,
  toWasDateOnly = false,
  toResolvedToNow = false,
  toResolutionReason = null,
  actualLastCandleTimestamp = null,
  includesRealtimeCandle = false,
  cacheUsed = false,
  cacheRefreshed = false,
  cacheFilePath = null,
  tradingViewBackfillMode = "latest_n_only",
  tradingViewBackfillPages = 1,
  tradingViewBackfillReachedRequestedStart = null,
  tradingViewBackfillStoppedReason = null,
  tradingViewEarliestLowerTfReturned = null,
  tradingViewLatestLowerTfReturned = null,
  nowMs = Date.now(),
} = {}) {
  const lastMs = actualLastCandleTimestamp ? new Date(actualLastCandleTimestamp).getTime() : NaN;
  const ageSeconds = Number.isFinite(lastMs) ? Math.max(0, Math.round((nowMs - lastMs) / 1000)) : null;
  const staleWarning = dataStaleWarning({
    source,
    actualInterval,
    actualLastCandleTimestamp,
    actualLastCandleAgeSeconds: ageSeconds,
    cacheUsed,
    refreshTradingViewData,
    includeRealtimeCandle,
  });
  const realtimeWarning = realtimeCandleWarning({
    actualInterval,
    includeRealtimeCandle,
    includesRealtimeCandle,
  });
  return {
    refreshTradingViewData: boolValue(refreshTradingViewData),
    includeRealtimeCandle: boolValue(includeRealtimeCandle),
    dataFreshnessMode,
    requestedToRaw,
    requestedToTimestamp,
    effectiveToTimestamp,
    toWasDateOnly: toWasDateOnly === true,
    toResolvedToNow: toResolvedToNow === true,
    toResolutionReason,
    actualLastCandleTimestamp,
    actualLastCandleAgeSeconds: ageSeconds,
    includesRealtimeCandle: includesRealtimeCandle === true,
    dataStaleWarning: staleWarning,
    realtimeCandleWarning: realtimeWarning,
    cacheUsed: cacheUsed === true,
    cacheRefreshed: cacheRefreshed === true,
    cacheFilePath,
    requestedInterval,
    actualInterval,
    intervalFallbackWarning,
    requestedFromRaw,
    requestedFromTimestamp,
    startMs,
    endMs,
    requestedLimit,
    requiredLimit,
    effectiveLimit,
    maxBarsCap,
    capWarning,
    loaderPath,
    tradingViewBackfillMode,
    tradingViewBackfillPages,
    tradingViewBackfillReachedRequestedStart,
    tradingViewBackfillStoppedReason,
    tradingViewEarliestLowerTfReturned,
    tradingViewLatestLowerTfReturned,
  };
}

function dataStaleWarning({ source, actualInterval, actualLastCandleTimestamp, actualLastCandleAgeSeconds, cacheUsed, refreshTradingViewData, includeRealtimeCandle }) {
  if (source !== "tradingview" || !actualLastCandleTimestamp || !Number.isFinite(actualLastCandleAgeSeconds)) return null;
  const threshold = freshnessThresholdSeconds(actualInterval, includeRealtimeCandle);
  if (actualLastCandleAgeSeconds <= threshold) return null;
  const cacheText = cacheUsed ? " Cached TradingView data was used." : refreshTradingViewData ? " TradingView refresh was attempted." : "";
  return `TradingView data may be stale: last candle ${actualLastCandleTimestamp} is ${actualLastCandleAgeSeconds}s old for ${actualInterval}.${cacheText}`;
}

function realtimeCandleWarning({ actualInterval, includeRealtimeCandle, includesRealtimeCandle }) {
  if (includeRealtimeCandle && includesRealtimeCandle) return "Includes current in-progress TradingView candle; results may repaint/change.";
  if (includeRealtimeCandle && !includesRealtimeCandle) return "Realtime/in-progress candle was requested, but TradingView did not return a currently open candle for this request.";
  if (normalizeBinanceInterval(actualInterval) === "1d") return "Confirmed-only daily mode: current in-progress daily candle is excluded; last closed daily candle may be the previous UTC date.";
  return "Confirmed-only mode: in-progress TradingView candle is excluded.";
}

function freshnessThresholdSeconds(actualInterval, includeRealtimeCandle) {
  const stepSeconds = Math.max(1, Math.round(intervalMs(actualInterval) / 1000));
  if (includeRealtimeCandle) return Math.max(300, stepSeconds * 2);
  if (normalizeBinanceInterval(actualInterval) === "1d") return stepSeconds * 2;
  return Math.max(300, stepSeconds * 2);
}

function dataFreshnessMode({ refreshTradingViewData, includeRealtimeCandle, to, toResolvedToNow = false, certificationProfile = "none" }) {
  if (String(certificationProfile).startsWith("TV_PARITY_SAFE")) return "confirmed_only";
  if (boolValue(includeRealtimeCandle)) return "realtime_if_available";
  if (boolValue(refreshTradingViewData) || toResolvedToNow || requestedToIsCurrent(to)) return "latest_available";
  return "confirmed_only";
}

export function resolveTradingViewEndTime({
  to = null,
  interval = "1d",
  refreshTradingViewData = false,
  includeRealtimeCandle = false,
  nowMs = Date.now(),
} = {}) {
  const raw = to === undefined || to === null || to === "" ? null : String(to);
  const normalizedInterval = normalizeBinanceInterval(interval);
  const nowIso = new Date(nowMs).toISOString();
  if (!raw) {
    return {
      requestedToRaw: null,
      requestedToTimestamp: null,
      effectiveToTimestamp: null,
      effectiveEndMs: Number.POSITIVE_INFINITY,
      toWasDateOnly: false,
      toResolvedToNow: false,
      toResolutionReason: "No To value supplied; TradingView loader requested latest available bars.",
    };
  }
  const lowered = raw.trim().toLowerCase();
  if (lowered === "now" || lowered === "latest") {
    return {
      requestedToRaw: raw,
      requestedToTimestamp: nowIso,
      effectiveToTimestamp: nowIso,
      effectiveEndMs: nowMs,
      toWasDateOnly: false,
      toResolvedToNow: true,
      toResolutionReason: `TradingView request used '${raw}' To value; resolved effective end time to current time.`,
    };
  }
  const toWasDateOnly = /^\d{4}-\d{2}-\d{2}$/u.test(raw.trim());
  const parsedMs = new Date(raw).getTime();
  if (!Number.isFinite(parsedMs)) {
    return {
      requestedToRaw: raw,
      requestedToTimestamp: null,
      effectiveToTimestamp: null,
      effectiveEndMs: Number.POSITIVE_INFINITY,
      toWasDateOnly,
      toResolvedToNow: false,
      toResolutionReason: `TradingView To value '${raw}' could not be parsed; requested latest available bars.`,
    };
  }
  const isToday = new Date(parsedMs).toISOString().slice(0, 10) === new Date(nowMs).toISOString().slice(0, 10);
  const shouldResolveDateOnlyTodayToNow = (
    toWasDateOnly &&
    isToday &&
    isIntradayInterval(normalizedInterval) &&
    boolValue(refreshTradingViewData) &&
    boolValue(includeRealtimeCandle)
  );
  if (shouldResolveDateOnlyTodayToNow) {
    return {
      requestedToRaw: raw,
      requestedToTimestamp: new Date(parsedMs).toISOString(),
      effectiveToTimestamp: nowIso,
      effectiveEndMs: nowMs,
      toWasDateOnly: true,
      toResolvedToNow: true,
      toResolutionReason: "Intraday TradingView request used date-only current-day 'to'; resolved effective end time to current time because refreshTradingViewData=true and includeRealtimeCandle=true.",
    };
  }
  const effectiveEndMs = toWasDateOnly ? parsedMs + 86_400_000 : parsedMs;
  return {
    requestedToRaw: raw,
    requestedToTimestamp: new Date(parsedMs).toISOString(),
    effectiveToTimestamp: new Date(effectiveEndMs).toISOString(),
    effectiveEndMs,
    toWasDateOnly,
    toResolvedToNow: false,
    toResolutionReason: toWasDateOnly
      ? "Date-only TradingView To value resolved to the end of the requested UTC calendar day."
      : "TradingView To value included an explicit time and was used as supplied.",
  };
}

function isIntradayInterval(interval) {
  return /^\d+[smh]$/u.test(normalizeBinanceInterval(interval));
}

function requestedToIsCurrent(to) {
  if (!to) return false;
  const requested = new Date(to);
  if (!Number.isFinite(requested.getTime())) return false;
  const now = new Date();
  return requested.toISOString().slice(0, 10) >= now.toISOString().slice(0, 10);
}

function boolValue(value) {
  return value === true || value === "true";
}

export async function fetchStooqBars({
  symbol = "XAUUSD",
  interval = "1d",
  from,
  to,
  limit = 1000,
  cacheDir = "data/stooq",
} = {}) {
  const stooqInterval = normalizeStooqInterval(interval);
  const stooqSymbol = normalizeStooqSymbol(symbol);
  const startMs = from ? new Date(from).getTime() : Date.now() - intervalMs(interval) * limit;
  const endMs = to ? new Date(to).getTime() : Date.now();
  const start = yyyymmdd(startMs);
  const end = yyyymmdd(endMs);
  const cachePath = join(cacheDir, `${safeFilePart(stooqSymbol)}_${stooqInterval}_v2_${start}_${end}.json`);

  try {
    const cached = sanitizePositiveBars(JSON.parse(await readFile(cachePath, "utf8")));
    if (cached.length > 0) return cached;
  } catch {
    // Cache miss is expected.
  }

  const url = new URL(STOOQ_DAILY_CSV_URL);
  url.searchParams.set("s", stooqSymbol);
  url.searchParams.set("i", stooqInterval);
  url.searchParams.set("d1", start);
  url.searchParams.set("d2", end);

  const response = await fetch(url, {
    headers: {
      "User-Agent": "Mozilla/5.0",
      Accept: "text/csv,*/*",
    },
  });
  if (!response.ok) {
    const detail = await response.text();
    throw new Error(`Stooq request failed: ${response.status} ${response.statusText}. ${detail.slice(0, 220)}`);
  }

  const csv = await response.text();
  let bars = parseStooqCsv(csv);
  if (bars.length === 0) {
    bars = await fetchStooqHtmlPages(stooqSymbol, stooqInterval, start, end);
  }
  await mkdir(dirname(cachePath), { recursive: true });
  await writeFile(cachePath, JSON.stringify(bars, null, 2), "utf8");
  if (bars.length === 0) {
    throw new Error(`Stooq se candles nahi mili. Symbol ${symbol} (${stooqSymbol}), timeframe, aur date range check karo.`);
  }
  return bars;
}

async function fetchStooqHtmlPages(stooqSymbol, stooqInterval, start, end) {
  const allBars = [];
  let lastPage = 1;
  const seen = new Set();
  for (let page = 1; page <= lastPage; page += 1) {
    const htmlUrl = new URL(STOOQ_DAILY_CSV_URL.replace("/q/d/l/", "/q/d/"));
    htmlUrl.searchParams.set("s", stooqSymbol);
    htmlUrl.searchParams.set("i", stooqInterval);
    htmlUrl.searchParams.set("f", start);
    htmlUrl.searchParams.set("t", end);
    htmlUrl.searchParams.set("l", String(page));
    const htmlResponse = await fetch(htmlUrl, {
      headers: {
        "User-Agent": "Mozilla/5.0",
        Accept: "text/html,*/*",
      },
    });
    if (!htmlResponse.ok) {
      const detail = await htmlResponse.text();
      throw new Error(`Stooq request failed: ${htmlResponse.status} ${htmlResponse.statusText}. ${detail.slice(0, 220)}`);
    }
    const html = await htmlResponse.text();
    lastPage = Math.max(lastPage, parseStooqLastPage(html));
    const pageBars = parseStooqHtml(html);
    if (pageBars.length === 0 && page > 1) break;
    for (const bar of pageBars) {
      if (seen.has(bar.timestamp)) continue;
      seen.add(bar.timestamp);
      allBars.push(bar);
    }
  }
  return allBars.sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
}

export async function fetchYahooFinanceBars({
  symbol = "GC=F",
  interval = "1h",
  from,
  to,
  limit = 1000,
  cacheDir = "data/yahoo",
} = {}) {
  const yahooSymbol = normalizeYahooSymbol(symbol);
  const yahooInterval = normalizeYahooInterval(interval);
  const startMs = from ? new Date(from).getTime() : Date.now() - intervalMs(interval) * limit;
  const endMs = to ? new Date(to).getTime() : Date.now();
  const cachePath = join(cacheDir, `${safeFilePart(yahooSymbol)}_${yahooInterval}_${startMs}_${endMs}.json`);

  try {
    const cached = sanitizePositiveBars(JSON.parse(await readFile(cachePath, "utf8")));
    if (cached.length > 0) return cached;
  } catch {
    // Cache miss is expected.
  }

  const url = new URL(`${YAHOO_CHART_BASE_URL}/${encodeURIComponent(yahooSymbol)}`);
  url.searchParams.set("period1", String(Math.floor(startMs / 1000)));
  url.searchParams.set("period2", String(Math.floor(endMs / 1000)));
  url.searchParams.set("interval", yahooInterval);
  url.searchParams.set("events", "history");
  url.searchParams.set("includePrePost", "false");

  const response = await fetch(url, {
    headers: {
      "User-Agent": "Mozilla/5.0",
      Accept: "application/json",
    },
  });
  if (!response.ok) {
    const detail = await response.text();
    throw new Error(`Yahoo Finance request failed: ${response.status} ${response.statusText}. ${detail.slice(0, 220)}`);
  }

  const payload = await response.json();
  if (payload?.chart?.error) {
    throw new Error(`Yahoo Finance request failed: ${payload.chart.error.description ?? "unknown error"}`);
  }
  const result = payload?.chart?.result?.[0];
  const bars = parseYahooChartResult(result);
  await mkdir(dirname(cachePath), { recursive: true });
  await writeFile(cachePath, JSON.stringify(bars, null, 2), "utf8");
  if (bars.length === 0) {
    throw new Error("Yahoo Finance se candles nahi mili. Symbol, timeframe, aur date range check karo.");
  }
  return bars;
}

export async function fetchCryptoCompareBars({
  symbol = "BTC",
  interval = "1d",
  from,
  to,
  limit = 2000,
  convert = "USD",
  apiKey = process.env.CRYPTOCOMPARE_API_KEY,
  cacheDir = "data/cryptocompare",
} = {}) {
  const { endpoint, aggregate } = normalizeCryptoCompareInterval(interval);
  const startMs = from ? new Date(from).getTime() : Date.now() - intervalMs(interval) * limit;
  const endMs = to ? new Date(to).getTime() : Date.now();
  const fsym = normalizeCoinMarketCapSymbol(symbol);
  const tsym = String(convert || "USD").toUpperCase();
  const cachePath = join(cacheDir, `${fsym}_${tsym}_${endpoint}_${aggregate}_${startMs}_${endMs}.json`);

  try {
    const cached = JSON.parse(await readFile(cachePath, "utf8"));
    if (Array.isArray(cached) && cached.length > 0) return cached;
  } catch {
    // Cache miss is expected.
  }

  const all = [];
  let toTs = Math.floor(endMs / 1000);
  const startTs = Math.floor(startMs / 1000);
  const pageLimit = Math.min(Math.max(Number(limit) || 2000, 1), 2000);
  const seenTimes = new Set();

  while (toTs > startTs) {
    const url = new URL(`${CRYPTOCOMPARE_BASE_URL}/${endpoint}`);
    url.searchParams.set("fsym", fsym);
    url.searchParams.set("tsym", tsym);
    url.searchParams.set("limit", String(pageLimit));
    url.searchParams.set("aggregate", String(aggregate));
    url.searchParams.set("toTs", String(toTs));
    if (apiKey) url.searchParams.set("api_key", apiKey);

    const response = await fetch(url);
    if (!response.ok) {
      const detail = await response.text();
      throw new Error(`CryptoCompare request failed: ${response.status} ${response.statusText}. ${detail.slice(0, 220)}`);
    }
    const payload = await response.json();
    if (payload?.Response === "Error") {
      throw new Error(`CryptoCompare request failed: ${payload.Message ?? "unknown error"}`);
    }

    const rows = payload?.Data?.Data;
    if (!Array.isArray(rows) || rows.length === 0) break;

    let earliest = Number.POSITIVE_INFINITY;
    for (const row of rows) {
      const time = Number(row.time);
      if (!Number.isFinite(time)) continue;
      earliest = Math.min(earliest, time);
      if (time < startTs || time > Math.floor(endMs / 1000) || seenTimes.has(time)) continue;
      seenTimes.add(time);
      all.push({
        timestamp: new Date(time * 1000).toISOString(),
        open: Number(row.open),
        high: Number(row.high),
        low: Number(row.low),
        close: Number(row.close),
        volume: Number(row.volumefrom ?? row.volumeto ?? 0),
      });
    }

    if (!Number.isFinite(earliest) || earliest <= startTs || rows.length <= 1) break;
    toTs = earliest - 1;
  }

  const bars = all
    .filter((bar) => [bar.open, bar.high, bar.low, bar.close].every(Number.isFinite))
    .sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());

  await mkdir(dirname(cachePath), { recursive: true });
  await writeFile(cachePath, JSON.stringify(bars, null, 2), "utf8");
  if (bars.length === 0) {
    throw new Error("CryptoCompare se OHLCV candles nahi mili. Symbol, timeframe, aur date range check karo.");
  }
  return bars;
}

export async function fetchCoinMarketCapBars({
  symbol = "BTC",
  interval = "1d",
  from,
  to,
  limit = 1000,
  convert = "USD",
  apiKey = process.env.CMC_API_KEY ?? process.env.COINMARKETCAP_API_KEY,
  cacheDir = "data/coinmarketcap",
} = {}) {
  if (!apiKey) {
    throw new Error("CoinMarketCap source needs an API key. Set CMC_API_KEY or COINMARKETCAP_API_KEY.");
  }

  const timePeriod = normalizeCoinMarketCapPeriod(interval);
  const startMs = from ? new Date(from).getTime() : Date.now() - intervalMs(interval) * limit;
  const endMs = to ? new Date(to).getTime() : Date.now();
  const cmcSymbol = normalizeCoinMarketCapSymbol(symbol);
  const quoteCurrency = String(convert || "USD").toUpperCase();
  const cachePath = join(cacheDir, `${cmcSymbol}_${quoteCurrency}_${timePeriod}_${startMs}_${endMs}.json`);

  try {
    const cached = JSON.parse(await readFile(cachePath, "utf8"));
    if (Array.isArray(cached) && cached.length > 0) return cached;
  } catch {
    // Cache miss is expected.
  }

  const url = new URL(CMC_BASE_URL);
  url.searchParams.set("symbol", cmcSymbol);
  url.searchParams.set("convert", quoteCurrency);
  url.searchParams.set("time_period", timePeriod);
  url.searchParams.set("time_start", new Date(startMs).toISOString());
  url.searchParams.set("time_end", new Date(endMs).toISOString());

  const response = await fetch(url, {
    headers: {
      "X-CMC_PRO_API_KEY": apiKey,
      Accept: "application/json",
    },
  });
  if (!response.ok) {
    const detail = await response.text();
    throw new Error(`CoinMarketCap request failed: ${response.status} ${response.statusText}. ${detail.slice(0, 220)}`);
  }

  const payload = await response.json();
  const bars = parseCoinMarketCapOhlcv(payload, quoteCurrency);
  if (bars.length === 0) {
    throw new Error("CoinMarketCap se OHLCV candles nahi mili. Symbol, timeframe, plan access, aur date range check karo.");
  }

  await mkdir(dirname(cachePath), { recursive: true });
  await writeFile(cachePath, JSON.stringify(bars, null, 2), "utf8");
  return bars;
}

export async function fetchBinanceBars({
  symbol = "BTCUSDT",
  interval = "1h",
  from,
  to,
  limit = 1000,
  cacheDir = "data/binance",
} = {}) {
  interval = normalizeBinanceInterval(interval);
  const startMs = from ? new Date(from).getTime() : Date.now() - intervalMs(interval) * limit;
  const endMs = to ? new Date(to).getTime() : Date.now();
  const normalizedSymbol = normalizeUsdSymbol(symbol);
  if (shouldUseSyntheticUsdHistory(normalizedSymbol, startMs)) {
    return fetchSyntheticUsdBars({
      symbol: normalizedSymbol,
      interval,
      from,
      to,
      limit,
      cacheDir,
    });
  }
  const cachePath = join(cacheDir, `${symbol}_${interval}_${startMs}_${endMs}.json`);

  try {
    const cached = JSON.parse(await readFile(cachePath, "utf8"));
    if (Array.isArray(cached) && cached.length > 0) return cached;
  } catch {
    // Cache miss is expected.
  }

  const bars = [];
  let cursor = startMs;
  while (cursor < endMs) {
    const url = new URL(BINANCE_BASE_URL);
    url.searchParams.set("symbol", normalizedSymbol);
    url.searchParams.set("interval", interval);
    url.searchParams.set("startTime", String(cursor));
    url.searchParams.set("endTime", String(endMs));
    url.searchParams.set("limit", "1000");

    const response = await fetch(url);
    if (!response.ok) {
      const detail = await response.text();
      throw new Error(`Binance request failed: ${response.status} ${response.statusText}. ${detail.slice(0, 160)}`);
    }
    const rows = await response.json();
    if (!Array.isArray(rows) || rows.length === 0) break;

    for (const row of rows) {
      bars.push({
        timestamp: new Date(row[0]).toISOString(),
        open: Number(row[1]),
        high: Number(row[2]),
        low: Number(row[3]),
        close: Number(row[4]),
        volume: Number(row[5]),
      });
    }

    const lastOpenTime = Number(rows.at(-1)?.[0]);
    const next = lastOpenTime + intervalMs(interval);
    if (!Number.isFinite(next) || next <= cursor) break;
    cursor = next;
  }

  await mkdir(dirname(cachePath), { recursive: true });
  await writeFile(cachePath, JSON.stringify(bars, null, 2), "utf8");
  if (bars.length === 0) {
    throw new Error("Binance se candles nahi mili. Symbol, timeframe, aur date range check karo.");
  }
  return bars;
}

async function fetchSyntheticUsdBars({ symbol, interval, from, to, limit, cacheDir }) {
  const startMs = from ? new Date(from).getTime() : Date.now() - intervalMs(interval) * limit;
  const endMs = to ? new Date(to).getTime() : Date.now();
  const cachePath = join(cacheDir, `${symbol}_SYNTHUSD_${interval}_${startMs}_${endMs}.json`);
  try {
    const cached = JSON.parse(await readFile(cachePath, "utf8"));
    if (Array.isArray(cached) && cached.length > 0) return cached;
  } catch {
    // Cache miss is expected.
  }

  const base = symbol.replace(/USD[TC]?$/u, "");
  const directSymbol = `${base}USDT`;
  const crossSymbol = `${base}BTC`;
  const pureSynthetic = symbol.endsWith("USD") && !symbol.endsWith("USDT") && !symbol.endsWith("USDC");
  const [direct, cross, btc] = await Promise.all([
    pureSynthetic ? [] : fetchDirectBinanceBars({ symbol: directSymbol, interval, from, to, limit, cacheDir }),
    fetchDirectBinanceBars({ symbol: crossSymbol, interval, from, to, limit, cacheDir }),
    fetchDirectBinanceBars({ symbol: "BTCUSDT", interval, from, to, limit, cacheDir }),
  ]);

  const directByDay = new Map(direct.map((bar) => [bar.timestamp.slice(0, 10), bar]));
  const btcByDay = new Map(btc.map((bar) => [bar.timestamp.slice(0, 10), bar]));
  const merged = [];

  for (const crossBar of cross) {
    const day = crossBar.timestamp.slice(0, 10);
    const directBar = directByDay.get(day);
    if (directBar) {
      merged.push(directBar);
      continue;
    }
    const btcBar = btcByDay.get(day);
    if (!btcBar) continue;
    merged.push({
      timestamp: crossBar.timestamp,
      open: round(crossBar.open * btcBar.open),
      high: round(crossBar.high * btcBar.high),
      low: round(crossBar.low * btcBar.low),
      close: round(crossBar.close * btcBar.close),
      volume: round(crossBar.volume),
      synthetic: true,
    });
  }

  for (const directBar of direct) {
    const day = directBar.timestamp.slice(0, 10);
    if (!merged.some((bar) => bar.timestamp.slice(0, 10) === day)) {
      merged.push(directBar);
    }
  }

  merged.sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
  await mkdir(dirname(cachePath), { recursive: true });
  await writeFile(cachePath, JSON.stringify(merged, null, 2), "utf8");
  return merged;
}

async function fetchDirectBinanceBars(args) {
  const symbol = normalizeUsdSymbol(args.symbol);
  const interval = normalizeBinanceInterval(args.interval);
  const startMs = args.from ? new Date(args.from).getTime() : Date.now() - intervalMs(interval) * (args.limit ?? 1000);
  const endMs = args.to ? new Date(args.to).getTime() : Date.now();
  const cachePath = join(args.cacheDir ?? "data/binance", `${symbol}_${interval}_${startMs}_${endMs}.json`);
  try {
    const cached = JSON.parse(await readFile(cachePath, "utf8"));
    if (Array.isArray(cached) && cached.length > 0) return cached;
  } catch {
    // Cache miss is expected.
  }
  return fetchDirectFromBinance({ symbol, interval, startMs, endMs, cachePath });
}

async function fetchDirectFromBinance({ symbol, interval, startMs, endMs, cachePath }) {
  const bars = [];
  let cursor = startMs;
  while (cursor < endMs) {
    const url = new URL(BINANCE_BASE_URL);
    url.searchParams.set("symbol", symbol.toUpperCase());
    url.searchParams.set("interval", interval);
    url.searchParams.set("startTime", String(cursor));
    url.searchParams.set("endTime", String(endMs));
    url.searchParams.set("limit", "1000");
    const response = await fetch(url);
    if (!response.ok) {
      return [];
    }
    const rows = await response.json();
    if (!Array.isArray(rows) || rows.length === 0) break;
    for (const row of rows) {
      bars.push({
        timestamp: new Date(row[0]).toISOString(),
        open: Number(row[1]),
        high: Number(row[2]),
        low: Number(row[3]),
        close: Number(row[4]),
        volume: Number(row[5]),
      });
    }
    const lastOpenTime = Number(rows.at(-1)?.[0]);
    const next = lastOpenTime + intervalMs(interval);
    if (!Number.isFinite(next) || next <= cursor) break;
    cursor = next;
  }
  await mkdir(dirname(cachePath), { recursive: true });
  await writeFile(cachePath, JSON.stringify(bars, null, 2), "utf8");
  return bars;
}

export function parseCsv(csv) {
  const rows = csv
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map(parseCsvLine);
  if (rows.length < 2) return [];

  const headers = rows[0].map((header) => header.trim().toLowerCase().replace(/\s+/g, "_"));
  const idx = (...names) => {
    const found = headers.findIndex((header) => names.includes(header));
    if (found === -1) throw new Error(`CSV missing column: ${names.join(" or ")}`);
    return found;
  };

  const timeIndex = idx("time", "timestamp", "date", "datetime");
  const openIndex = idx("open");
  const highIndex = idx("high");
  const lowIndex = idx("low");
  const closeIndex = idx("close");
  const volumeIndex = headers.findIndex((header) => ["volume", "vol"].includes(header));

  return rows.slice(1).map((row) => ({
    timestamp: normalizeTimestamp(row[timeIndex]),
    open: number(row[openIndex]),
    high: number(row[highIndex]),
    low: number(row[lowIndex]),
    close: number(row[closeIndex]),
    volume: volumeIndex === -1 ? 0 : number(row[volumeIndex]),
  }));
}

function parseStrictCandlesCsvForBacktest(csv) {
  const firstLine = String(csv ?? "").split(/\r?\n/u).find((line) => line.trim()) ?? "";
  const headers = parseCsvLine(firstLine).map((header) => header.trim().toLowerCase());
  const required = ["time", "open", "high", "low", "close", "volume"];
  const missing = required.filter((header) => !headers.includes(header));
  if (missing.length > 0) throw new Error(`Local candles.csv missing required columns: ${missing.join(", ")}.`);
  const bars = parseCsv(csv);
  if (bars.length === 0) throw new Error("Local candles.csv is empty or has no candle rows.");
  const seen = new Set();
  let previousMs = -Infinity;
  for (const [index, bar] of bars.entries()) {
    const rowNumber = index + 2;
    const ms = new Date(bar.timestamp).getTime();
    if (!Number.isFinite(ms)) throw new Error(`Local candles.csv row ${rowNumber} has invalid time.`);
    if (seen.has(bar.timestamp)) throw new Error(`Local candles.csv contains duplicate timestamps: ${bar.timestamp}`);
    if (ms <= previousMs) throw new Error(`Local candles.csv timestamps must be sorted ascending. Problem row: ${rowNumber}.`);
    seen.add(bar.timestamp);
    previousMs = ms;
    if (![bar.open, bar.high, bar.low, bar.close, bar.volume].every(Number.isFinite)) {
      throw new Error(`Local candles.csv row ${rowNumber} has non-numeric OHLCV value.`);
    }
    if (bar.high < bar.open) throw new Error(`Local candles.csv row ${rowNumber} invalid OHLC: high < open.`);
    if (bar.high < bar.close) throw new Error(`Local candles.csv row ${rowNumber} invalid OHLC: high < close.`);
    if (bar.high < bar.low) throw new Error(`Local candles.csv row ${rowNumber} invalid OHLC: high < low.`);
    if (bar.low > bar.open) throw new Error(`Local candles.csv row ${rowNumber} invalid OHLC: low > open.`);
    if (bar.low > bar.close) throw new Error(`Local candles.csv row ${rowNumber} invalid OHLC: low > close.`);
    if (bar.low > bar.high) throw new Error(`Local candles.csv row ${rowNumber} invalid OHLC: low > high.`);
  }
  return bars;
}

export function sampleBars(count = 600, symbol = "SAMPLE", options = {}) {
  const bars = [];
  const requestedStart = options.from ? new Date(options.from).getTime() : NaN;
  const start = Number.isFinite(requestedStart) ? requestedStart : Date.UTC(2024, 0, 1);
  const step = intervalMs(options.interval ?? "1h");
  let price = symbol.toUpperCase().includes("BTC") ? 42_000 : 100;
  for (let i = 0; i < count; i += 1) {
    const wave = Math.sin(i / 18) * 1.4 + Math.sin(i / 57) * 3.2;
    const drift = i * 0.025;
    const shock = Math.sin(i * 1.7) * 0.35;
    const open = price;
    const close = Math.max(1, price + wave + drift / 25 + shock);
    const high = Math.max(open, close) + 0.6 + Math.abs(Math.sin(i / 8));
    const low = Math.min(open, close) - 0.6 - Math.abs(Math.cos(i / 10));
    bars.push({
      timestamp: new Date(start + i * step).toISOString(),
      open: round(open),
      high: round(high),
      low: round(Math.max(0.1, low)),
      close: round(close),
      volume: round(1000 + Math.sin(i / 11) * 180 + i * 0.8),
    });
    price = close;
  }
  return bars;
}

export function intervalMs(interval) {
  interval = normalizeBinanceInterval(interval);
  const match = /^(\d+)([smhdw])$/.exec(interval);
  if (!match) return 60 * 60 * 1000;
  const value = Number(match[1]);
  const unit = match[2];
  const map = { s: 1_000, m: 60_000, h: 3_600_000, d: 86_400_000, w: 604_800_000 };
  return value * map[unit];
}

function normalizeCoinMarketCapPeriod(interval = "1d") {
  const normalized = normalizeBinanceInterval(interval);
  if (/^\d+h$/.test(normalized)) return "hourly";
  if (/^\d+d$/.test(normalized) || normalized === "1w" || normalized === "1M") return "daily";
  throw new Error(`CoinMarketCap source supports daily/hourly OHLCV. Unsupported timeframe: ${interval}`);
}

function normalizeCryptoCompareInterval(interval = "1d") {
  const normalized = normalizeBinanceInterval(interval);
  const match = /^(\d+)([mhd])$/.exec(normalized);
  if (!match) throw new Error(`CryptoCompare source supports minute/hour/day OHLCV. Unsupported timeframe: ${interval}`);
  const value = Number(match[1]);
  const unit = match[2];
  if (unit === "m") return { endpoint: "histominute", aggregate: value };
  if (unit === "h") return { endpoint: "histohour", aggregate: value };
  return { endpoint: "histoday", aggregate: value };
}

function normalizeYahooInterval(interval = "1h") {
  const normalized = normalizeBinanceInterval(interval);
  const map = {
    "1m": "1m",
    "2m": "2m",
    "5m": "5m",
    "15m": "15m",
    "30m": "30m",
    "60m": "60m",
    "90m": "90m",
    "1h": "60m",
    "1d": "1d",
    "5d": "5d",
    "1w": "1wk",
    "1M": "1mo",
    "3M": "3mo",
  };
  if (map[normalized]) return map[normalized];
  throw new Error(`Yahoo Finance source supports 1m/2m/5m/15m/30m/60m/90m/1d/1w/1M. Unsupported timeframe: ${interval}`);
}

function normalizeStooqInterval(interval = "1d") {
  const normalized = normalizeBinanceInterval(interval);
  if (normalized === "1d") return "d";
  if (normalized === "1w") return "w";
  if (normalized === "1M") return "m";
  throw new Error(`Stooq source supports daily/weekly/monthly OHLC. Unsupported timeframe: ${interval}`);
}

function normalizeTradingViewInterval(interval = "1d") {
  const normalized = normalizeBinanceInterval(interval);
  const match = /^(\d+)([mhdw])$/u.exec(normalized);
  if (!match) {
    if (normalized === "1M") return "1M";
    throw new Error(`TradingView source unsupported timeframe: ${interval}`);
  }
  const value = Number(match[1]);
  const unit = match[2];
  if (unit === "m") return String(value);
  if (unit === "h") return String(value * 60);
  if (unit === "d") return value === 1 ? "1D" : `${value}D`;
  if (unit === "w") return value === 1 ? "1W" : `${value}W`;
  return "1D";
}

function tradingViewIntervalPlan(interval = "1d") {
  const normalized = normalizeBinanceInterval(interval);
  if (/^\d+s$/u.test(normalized)) {
    return {
      tvInterval: "1",
      actualInterval: "1m",
      warning: "1-second TradingView data is not available through the current loader for this symbol/range; using closest supported timeframe instead.",
    };
  }
  return {
    tvInterval: normalizeTradingViewInterval(normalized),
    actualInterval: normalized,
    warning: null,
  };
}

function tradingViewRequiredLimit({ from, to, interval, requestedLimit }) {
  const requested = Math.max(Number(requestedLimit) || 5000, 500);
  if (!from || !to) return requested;
  const start = new Date(from).getTime();
  const end = new Date(to).getTime();
  const step = intervalMs(interval);
  if (![start, end, step].every(Number.isFinite) || end <= start || step <= 0) return requested;
  const needed = Math.ceil((end - start) / step) + 25;
  return Math.max(requested, needed);
}

function tradingViewBackfillMaxPagesForLimit(limit) {
  const requestedPages = Math.ceil(Math.max(1, Number(limit) || 1) / TRADINGVIEW_BACKFILL_PAGE_BARS);
  return Math.max(1, Math.min(TRADINGVIEW_BACKFILL_MAX_PAGES, requestedPages));
}

export function normalizeBinanceInterval(interval = "1h") {
  const raw = String(interval).trim();
  const normalized = normalizeIntervalAlias(raw);
  if (/^\d+s$/.test(normalized)) return normalized;
  if (/^\d+d$/.test(normalized)) return normalized;
  if (/^\d+w$/.test(normalized)) return normalized;
  if (/^\d+m$/.test(normalized)) return normalized;
  if (/^\d+h$/.test(normalized)) return normalized;
  if (raw === "D") return "1d";
  if (raw === "W") return "1w";
  if (raw === "M") return "1M";
  return normalized;
}

function normalizeIntervalAlias(raw) {
  const value = String(raw ?? "").trim();
  if (value === "1M") return "1M";
  const normalized = value.toLowerCase().replace(/\s+/g, "");
  const match = /^(\d+)(second|seconds|sec|secs|s|minute|minutes|min|mins|m|hour|hours|hr|hrs|h|day|days|d|week|weeks|wk|w)$/u.exec(normalized);
  if (!match) return normalized;
  const amount = match[1];
  const unit = match[2];
  if (["second", "seconds", "sec", "secs", "s"].includes(unit)) return `${amount}s`;
  if (["minute", "minutes", "min", "mins", "m"].includes(unit)) return `${amount}m`;
  if (["hour", "hours", "hr", "hrs", "h"].includes(unit)) return `${amount}h`;
  if (["day", "days", "d"].includes(unit)) return `${amount}d`;
  if (["week", "weeks", "wk", "w"].includes(unit)) return `${amount}w`;
  return normalized;
}

function normalizeUsdSymbol(symbol) {
  const upper = String(symbol ?? "").trim().toUpperCase();
  return upper;
}

function normalizeCoinMarketCapSymbol(symbol) {
  const upper = String(symbol ?? "").trim().toUpperCase();
  return upper
    .replace(/USDT$/u, "")
    .replace(/USDC$/u, "")
    .replace(/USD$/u, "");
}

function normalizeYahooSymbol(symbol) {
  const upper = String(symbol ?? "").trim().toUpperCase();
  const aliases = {
    GOLD: "GC=F",
    XAU: "GC=F",
    XAUUSD: "GC=F",
    "XAU/USD": "GC=F",
    SILVER: "SI=F",
    XAG: "SI=F",
    XAGUSD: "SI=F",
    "XAG/USD": "SI=F",
  };
  return aliases[upper] ?? upper;
}

function normalizeStooqSymbol(symbol) {
  const upper = String(symbol ?? "").trim().toUpperCase();
  const aliases = {
    GOLD: "xauusd",
    XAU: "xauusd",
    XAUUSD: "xauusd",
    "XAU/USD": "xauusd",
    "GC=F": "xauusd",
    SILVER: "xagusd",
    XAG: "xagusd",
    XAGUSD: "xagusd",
    "XAG/USD": "xagusd",
    "SI=F": "xagusd",
  };
  return aliases[upper] ?? upper.toLowerCase();
}

export function tradingViewSymbolCandidates(symbol) {
  const raw = String(symbol ?? "").trim();
  const upper = raw.toUpperCase();
  if (raw.includes(":")) return [raw];
  const aliases = {
    SILVER: ["TVC:SILVER", "OANDA:XAGUSD"],
    XAG: ["TVC:SILVER", "OANDA:XAGUSD"],
    XAGUSD: ["TVC:SILVER", "OANDA:XAGUSD"],
    "XAG/USD": ["TVC:SILVER", "OANDA:XAGUSD"],
    "SI=F": ["TVC:SILVER", "OANDA:XAGUSD"],
    GOLD: ["CAPITALCOM:XAUUSD", "OANDA:XAUUSD", "TVC:GOLD"],
    XAU: ["CAPITALCOM:XAUUSD", "OANDA:XAUUSD", "TVC:GOLD"],
    XAUUSD: ["CAPITALCOM:XAUUSD", "OANDA:XAUUSD", "TVC:GOLD"],
    "XAU/USD": ["CAPITALCOM:XAUUSD", "OANDA:XAUUSD", "TVC:GOLD"],
    "GC=F": ["CAPITALCOM:XAUUSD", "OANDA:XAUUSD", "TVC:GOLD"],
    BTC: ["CRYPTO:BTCUSD", "COINBASE:BTCUSD", "BITSTAMP:BTCUSD", "BINANCE:BTCUSDT"],
    BTCUSD: ["CRYPTO:BTCUSD", "COINBASE:BTCUSD", "BITSTAMP:BTCUSD", "BINANCE:BTCUSDT"],
    BTCUSDT: ["BINANCE:BTCUSDT", "CRYPTO:BTCUSD", "COINBASE:BTCUSD", "BITSTAMP:BTCUSD"],
    ETH: ["CRYPTO:ETHUSD", "COINBASE:ETHUSD", "BINANCE:ETHUSDT"],
    ETHUSD: ["CRYPTO:ETHUSD", "COINBASE:ETHUSD", "BINANCE:ETHUSDT"],
    ETHUSDT: ["BINANCE:ETHUSDT", "CRYPTO:ETHUSD", "COINBASE:ETHUSD"],
  };
  if (aliases[upper]) return aliases[upper];
  if (/^[A-Z0-9]+USDT$/u.test(upper)) return [`BINANCE:${upper}`, `CRYPTO:${upper.replace(/USDT$/u, "USD")}`];
  if (/^[A-Z0-9]+USD$/u.test(upper)) return [`CRYPTO:${upper}`, `COINBASE:${upper}`, `BINANCE:${upper}T`];
  if (/^[A-Z0-9]+$/u.test(upper)) return [`CRYPTO:${upper}USD`, `BINANCE:${upper}USDT`, `COINBASE:${upper}USD`];
  return [upper];
}

async function fetchTradingViewSeries(symbol, interval, limit) {
  const result = await fetchTradingViewSeriesRange(symbol, interval, { limit });
  return result.bars;
}

export async function fetchTradingViewSeriesRange(symbol, interval, {
  limit = 5000,
  requestedStartMs = 0,
  maxPages = TRADINGVIEW_BACKFILL_MAX_PAGES,
  pageSize = TRADINGVIEW_BACKFILL_PAGE_BARS,
} = {}) {
  const chartSession = `cs_${randomSessionId()}`;
  const symbolPayload = JSON.stringify({ symbol, adjustment: "splits", session: "regular" });
  return new Promise((resolveFetch, rejectFetch) => {
    const bars = [];
    const requestedStart = Number(requestedStartMs);
    const needsBackfill = Number.isFinite(requestedStart) && requestedStart > 0;
    const initialLimit = Math.min(TRADINGVIEW_MAX_SERIES_BARS, Math.max(1, Math.trunc(Number(limit) || 5000)));
    const moreBars = Math.min(TRADINGVIEW_MAX_SERIES_BARS, Math.max(500, Math.trunc(Number(pageSize) || TRADINGVIEW_BACKFILL_PAGE_BARS)));
    const maxPageCount = Math.max(1, Math.trunc(Number(maxPages) || TRADINGVIEW_BACKFILL_MAX_PAGES));
    let completed = false;
    let pageCount = 0;
    let lastRequestedLength = 0;
    let awaitingMoreData = false;
    let stoppedReason = "series_completed";
    const timeout = setTimeout(() => {
      cleanup();
      rejectFetch(new Error(`TradingView request timed out for ${symbol}.`));
    }, 45000);
    const ws = new WebSocket(TRADINGVIEW_WS_URL, {
      headers: {
        Origin: "https://www.tradingview.com",
        "User-Agent": "Mozilla/5.0",
      },
    });

    function cleanup() {
      clearTimeout(timeout);
      try {
        ws.close();
      } catch {
        // Ignore close failures.
      }
    }

    ws.addEventListener("open", () => {
      tvSend(ws, "set_auth_token", ["unauthorized_user_token"]);
      tvSend(ws, "chart_create_session", [chartSession, ""]);
      tvSend(ws, "resolve_symbol", [chartSession, "symbol_1", `=${symbolPayload}`]);
      pageCount = 1;
      tvSend(ws, "create_series", [chartSession, "s1", "s1", "symbol_1", interval, initialLimit]);
    });

    ws.addEventListener("error", (event) => {
      cleanup();
      rejectFetch(new Error(`TradingView websocket failed for ${symbol}: ${event.message ?? "unknown error"}`));
    });

    ws.addEventListener("message", (event) => {
      for (const message of parseTradingViewMessages(String(event.data ?? ""))) {
        if (message.m === "timescale_update") {
          const series = message.p?.[1]?.s1?.s;
          if (Array.isArray(series)) {
            bars.length = 0;
            for (const point of series) {
              const v = point?.v;
              if (!Array.isArray(v) || v.length < 5) continue;
              const bar = {
                timestamp: new Date(Number(v[0]) * 1000).toISOString(),
                open: Number(v[1]),
                high: Number(v[2]),
                low: Number(v[3]),
                close: Number(v[4]),
                volume: Number(v[5] ?? 0),
              };
              if (isPositiveOhlcBar(bar)) bars.push(bar);
            }
            if (awaitingMoreData && bars.length > lastRequestedLength) awaitingMoreData = false;
          }
        }
        if (message.m === "series_completed") {
          if (shouldRequestMoreTradingViewData({ bars, requestedStart, needsBackfill, pageCount, maxPageCount, lastRequestedLength, awaitingMoreData })) {
            awaitingMoreData = true;
            lastRequestedLength = bars.length;
            pageCount += 1;
            tvSend(ws, "request_more_data", [chartSession, "s1", moreBars]);
            continue;
          }
          stoppedReason = tradingViewBackfillStoppedReason({ bars, requestedStart, needsBackfill, pageCount, maxPageCount, lastRequestedLength, awaitingMoreData });
          completed = true;
          cleanup();
          resolveFetch({
            bars: mergeTradingViewSeriesPages([bars]),
            tradingViewBackfill: summarizeTradingViewBackfill({
              bars,
              requestedStartMs: requestedStart,
              pageCount,
              stoppedReason,
            }),
          });
        }
        if (message.m === "critical_error" || message.m === "symbol_error") {
          cleanup();
          rejectFetch(new Error(`TradingView symbol error for ${symbol}: ${JSON.stringify(message.p ?? [])}`));
        }
      }
    });

    ws.addEventListener("close", () => {
      if (!completed && bars.length > 0) {
        clearTimeout(timeout);
        const stopped = tradingViewBackfillStoppedReason({ bars, requestedStart, needsBackfill, pageCount, maxPageCount, lastRequestedLength, awaitingMoreData, closedEarly: true });
        resolveFetch({
          bars: mergeTradingViewSeriesPages([bars]),
          tradingViewBackfill: summarizeTradingViewBackfill({
            bars,
            requestedStartMs: requestedStart,
            pageCount,
            stoppedReason: stopped,
          }),
        });
      }
    });
  });
}

function shouldRequestMoreTradingViewData({ bars, requestedStart, needsBackfill, pageCount, maxPageCount, lastRequestedLength, awaitingMoreData }) {
  if (!needsBackfill || bars.length === 0) return false;
  const earliest = firstBarMs(bars);
  if (!Number.isFinite(earliest) || earliest <= requestedStart) return false;
  if (pageCount >= maxPageCount) return false;
  if (awaitingMoreData && bars.length <= lastRequestedLength) return false;
  return true;
}

function tradingViewBackfillStoppedReason({ bars, requestedStart, needsBackfill, pageCount, maxPageCount, lastRequestedLength, awaitingMoreData, closedEarly = false }) {
  if (closedEarly) return "websocket_closed";
  if (!needsBackfill) return "latest_n_no_requested_start";
  if (bars.length === 0) return "no_bars_returned";
  const earliest = firstBarMs(bars);
  if (Number.isFinite(earliest) && earliest <= requestedStart) return "requested_start_reached";
  if (pageCount >= maxPageCount) return "max_pages_reached";
  if (awaitingMoreData && bars.length <= lastRequestedLength) return "no_new_older_bars";
  return "provider_stopped_before_requested_start";
}

export function summarizeTradingViewBackfill({ bars = [], requestedStartMs = 0, pageCount = 1, stoppedReason = null } = {}) {
  const merged = mergeTradingViewSeriesPages([bars]);
  const earliest = merged[0]?.timestamp ?? null;
  const latest = merged.at(-1)?.timestamp ?? null;
  const earliestMs = earliest ? new Date(earliest).getTime() : NaN;
  const requestedStart = Number(requestedStartMs);
  const hasRequestedStart = Number.isFinite(requestedStart) && requestedStart > 0;
  const reached = hasRequestedStart && Number.isFinite(earliestMs) ? earliestMs <= requestedStart : null;
  let mode = "latest_n_only";
  if (hasRequestedStart && reached === false) mode = "provider_limited";
  else if (Number(pageCount) > 1) mode = "paged_backfill";
  return {
    tradingViewBackfillMode: mode,
    tradingViewBackfillPages: Math.max(1, Math.trunc(Number(pageCount) || 1)),
    tradingViewBackfillReachedRequestedStart: reached,
    tradingViewBackfillStoppedReason: stoppedReason ?? (reached ? "requested_start_reached" : "latest_n_no_requested_start"),
    tradingViewEarliestLowerTfReturned: earliest,
    tradingViewLatestLowerTfReturned: latest,
  };
}

export function mergeTradingViewSeriesPages(pages = []) {
  const byTimestamp = new Map();
  for (const bar of pages.flat()) {
    if (!isPositiveOhlcBar(bar) || !bar?.timestamp) continue;
    const timestamp = new Date(bar.timestamp).toISOString();
    if (!byTimestamp.has(timestamp)) byTimestamp.set(timestamp, { ...bar, timestamp });
  }
  return [...byTimestamp.values()].sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
}

function firstBarMs(bars = []) {
  const sorted = mergeTradingViewSeriesPages([bars]);
  return sorted[0]?.timestamp ? new Date(sorted[0].timestamp).getTime() : NaN;
}

function parseTradingViewCachePayload(payload) {
  if (Array.isArray(payload)) {
    const bars = sanitizePositiveBars(payload);
    return { bars, tradingViewBackfill: null };
  }
  const bars = sanitizePositiveBars(payload?.bars);
  return {
    bars,
    tradingViewBackfill: payload?.tradingViewBackfill ?? null,
  };
}

function inferTradingViewBackfillMetadata(bars = [], requestedStartMs = 0) {
  return summarizeTradingViewBackfill({
    bars,
    requestedStartMs,
    pageCount: 1,
    stoppedReason: "cache_used",
  });
}

function normalizeTradingViewBackfillMetadata(backfill = null, bars = []) {
  const inferred = backfill ?? inferTradingViewBackfillMetadata(bars, 0);
  return {
    tradingViewBackfillMode: inferred.tradingViewBackfillMode ?? "latest_n_only",
    tradingViewBackfillPages: Number.isFinite(Number(inferred.tradingViewBackfillPages)) ? Number(inferred.tradingViewBackfillPages) : 1,
    tradingViewBackfillReachedRequestedStart: inferred.tradingViewBackfillReachedRequestedStart ?? null,
    tradingViewBackfillStoppedReason: inferred.tradingViewBackfillStoppedReason ?? null,
    tradingViewEarliestLowerTfReturned: inferred.tradingViewEarliestLowerTfReturned ?? bars[0]?.timestamp ?? null,
    tradingViewLatestLowerTfReturned: inferred.tradingViewLatestLowerTfReturned ?? bars.at?.(-1)?.timestamp ?? null,
  };
}

function tvSend(ws, method, params = []) {
  const payload = JSON.stringify({ m: method, p: params });
  ws.send(`~m~${payload.length}~m~${payload}`);
}

function parseTradingViewMessages(raw) {
  const messages = [];
  const parts = raw.split(/~m~\d+~m~/u).filter(Boolean);
  for (const part of parts) {
    if (part.startsWith("~h~")) continue;
    try {
      messages.push(JSON.parse(part));
    } catch {
      // Ignore non-JSON frames.
    }
  }
  return messages;
}

function randomSessionId() {
  return Math.random().toString(36).slice(2, 14);
}

function parseYahooChartResult(result) {
  const timestamps = result?.timestamp;
  const quote = result?.indicators?.quote?.[0];
  if (!Array.isArray(timestamps) || !quote) return [];
  const bars = [];
  for (let i = 0; i < timestamps.length; i += 1) {
    const bar = {
      timestamp: new Date(Number(timestamps[i]) * 1000).toISOString(),
      open: Number(quote.open?.[i]),
      high: Number(quote.high?.[i]),
      low: Number(quote.low?.[i]),
      close: Number(quote.close?.[i]),
      volume: Number(quote.volume?.[i] ?? 0),
    };
    if (isPositiveOhlcBar(bar)) bars.push(bar);
  }
  return bars.sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
}

function parseStooqCsv(csv) {
  const trimmed = String(csv ?? "").trim();
  if (!trimmed || /^no data/iu.test(trimmed)) return [];
  const rows = trimmed
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter(Boolean)
    .map(parseCsvLine);
  if (rows.length < 2) return [];
  const headers = rows[0].map((header) => header.trim().toLowerCase());
  const indexOf = (...names) => headers.findIndex((header) => names.includes(header));
  const dateIndex = indexOf("date");
  const openIndex = indexOf("open");
  const highIndex = indexOf("high");
  const lowIndex = indexOf("low");
  const closeIndex = indexOf("close");
  const volumeIndex = indexOf("volume", "vol");
  if ([dateIndex, openIndex, highIndex, lowIndex, closeIndex].some((index) => index < 0)) return [];

  return rows
    .slice(1)
    .map((row) => ({
      timestamp: new Date(`${row[dateIndex]}T00:00:00Z`).toISOString(),
      open: Number(row[openIndex]),
      high: Number(row[highIndex]),
      low: Number(row[lowIndex]),
      close: Number(row[closeIndex]),
      volume: volumeIndex >= 0 ? Number(row[volumeIndex] || 0) : 0,
    }))
    .filter(isPositiveOhlcBar)
    .sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
}

function parseStooqHtml(html) {
  const rows = [];
  const rowMatches = String(html ?? "").matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/giu);
  for (const match of rowMatches) {
    const cells = [...match[1].matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/giu)]
      .map((cell) => decodeHtml(stripTags(cell[1])).trim())
      .filter(Boolean);
    if (cells.length < 6 || !/^\d+$/u.test(cells[0])) continue;
    const timestamp = parsePolishStooqDate(cells[1]);
    if (!timestamp) continue;
    const bar = {
      timestamp,
      open: numberFromStooq(cells[2]),
      high: numberFromStooq(cells[3]),
      low: numberFromStooq(cells[4]),
      close: numberFromStooq(cells[5]),
      volume: 0,
    };
    if (isPositiveOhlcBar(bar)) rows.push(bar);
  }
  return rows.sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
}

function parseStooqLastPage(html) {
  const pages = [...String(html ?? "").matchAll(/(?:[?&]|&amp;)l=(\d+)/giu)].map((match) => Number(match[1]));
  return pages.length === 0 ? 1 : Math.max(...pages.filter(Number.isFinite));
}

function parsePolishStooqDate(value) {
  const normalized = String(value ?? "").toLowerCase().replace(/\s+/gu, " ").trim();
  const match = /^(\d{1,2}) ([\p{L}.]+) (\d{4})$/u.exec(normalized);
  if (!match) return null;
  const months = {
    sty: 1,
    stycznia: 1,
    lut: 2,
    lutego: 2,
    mar: 3,
    marca: 3,
    kwi: 4,
    kwietnia: 4,
    maj: 5,
    maja: 5,
    cze: 6,
    czerwca: 6,
    lip: 7,
    lipca: 7,
    sie: 8,
    sierpnia: 8,
    wrz: 9,
    wrzesnia: 9,
    "września": 9,
    paz: 10,
    "paź": 10,
    pazdziernika: 10,
    "października": 10,
    lis: 11,
    listopada: 11,
    gru: 12,
    grudnia: 12,
  };
  const month = months[match[2].replace(/\.$/u, "")];
  if (!month) return null;
  const day = String(Number(match[1])).padStart(2, "0");
  return `${match[3]}-${String(month).padStart(2, "0")}-${day}T00:00:00.000Z`;
}

function stripTags(value) {
  return String(value ?? "").replace(/<[^>]*>/gu, "");
}

function decodeHtml(value) {
  return String(value ?? "")
    .replace(/&nbsp;/giu, " ")
    .replace(/&#160;/gu, " ")
    .replace(/&amp;/giu, "&")
    .replace(/&lt;/giu, "<")
    .replace(/&gt;/giu, ">")
    .replace(/&quot;/giu, "\"")
    .replace(/&#39;/gu, "'");
}

function numberFromStooq(value) {
  return Number(String(value ?? "").replace(/\s+/gu, "").replace(/,/gu, ""));
}

function sanitizePositiveBars(value) {
  return Array.isArray(value) ? value.filter(isPositiveOhlcBar) : [];
}

function isPositiveOhlcBar(bar) {
  return (
    [bar.open, bar.high, bar.low, bar.close].every((value) => Number.isFinite(Number(value)) && Number(value) > 0) &&
    Number(bar.high) >= Math.max(Number(bar.open), Number(bar.close)) &&
    Number(bar.low) <= Math.min(Number(bar.open), Number(bar.close))
  );
}

function safeFilePart(value) {
  return String(value).replace(/[^A-Za-z0-9._-]+/g, "_");
}

function yyyymmdd(ms) {
  const date = new Date(ms);
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  return `${year}${month}${day}`;
}

function parseCoinMarketCapOhlcv(payload, convert) {
  const data = payload?.data;
  const assets = Array.isArray(data) ? data : [data];
  const bars = [];
  for (const asset of assets) {
    const quotes = Array.isArray(asset?.quotes) ? asset.quotes : [];
    for (const row of quotes) {
      const quote = row?.quote?.[convert] ?? row?.quote?.[convert.toUpperCase()] ?? row?.quote?.USD;
      if (!quote) continue;
      const timestamp = row.time_open ?? row.time_close ?? quote.timestamp ?? row.timestamp;
      const bar = {
        timestamp: normalizeTimestamp(timestamp),
        open: Number(quote.open),
        high: Number(quote.high),
        low: Number(quote.low),
        close: Number(quote.close),
        volume: Number(quote.volume ?? 0),
      };
      if ([bar.open, bar.high, bar.low, bar.close].every(Number.isFinite)) bars.push(bar);
    }
  }
  return bars.sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
}

function shouldUseSyntheticUsdHistory(symbol, startMs) {
  if (symbol.endsWith("USD") && !symbol.endsWith("USDT") && !symbol.endsWith("USDC")) return symbol !== "BTCUSD";
  if (!symbol.endsWith("USDT") || symbol === "BTCUSDT") return false;
  return startMs < Date.UTC(2019, 2, 21);
}

function parseCsvLine(line) {
  const values = [];
  let current = "";
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (char === "\"") {
      quoted = !quoted;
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

function normalizeTimestamp(value) {
  const cleaned = String(value ?? "").replace(/^"|"$/g, "").trim();
  if (!cleaned) return new Date(0).toISOString();
  const isoLike = cleaned.includes("T") ? cleaned : cleaned.replace(" ", "T");
  const date = new Date(isoLike.endsWith("Z") ? isoLike : `${isoLike}Z`);
  return Number.isNaN(date.getTime()) ? cleaned : date.toISOString();
}

function number(value) {
  const parsed = Number(String(value ?? "").replace(/,/g, ""));
  if (!Number.isFinite(parsed)) throw new Error(`Invalid number in CSV: ${value}`);
  return parsed;
}

function round(value) {
  return Math.round(value * 100) / 100;
}
