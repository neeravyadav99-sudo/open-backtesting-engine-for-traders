const els = {
  status: document.querySelector("#status"),
  pineSource: document.querySelector("#pineSource"),
  source: document.querySelector("#source"),
  strategyName: document.querySelector("#strategyName"),
  symbol: document.querySelector("#symbol"),
  interval: document.querySelector("#interval"),
  limit: document.querySelector("#limit"),
  convert: document.querySelector("#convert"),
  apiKey: document.querySelector("#apiKey"),
  from: document.querySelector("#from"),
  to: document.querySelector("#to"),
  toLatestNow: document.querySelector("#toLatestNow"),
  csvFile: document.querySelector("#csvFile"),
  csvFileBtn: document.querySelector("#csvFileBtn"),
  csvFileInfo: document.querySelector("#csvFileInfo"),
  csvText: document.querySelector("#csvText"),
  capital: document.querySelector("#capital"),
  commission: document.querySelector("#commission"),
  slippage: document.querySelector("#slippage"),
  tickSize: document.querySelector("#tickSize"),
  quantityStep: document.querySelector("#quantityStep"),
  pointValue: document.querySelector("#pointValue"),
  qtyPct: document.querySelector("#qtyPct"),
  limitFillTicks: document.querySelector("#limitFillTicks"),
  riskFreeRate: document.querySelector("#riskFreeRate"),
  useBarMagnifier: document.querySelector("#useBarMagnifier"),
  barMagnifierLowerTimeframe: document.querySelector("#barMagnifierLowerTimeframe"),
  refreshTradingViewData: document.querySelector("#refreshTradingViewData"),
  includeRealtimeCandle: document.querySelector("#includeRealtimeCandle"),
  marginSimulationEnabled: document.querySelector("#marginSimulationEnabled"),
  marginLongPct: document.querySelector("#marginLongPct"),
  marginShortPct: document.querySelector("#marginShortPct"),
  walkForward: document.querySelector("#walkForward"),
  trainRatio: document.querySelector("#trainRatio"),
  minTrades: document.querySelector("#minTrades"),
  runBtn: document.querySelector("#runBtn"),
  optimizeBtn: document.querySelector("#optimizeBtn"),
  analyzeBtn: document.querySelector("#analyzeBtn"),
  analysis: document.querySelector("#analysis"),
  metrics: document.querySelector("#metrics"),
  trades: document.querySelector("#trades"),
  chart: document.querySelector("#equityChart"),
  chartMeta: document.querySelector("#chartMeta"),
  downloadSource: document.querySelector("#downloadSource"),
  downloadMarket: document.querySelector("#downloadMarket"),
  downloadSymbol: document.querySelector("#downloadSymbol"),
  downloadInterval: document.querySelector("#downloadInterval"),
  downloadRangeMode: document.querySelector("#downloadRangeMode"),
  downloadYears: document.querySelector("#downloadYears"),
  downloadDays: document.querySelector("#downloadDays"),
  downloadFrom: document.querySelector("#downloadFrom"),
  downloadTo: document.querySelector("#downloadTo"),
  downloadFormat: document.querySelector("#downloadFormat"),
  downloadLimit: document.querySelector("#downloadLimit"),
  downloadChartBtn: document.querySelector("#downloadChartBtn"),
  copyMainChartBtn: document.querySelector("#copyMainChartBtn"),
  downloadInfo: document.querySelector("#downloadInfo"),
};

document.querySelectorAll(".tab").forEach((button) => {
  button.addEventListener("click", () => {
    setActiveMode(button.dataset.mode);
    const mode = button.dataset.mode;
    if (mode === "preset") {
      els.strategyName.value = "preset:metal-trend-flow";
      applyStrategyDefaults();
    }
    if (mode === "pine") {
      els.strategyName.value = "pine:auto";
      applyPineSettings();
    }
    if (mode === "csv") els.source.value = "csv";
  });
});

els.strategyName.addEventListener("change", () => {
  if (els.strategyName.value === "pine:auto") {
    setActiveMode("pine");
    applyPineSettings();
  } else {
    setActiveMode("preset");
    applyStrategyDefaults();
  }
});

els.pineSource.addEventListener("change", activatePineFromTextarea);
els.pineSource.addEventListener("input", activatePineFromTextarea);
els.csvFileBtn.addEventListener("click", () => els.csvFile.click());
els.csvFile.addEventListener("change", loadCsvFile);

els.runBtn.addEventListener("click", async () => {
  await withStatus("Running", async () => {
    const result = await postJson("/api/backtest", requestBody());
    renderResult(result);
    const dataDetails = result.dataInfo ? formatDataInfo(result.dataInfo) : dataNotice();
    const parityDetails = formatParityDiagnostics(result.tradingViewParity, result);
    const magnifierDetails = formatBarMagnifierNotice(result);
    const marginDetails = formatMarginNotice(result, extractPineSettings(els.pineSource.value));
    const outputDetails = formatResultOutput(result.resultOutput);
    els.analysis.textContent =
      `${dataDetails}${parityDetails}${magnifierDetails}${marginDetails}${openPositionNotice(result)}${outputDetails}`.trim();
  });
});

els.optimizeBtn.addEventListener("click", async () => {
  await withStatus("Optimizing", async () => {
    const result = await postJson("/api/optimize", requestBody());
    const best = result.bestByNetProfit?.result?.metrics ?? result.bestByNetProfit?.metrics;
    const robust = result.bestByRobustScore
      ? {
          params: result.bestByRobustScore.params,
          robustScore: result.bestByRobustScore.robustScore,
          full: result.bestByRobustScore.result?.metrics ?? result.bestByRobustScore.metrics,
          test: result.bestByRobustScore.testResult?.metrics ?? result.bestByRobustScore.testMetrics,
        }
      : null;
    els.analysis.textContent = JSON.stringify({
      totalRuns: result.totalRuns,
      validation: result.validation,
      bestByNetProfit: best,
      bestByRobustScore: robust,
      topRuns: (result.runs ?? []).slice(0, 10),
    }, null, 2);
  });
});

els.analyzeBtn.addEventListener("click", async () => {
  await withStatus("Analyzing", async () => {
    const result = await postJson("/api/analyze-pine", { pineSource: els.pineSource.value });
    els.analysis.textContent = JSON.stringify(result, null, 2);
  });
});

for (const input of [els.from, els.to, els.interval]) {
  input.addEventListener("change", syncBarsFromDateRange);
  input.addEventListener("input", syncBarsFromDateRange);
}

for (const input of [els.downloadRangeMode, els.downloadYears, els.downloadDays]) {
  input.addEventListener("change", syncDownloadRange);
  input.addEventListener("input", syncDownloadRange);
}

for (const input of [els.downloadFrom, els.downloadTo]) {
  input.addEventListener("change", useCustomDownloadDates);
  input.addEventListener("input", useCustomDownloadDates);
}

for (const input of [els.downloadInterval]) {
  input.addEventListener("change", syncDownloadLimit);
  input.addEventListener("input", syncDownloadLimit);
}

els.downloadMarket.addEventListener("change", applyDownloadMarketDefaults);

els.copyMainChartBtn.addEventListener("click", () => {
  els.downloadSource.value = els.source.value;
  els.downloadSymbol.value = els.symbol.value;
  els.downloadInterval.value = normalizeIntervalAlias(els.interval.value);
  els.downloadFrom.value = els.from.value;
  els.downloadTo.value = els.to.value;
  els.downloadRangeMode.value = els.from.value && els.to.value ? "custom" : "years";
  syncDownloadRange();
});

els.downloadChartBtn.addEventListener("click", async () => {
  await withStatus("Downloading", async () => {
    const result = await postJson("/api/chart-data", chartDownloadBody());
    const format = els.downloadFormat.value;
    const payload = format === "json"
      ? JSON.stringify({ dataInfo: result.dataInfo, bars: result.bars }, null, 2)
      : chartBarsToCsv(result.bars);
    const filename = chartDataFilename(result.dataInfo, format);
    downloadBlob(filename, payload, format === "json" ? "application/json" : "text/csv");
    els.downloadInfo.innerHTML = chartDownloadInfoHtml(result);
    els.analysis.textContent = chartDownloadSummary(result);
  });
});

function requestBody() {
  syncBarsFromDateRange();
  const selectedStrategyName = els.strategyName.value;
  const pineSettings = selectedStrategyName === "pine:auto" ? extractPineSettings(els.pineSource.value) : {};
  return {
    pineSource: els.pineSource.value,
    source: els.source.value,
    strategyName: selectedStrategyName,
    strategyOrigin: selectedStrategyName === "pine:auto" ? "ai" : "manual",
    aiSafeMode: selectedStrategyName === "pine:auto",
    symbol: els.symbol.value,
    interval: els.interval.value,
    limit: Number(els.limit.value),
    convert: els.convert.value || "USD",
    apiKey: els.apiKey.value || undefined,
    from: els.from.value || undefined,
    to: els.toLatestNow.checked && els.source.value === "tradingview" ? "now" : (els.to.value || undefined),
    csvText: els.source.value === "csv" ? els.csvText.value : "",
    capital: pineSettings.capital ?? Number(els.capital.value),
    commission: pineSettings.commission ?? Number(els.commission.value),
    slippageTicks: Number(els.slippage.value),
    tickSize: els.tickSize.value === "" ? undefined : Number(els.tickSize.value),
    quantityStep: els.quantityStep.value === "" ? undefined : Number(els.quantityStep.value),
    pointValue: Number(els.pointValue.value),
    qtyPct: pineSettings.qtyPct ?? Number(els.qtyPct.value),
    backtestFillLimitsAssumptionTicks: Number(els.limitFillTicks.value),
    riskFreeRateAnnualPct: Number(els.riskFreeRate.value),
    useBarMagnifier: els.useBarMagnifier.value === "true",
    barMagnifierLowerTimeframe: els.barMagnifierLowerTimeframe.value || undefined,
    refreshTradingViewData: els.refreshTradingViewData.value === "true",
    includeRealtimeCandle: els.includeRealtimeCandle.value === "true",
    marginSimulationEnabled: els.marginSimulationEnabled.value === "true",
    marginLongPct: pineSettings.marginLongPct ?? Number(els.marginLongPct.value),
    marginShortPct: pineSettings.marginShortPct ?? Number(els.marginShortPct.value),
    walkForward: els.walkForward.value === "true",
    trainRatio: Number(els.trainRatio.value) / 100,
    minTrades: Number(els.minTrades.value),
  };
}

function activeMode() {
  return document.querySelector(".tab.active")?.dataset.mode ?? "pine";
}

function setActiveMode(mode) {
  document.querySelectorAll(".tab").forEach((tab) => tab.classList.toggle("active", tab.dataset.mode === mode));
}

function activatePineFromTextarea() {
  setActiveMode("pine");
  if (els.strategyName.value !== "pine:auto") els.strategyName.value = "pine:auto";
  applyPineSettings();
}

async function loadCsvFile() {
  const file = els.csvFile.files?.[0];
  if (!file) return;
  await withStatus("Loading CSV", async () => {
    const text = await file.text();
    if (!text.trim()) throw new Error("Selected CSV file empty hai.");
    els.csvText.value = text;
    els.source.value = "csv";
    setActiveMode("csv");
    const rows = Math.max(0, text.split(/\r?\n/).filter((line) => line.trim()).length - 1);
    els.csvFileInfo.textContent = `${file.name} loaded (${rows.toLocaleString("en-US")} rows)`;
    els.analysis.textContent = `CSV loaded: ${file.name}\nRows: ${rows}\nRun Backtest dabao to use this file data.`;
  });
}

function chartDownloadBody() {
  syncDownloadRange();
  return {
    source: els.downloadSource.value,
    symbol: els.downloadSymbol.value,
    interval: els.downloadInterval.value,
    limit: Number(els.downloadLimit.value),
    from: els.downloadFrom.value || undefined,
    to: els.downloadTo.value || undefined,
    marketType: els.downloadMarket.value,
    convert: els.convert.value || "USD",
    apiKey: els.apiKey.value || undefined,
    csvText: els.downloadSource.value === "csv" ? els.csvText.value : "",
  };
}

function applyStrategyDefaults() {
  const defaults = {
    "preset:hull-suite": { capital: 100000, commission: 0, qtyPct: 100 },
    "preset:gaussian-channel-1h-ls-v1": { capital: 1000, commission: 0.001, qtyPct: 100 },
    "preset:intraday-crypto-trend-runner-v1": { capital: 1000, commission: 0.001, qtyPct: 100 },
    "preset:metal-trend-flow": { capital: 1000, commission: 0.001, qtyPct: 100 },
    "preset:gaussian-channel": { capital: 1000, commission: 0.001, qtyPct: 100 },
  }[els.strategyName.value];
  if (!defaults) return;
  els.capital.value = String(defaults.capital);
  els.commission.value = String(defaults.commission);
  els.qtyPct.value = String(defaults.qtyPct);
}

function applyPineSettings() {
  const settings = extractPineSettings(els.pineSource.value);
  if (settings.capital !== undefined) els.capital.value = String(settings.capital);
  if (settings.commission !== undefined) els.commission.value = String(settings.commission);
  if (settings.qtyPct !== undefined) els.qtyPct.value = String(settings.qtyPct);
  if (settings.marginLongPct !== undefined) els.marginLongPct.value = String(settings.marginLongPct);
  if (settings.marginShortPct !== undefined) els.marginShortPct.value = String(settings.marginShortPct);
}

function extractPineSettings(source) {
  const settings = {};
  const pineVersion = detectPineVersion(source);
  const initialCapital = namedNumber(source, "initial_capital");
  const commissionValue = namedNumber(source, "commission_value");
  const defaultQtyValue = namedNumber(source, "default_qty_value");
  const marginLongPct = namedNumber(source, "margin_long");
  const marginShortPct = namedNumber(source, "margin_short");
  if (Number.isFinite(initialCapital)) settings.capital = initialCapital;
  if (Number.isFinite(commissionValue)) settings.commission = commissionValue / 100;
  if (Number.isFinite(defaultQtyValue)) settings.qtyPct = defaultQtyValue;
  if (Number.isFinite(marginLongPct)) settings.marginLongPct = marginLongPct;
  if (Number.isFinite(marginShortPct)) settings.marginShortPct = marginShortPct;
  settings.hasMarginSettings = Number.isFinite(marginLongPct) || Number.isFinite(marginShortPct);
  settings.pineVersion = pineVersion;
  settings.pineVersionWarning = pineVersionWarning(pineVersion);
  return settings;
}

function detectPineVersion(source) {
  const match = String(source ?? "").match(/^\s*\/\/\s*@version\s*=\s*(\d+)\b/im);
  if (!match) return null;
  const version = Number(match[1]);
  return Number.isInteger(version) ? version : null;
}

function pineVersionWarning(version) {
  const latest = 6;
  if (version === latest) return null;
  if (version === null || version === undefined) {
    return `Pine version header missing. Add //@version=${latest} as the first line to avoid TradingView's unavailable-feature/accuracy warning.`;
  }
  if (version < latest) {
    return `Pine source uses //@version=${version}. Upgrade the first line to //@version=${latest} to avoid TradingView's unavailable-feature/accuracy warning.`;
  }
  return `Pine source uses //@version=${version}, newer than this engine's validated Pine version ${latest}; verify TradingView parity before trusting results.`;
}

function namedNumber(source, name) {
  const pattern = new RegExp(`\\b${name}\\s*=\\s*([0-9][0-9_]*(?:\\.[0-9_]+)?)`, "i");
  const match = pattern.exec(String(source ?? ""));
  if (!match) return undefined;
  const value = Number(match[1].replace(/_/g, ""));
  return Number.isFinite(value) ? value : undefined;
}

function dataNotice() {
  if (els.source.value === "sample") {
    return "Notice: ye synthetic sample candles hain, real BTC history nahi. TradingView comparison ke liye Data Source = Binance ya CSV use karo.";
  }
  if (els.source.value === "binance") {
    return "Data: Binance candles. USD symbols like ZECUSD use synthetic ZECBTC * BTCUSDT history when direct USDT history is missing.";
  }
  if (els.source.value === "cryptocompare") {
    return "Data: CryptoCompare OHLCV candles. Free endpoint usually works without an API key; add one if their rate limit blocks you.";
  }
  if (els.source.value === "tradingview") {
    return "Data: TradingView candles. SILVER/XAGUSD use TVC:SILVER first, GOLD/XAUUSD use Capital.com first. Exact TradingView match ke liye chart ka full symbol paste karo.";
  }
  if (els.source.value === "stooq") {
    return "Data: Stooq spot-metal daily candles. Metals aliases: GOLD/XAUUSD use XAUUSD, SILVER/XAGUSD use XAGUSD.";
  }
  if (els.source.value === "yahoo") {
    return "Data: Yahoo Finance candles. Metals aliases: GOLD/XAUUSD use GC=F, SILVER/XAGUSD use SI=F. TradingView parity ke liye same TV symbol ka CSV best hai.";
  }
  if (els.source.value === "coinmarketcap") {
    return "Data: CoinMarketCap Pro OHLCV candles. Is source ke liye API key required hai.";
  }
  return "Data: pasted CSV candles.";
}

function formatDataInfo(info) {
  const first = info.first ? info.first.slice(0, 10) : "n/a";
  const last = info.last ? info.last.slice(0, 10) : "n/a";
  const synthetic = info.syntheticBars > 0 ? `, synthetic bars: ${info.syntheticBars}` : "";
  const warning = info.warning ? `\nWarning: ${info.warning}` : "";
  const freshness = formatFreshnessInfo(info);
  const source = info.resolvedSource && info.resolvedSource !== info.requestedSource
    ? `${info.requestedSource} -> ${info.resolvedSource}`
    : info.resolvedSource ?? info.requestedSource ?? "unknown";
  const symbol = info.resolvedSymbol ? `, symbol: ${info.resolvedSymbol}` : "";
  return `Actual data: ${source}${symbol}, ${info.bars} bars, ${first} to ${last}${synthetic}.${freshness}${warning}`;
}

function formatFreshnessInfo(info = {}) {
  if (!info.dataFreshnessMode && !info.actualLastCandleTimestamp) return "";
  const age = info.actualLastCandleAgeSeconds === null || info.actualLastCandleAgeSeconds === undefined
    ? "n/a"
    : `${info.actualLastCandleAgeSeconds}s`;
  const realtime = info.includesRealtimeCandle ? "includes realtime/in-progress candle" : "confirmed-only/no realtime candle";
  const cache = info.cacheRefreshed ? "cache refreshed" : info.cacheUsed ? "cache used" : "cache n/a";
  const stale = info.dataStaleWarning ? `\nData stale warning: ${info.dataStaleWarning}` : "";
  const rt = info.realtimeCandleWarning ? `\nRealtime note: ${info.realtimeCandleWarning}` : "";
  const fallback = info.intervalFallbackWarning ? `\nTimeframe warning: ${info.intervalFallbackWarning}` : "";
  const effective = info.effectiveToTimestamp ? `, effectiveTo=${info.effectiveToTimestamp}` : "";
  const reason = info.toResolutionReason ? `\nTo resolution: ${info.toResolutionReason}` : "";
  return `\nFreshness: ${info.dataFreshnessMode ?? "n/a"}, last=${info.actualLastCandleTimestamp ?? info.last ?? "n/a"}, age=${age}${effective}, ${realtime}, ${cache}.${reason}${stale}${rt}${fallback}`;
}

function formatParityDiagnostics(diagnostics, result = {}) {
  if (!diagnostics) return "";
  const sourceSymbol = diagnostics.sourceSymbol
    ?? diagnostics.resolvedSymbol
    ?? result.dataInfo?.resolvedSymbol
    ?? result.symbol
    ?? "n/a";
  const marketOrderFill = diagnostics.marketOrderFill
    ?? diagnostics.marketOrderFillMode
    ?? result.config?.marketOrderFill
    ?? (result.config?.processOrdersOnClose ? "close" : "next_open");
  const slippageTicks = diagnostics.slippageTicks ?? result.config?.slippageTicks ?? 0;
  const tickSize = diagnostics.tickSize ?? result.config?.tickSize ?? 0;
  const quantityStep = result.runFingerprint?.quantityStep ?? result.config?.quantityStep ?? "n/a";
  const pointValue = result.runFingerprint?.pointValue ?? result.config?.pointValue ?? 1;
  const certificationStatus = result.runFingerprint?.certificationStatus ?? result.certificationStatus ?? "UNVERIFIED";
  const certificationProfile = result.runFingerprint?.certificationProfile ?? "none";
  const limitFillTicks = diagnostics.backtestFillLimitsAssumptionTicks
    ?? diagnostics.backtestFillLimitsAssumption
    ?? result.config?.backtestFillLimitsAssumptionTicks
    ?? 0;
  const warnings = Array.isArray(diagnostics.warnings) && diagnostics.warnings.length > 0
    ? `\nParity warnings: ${diagnostics.warnings.join(" ")}`
    : "";
  return `\nTradingView parity: status=${certificationStatus}, profile=${certificationProfile}, symbol=${sourceSymbol}, fill=${marketOrderFill}, slippage=${slippageTicks} ticks, tickSize=${tickSize}, quantityStep=${quantityStep}, pointValue=${pointValue}, limitFill=${limitFillTicks} ticks.${warnings}`;
}

function formatMarginNotice(result, pineSettings = {}) {
  const enabled = result.tradingViewParity?.marginSimulationEnabled === true || result.config?.marginSimulationEnabled === true;
  const mode = result.tradingViewParity?.marginMode ?? result.marginMode ?? (enabled ? "basic" : "off");
  const longPct = result.tradingViewParity?.marginLongPct ?? result.config?.marginLongPct ?? 100;
  const shortPct = result.tradingViewParity?.marginShortPct ?? result.config?.marginShortPct ?? 100;
  const calls = result.tradingViewParity?.marginCallCount ?? result.marginCallCount ?? result.metrics?.marginCallCount ?? 0;
  const detected = pineSettings.hasMarginSettings && !enabled
    ? "\nPine margin settings detected but Margin Simulation is Off."
    : "";
  return `\nMargin simulation: ${mode}, long=${longPct}%, short=${shortPct}%, marginCalls=${calls}.${detected}`;
}

function formatBarMagnifierNotice(result = {}) {
  const diagnostics = result.tradingViewParity ?? {};
  const mode = diagnostics.barMagnifierMode ?? result.barMagnifierMode ?? "off";
  const lowerTf = diagnostics.barMagnifierLowerTimeframe ?? result.barMagnifierLowerTimeframe ?? "n/a";
  const coverage = diagnostics.barMagnifierCoveragePct ?? result.barMagnifierCoveragePct;
  const fallback = diagnostics.barMagnifierFallbackBars ?? result.barMagnifierFallbackBars ?? 0;
  const loaded = diagnostics.barMagnifierLowerTfCandlesLoaded ?? result.barMagnifierLowerTfCandlesLoaded;
  const loadedFrom = diagnostics.barMagnifierLowerTfLoadedFrom ?? result.barMagnifierLowerTfLoadedFrom;
  const loadedTo = diagnostics.barMagnifierLowerTfLoadedTo ?? result.barMagnifierLowerTfLoadedTo;
  const expected = diagnostics.barMagnifierLowerTfExpectedBarsApprox ?? diagnostics.barMagnifierExpectedLowerTfCandlesApprox ?? result.barMagnifierLowerTfExpectedBarsApprox ?? result.barMagnifierExpectedLowerTfCandlesApprox;
  const startGap = diagnostics.barMagnifierLowerTfStartGapDays ?? result.barMagnifierLowerTfStartGapDays;
  const startGapReason = diagnostics.barMagnifierLowerTfStartGapReason ?? result.barMagnifierLowerTfStartGapReason;
  if (mode === "off") return "\nBar Magnifier: off.";
  const coverageText = coverage === null || coverage === undefined ? "n/a" : `${fixed(coverage, 2)}%`;
  const loadedText = loaded === null || loaded === undefined ? "" : `, lowerCandles=${loaded}`;
  const expectedText = expected === null || expected === undefined ? "" : `/${expected} expected`;
  const gapText = startGap === null || startGap === undefined ? "" : `, startGap=${fixed(startGap, 2)}d`;
  const rangeText = loadedFrom && loadedTo ? `, loaded=${chartDate(loadedFrom)} to ${chartDate(loadedTo)}` : "";
  const reasonText = startGapReason ? `\nBar Magnifier detail: ${startGapReason}` : "";
  return `\nBar Magnifier: ${mode}, lowerTf=${lowerTf}, coverage=${coverageText}, fallbackBars=${fallback}${loadedText}${expectedText}${gapText}${rangeText}.${reasonText}`;
}

function openPositionNotice(result) {
  if (!result.openPosition) return "";
  const open = result.openPosition;
  return `\nOpen position: ${open.side} from ${chartDate(open.entryTime)} @ ${fixed(open.entryPrice, 2)}, unrealized PnL ${money(open.unrealizedPnl)}.`;
}

function formatResultOutput(output) {
  if (!output) return "\nSaved canonical run: results/runs/<timestamp>/\nLatest alias: results/latest/";
  const latest = output.latestUpdated
    ? `\nLatest alias updated: ${output.latestDir}`
    : output.latestWarning
      ? `\nLatest alias warning: ${output.latestWarning.message || output.latestWarning.likelyCause}\nAdvice: ${output.latestWarning.advice}`
      : "";
  return `\nSaved canonical run: ${output.canonicalDir}${latest}`;
}

async function postJson(url, body) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const text = await response.text();
  let json = {};
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    throw new Error(text || `HTTP ${response.status}`);
  }
  if (!response.ok || json.error) {
    const detail = json.writeFailure
      ? `\n\nWrite detail: ${JSON.stringify(json.writeFailure, null, 2)}`
      : "";
    throw new Error(`${json.error ?? `HTTP ${response.status}`}${detail}`);
  }
  return json;
}

async function withStatus(label, fn) {
  els.status.innerHTML = `<span class="pulse" aria-hidden="true"></span><strong>${escapeHtml(label).toUpperCase()}</strong><small>WORK server</small>`;
  els.status.classList.remove("error", "done");
  els.analysis.classList.remove("error");
  try {
    await fn();
    els.status.innerHTML = '<span class="pulse" aria-hidden="true"></span><strong>BACKTEST COMPLETED</strong><small>Run finished</small>';
    els.status.classList.add("done");
  } catch (error) {
    els.status.innerHTML = '<span class="pulse" aria-hidden="true"></span><strong>ERROR</strong><small>Check details</small>';
    els.status.classList.add("error");
    els.analysis.classList.add("error");
    els.analysis.textContent = friendlyError(error);
  }
}

function renderResult(result = {}) {
  result = result ?? {};
  const m = result.metrics ?? {};
  const trades = Array.isArray(result.trades) ? result.trades : [];
  const equityCurve = Array.isArray(result.equityCurve) ? result.equityCurve : [];
  const tradeCount = Number.isFinite(Number(m.tradeCount)) ? Number(m.tradeCount) : trades.length;
  const winningTrades = Number.isFinite(Number(m.winningTrades)) ? Number(m.winningTrades) : null;
  const winRateValue = `${percentOrNA(m.winRatePct)} ${winningTrades === null ? "N/A" : winningTrades}/${tradeCount}`;
  const values = [
    ["Net Profit", money(m.netProfit), metricClass(m.netProfit)],
    ["Return", percentOrNA(m.totalReturnPct), metricClass(m.totalReturnPct)],
    ["Buy & Hold", percentOrNA(m.buyHoldReturnPct), metricClass(m.buyHoldReturnPct)],
    ["Max DD", percentOrNA(m.maxDrawdownPct), Number.isFinite(Number(m.maxDrawdownPct)) ? "bad" : ""],
    ["Win Rate", winRateValue, ""],
    ["Profit Factor", fixed(m.profitFactor, 3), ""],
    ["Trades", String(tradeCount), ""],
    ["Sharpe", fixed(m.sharpeRatio, 2), ""],
    ["Bar Mag", result.barMagnifierMode ?? result.tradingViewParity?.barMagnifierMode ?? "off", ""],
    ["Margin Calls", String(m.marginCallCount ?? result.marginCallCount ?? 0), ""],
    ["End Equity", money(m.endEquity), ""],
    ["Open P&L", money(m.openPnl ?? 0), metricClass(m.openPnl ?? 0)],
    ["Account Equity", money(m.accountEquity ?? m.endEquity), ""],
  ];
  els.metrics.innerHTML = values
    .map(([label, value, cls]) => `<div class="metric" data-code="${metricCode(label)}"><span>${escapeHtml(label)}</span><strong class="${escapeHtml(cls)}">${escapeHtml(value)}</strong></div>`)
    .join("");
  els.trades.innerHTML = trades
    .map((trade, index) => ({ trade, tradeNumber: index + 1 }))
    .reverse()
    .map(({ trade, tradeNumber }) => {
      const row = trade ?? {};
      const netPnl = Number(row.netPnl);
      const netPnlClass = Number.isFinite(netPnl) ? (netPnl >= 0 ? "good" : "bad") : "";
      return `<tr>
      <td>${escapeHtml(tradeNumber)}</td>
      <td>${escapeHtml(chartDate(row.entryTime))}</td>
      <td>${escapeHtml(chartDate(row.exitTime))}</td>
      <td>${escapeHtml(row.side ?? "N/A")}</td>
      <td>${escapeHtml(fixed(row.entryPrice, 2))}</td>
      <td>${escapeHtml(fixed(row.exitPrice, 2))}</td>
      <td class="${escapeHtml(netPnlClass)}">${escapeHtml(fixed(row.netPnl, 2))}</td>
      <td>${escapeHtml(percentOrNA(row.pnlPct))}</td>
      <td>${escapeHtml(row.exitReason ?? "N/A")}</td>
    </tr>`;
    })
    .join("");
  els.chartMeta.innerHTML = chartMetaHtml(result);
  drawEquity(equityCurve);
}

function metricCode(label) {
  return String(label)
    .split(/\s+/)
    .map((part) => part[0] ?? "")
    .join("")
    .slice(0, 2)
    .toUpperCase();
}

function chartMetaHtml(result) {
  const strategy = escapeHtml(result.strategyName ?? "Strategy");
  const sourceHtml = chartDataLabelHtml(result.dataInfo);
  const symbol = escapeHtml(result.symbol ?? "");
  return `${strategy} / ${sourceHtml} / ${symbol}`;
}

function chartDataLabelHtml(info) {
  if (!info) return escapeHtml(dataSourceLabel(els.source.value));
  const source = String(info.resolvedSource ?? info.requestedSource ?? els.source.value ?? "unknown").toLowerCase();
  const symbol = info.resolvedSymbol || info.requestedSymbol || "";
  if (source === "tradingview" || source === "tv") {
    const label = tradingViewLabel(symbol);
    const url = tradingViewUrl(symbol);
    if (url) {
      return `<a class="tvLink" href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer" title="Open ${escapeHtml(symbol)} on TradingView">${escapeHtml(label)}</a>`;
    }
    return escapeHtml(label);
  }
  return escapeHtml(`${dataSourceLabel(source)}${symbol ? `: ${symbol}` : ""}`);
}

function chartDataLabel(info) {
  if (!info) return dataSourceLabel(els.source.value);
  const source = String(info.resolvedSource ?? info.requestedSource ?? els.source.value ?? "unknown").toLowerCase();
  const symbol = info.resolvedSymbol || info.requestedSymbol || "";
  if (source === "tradingview" || source === "tv") return tradingViewLabel(symbol);
  return `${dataSourceLabel(source)}${symbol ? `: ${symbol}` : ""}`;
}

function tradingViewLabel(symbol) {
  const value = String(symbol || "").trim();
  const upper = value.toUpperCase();
  if (!value) return "TradingView";
  if (upper.startsWith("OANDA:")) return `OANDA: ${value}`;
  if (upper.startsWith("CRYPTO:")) return `TV Crypto Index: ${value}`;
  if (upper.startsWith("COINBASE:")) return `Coinbase: ${value}`;
  if (upper.startsWith("BITSTAMP:")) return `Bitstamp: ${value}`;
  if (upper.startsWith("BINANCE:")) return `Binance Spot: ${value}`;
  if (upper.startsWith("TVC:")) return `TVC Index: ${value}`;
  if (upper.startsWith("CAPITALCOM:")) return `Capital.com: ${value}`;
  return `TradingView: ${value}`;
}

function tradingViewUrl(symbol) {
  const value = String(symbol || "").trim().toUpperCase();
  if (!value || !value.includes(":")) return "";
  return `https://www.tradingview.com/chart/?symbol=${encodeURIComponent(value)}`;
}

function dataSourceLabel(source) {
  const value = String(source ?? "").toLowerCase();
  const labels = {
    sample: "Sample",
    binance: "Binance",
    cryptocompare: "CryptoCompare",
    tradingview: "TradingView",
    tv: "TradingView",
    stooq: "Stooq",
    yahoo: "Yahoo Finance",
    yf: "Yahoo Finance",
    "yahoo-finance": "Yahoo Finance",
    coinmarketcap: "CoinMarketCap",
    cmc: "CoinMarketCap",
    csv: "CSV",
  };
  return labels[value] ?? source ?? "Unknown";
}

function applyDownloadMarketDefaults() {
  const presets = {
    "tv-index": { source: "tradingview", symbol: "CRYPTO:BTCUSD" },
    "binance-spot": { source: "binance", symbol: "BTCUSDT" },
    "crypto-spot": { source: "tradingview", symbol: "BINANCE:BTCUSDT" },
    "metal-spot": { source: "tradingview", symbol: "OANDA:XAUUSD" },
    futures: { source: "yahoo", symbol: "GC=F" },
  };
  const preset = presets[els.downloadMarket.value];
  if (!preset) return;
  els.downloadSource.value = preset.source;
  els.downloadSymbol.value = preset.symbol;
}

function syncDownloadRange() {
  const today = inputDate(new Date());
  if (!els.downloadTo.value) els.downloadTo.value = today;

  if (els.downloadRangeMode.value === "years") {
    const years = Math.min(Math.max(Number(els.downloadYears.value) || 1, 1), 30);
    const end = parseInputDate(els.downloadTo.value) ?? new Date();
    const start = new Date(Date.UTC(end.getUTCFullYear() - years, end.getUTCMonth(), end.getUTCDate()));
    els.downloadFrom.value = inputDate(start);
  }

  if (els.downloadRangeMode.value === "days") {
    const days = Math.min(Math.max(Number(els.downloadDays.value) || 1, 1), 20000);
    const end = parseInputDate(els.downloadTo.value) ?? new Date();
    const start = new Date(end.getTime() - (days - 1) * 86_400_000);
    els.downloadFrom.value = inputDate(start);
  }

  syncDownloadLimit();
}

function useCustomDownloadDates() {
  els.downloadRangeMode.value = "custom";
  syncDownloadLimit();
}

function syncDownloadLimit() {
  const bars = barsForDateRange(els.downloadFrom.value, els.downloadTo.value, els.downloadInterval.value);
  if (bars !== null) els.downloadLimit.value = String(Math.min(Math.max(bars, 1), 20000));
}

function inputDate(date) {
  const local = new Date(date);
  const year = local.getFullYear();
  const month = String(local.getMonth() + 1).padStart(2, "0");
  const day = String(local.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function parseInputDate(value) {
  if (!value) return null;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) ? date : null;
}

function chartDownloadInfoHtml(result) {
  const info = result.dataInfo ?? {};
  const first = info.first ? info.first.slice(0, 10) : "n/a";
  const last = info.last ? info.last.slice(0, 10) : "n/a";
  const symbol = info.resolvedSymbol || info.requestedSymbol || els.downloadSymbol.value;
  const market = info.marketType || marketKindLabel(info);
  const source = info.resolvedSource || info.requestedSource || els.downloadSource.value;
  const warning = info.warning ? `<div class="downloadWarning">${escapeHtml(info.warning)}</div>` : "";
  return [
    `<div><strong>${escapeHtml(symbol)}</strong> <span>${escapeHtml(market)}</span></div>`,
    `<div>${escapeHtml(dataSourceLabel(source))} / ${escapeHtml(info.interval || els.downloadInterval.value)} / ${escapeHtml(String(info.bars ?? 0))} bars</div>`,
    `<div>${escapeHtml(first)} to ${escapeHtml(last)}</div>`,
    warning,
  ].join("");
}

function chartDownloadSummary(result) {
  const info = result.dataInfo ?? {};
  return JSON.stringify({
    downloaded: true,
    source: info.resolvedSource ?? info.requestedSource,
    symbol: info.resolvedSymbol ?? info.requestedSymbol,
    marketType: info.marketType ?? marketKindLabel(info),
    interval: info.interval,
    bars: info.bars,
    from: info.first,
    to: info.last,
    requestedFrom: info.requestedFrom,
    requestedTo: info.requestedTo,
    warning: info.warning,
  }, null, 2);
}

function marketKindLabel(info) {
  const source = String(info.resolvedSource ?? info.requestedSource ?? "").toLowerCase();
  const symbol = String(info.resolvedSymbol ?? info.requestedSymbol ?? "").toUpperCase();
  if (source === "binance") return "Binance Spot";
  if (source === "cryptocompare" || source === "coinmarketcap") return "Crypto Spot";
  if (source === "stooq") return "Spot Metals";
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
  return dataSourceLabel(source);
}

function chartBarsToCsv(bars) {
  const rows = [["time", "open", "high", "low", "close", "volume"]];
  for (const bar of bars ?? []) {
    rows.push([
      bar.timestamp,
      bar.open,
      bar.high,
      bar.low,
      bar.close,
      bar.volume ?? 0,
    ]);
  }
  return rows.map((row) => row.map(csvCell).join(",")).join("\n");
}

function csvCell(value) {
  const text = String(value ?? "");
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, "\"\"")}"` : text;
}

function chartDataFilename(info = {}, format = "csv") {
  const symbol = info.resolvedSymbol || info.requestedSymbol || els.downloadSymbol.value || "chart";
  const interval = info.interval || els.downloadInterval.value || "1d";
  const from = (info.first || els.downloadFrom.value || "start").slice(0, 10);
  const to = (info.last || els.downloadTo.value || "latest").slice(0, 10);
  return `${safeName(symbol)}_${safeName(interval)}_${from}_${to}.${format}`;
}

function safeName(value) {
  return String(value).replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^_+|_+$/g, "") || "chart";
}

function downloadBlob(filename, text, type) {
  const blob = new Blob([text], { type: `${type};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

function renderRuns(runs) {
  if (!els.runs) return;
  els.runs.innerHTML = runs
    .slice(0, 80)
    .map((run) => `<tr>
      <td class="params">${escapeHtml(JSON.stringify(run.params))}</td>
      <td class="${run.metrics.netProfit >= 0 ? "good" : "bad"}">${run.metrics.netProfit}</td>
      <td>${run.metrics.maxDrawdownPct}%</td>
      <td>${run.robustScore ?? `${run.metrics.winRatePct}%`}</td>
    </tr>`)
    .join("");
}

function drawEquity(points) {
  const canvas = els.chart;
  const ctx = canvas.getContext("2d");
  const width = canvas.width;
  const height = canvas.height;
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = "#081018";
  ctx.fillRect(0, 0, width, height);
  if (!points || points.length < 2) return;

  const pad = 34;
  const values = points.map((point) => point.equity);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;

  ctx.strokeStyle = "#263443";
  ctx.lineWidth = 1;
  for (let i = 0; i < 5; i += 1) {
    const y = pad + ((height - pad * 2) * i) / 4;
    ctx.beginPath();
    ctx.moveTo(pad, y);
    ctx.lineTo(width - pad, y);
    ctx.stroke();
  }

  ctx.strokeStyle = "#2dd4bf";
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  points.forEach((point, index) => {
    const x = pad + ((width - pad * 2) * index) / (points.length - 1);
    const y = height - pad - ((point.equity - min) / span) * (height - pad * 2);
    if (index === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.stroke();

  ctx.fillStyle = "#93a4b7";
  ctx.font = "12px Segoe UI, Arial";
  ctx.fillText(money(max), pad, 18);
  ctx.fillText(money(min), pad, height - 10);
}

function money(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return "N/A";
  return `$${number.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function percentOrNA(value, digits = 2) {
  if (value === null || value === undefined) return "N/A";
  const number = Number(value);
  return Number.isFinite(number) ? `${number.toFixed(digits)}%` : "N/A";
}

function metricClass(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return "";
  return number >= 0 ? "good" : "bad";
}

function fixed(value, digits) {
  const number = Number(value);
  return Number.isFinite(number) ? number.toFixed(digits) : "N/A";
}

function syncBarsFromDateRange() {
  const bars = barsForDateRange(els.from.value, els.to.value, els.interval.value);
  if (bars !== null) els.limit.value = String(bars);
}

function barsForDateRange(from, to, interval, { cap = true } = {}) {
  if (!from || !to) return null;
  const start = new Date(`${from}T00:00:00Z`).getTime();
  const end = new Date(`${to}T00:00:00Z`).getTime();
  const step = intervalMilliseconds(interval);
  if (![start, end, step].every(Number.isFinite) || end < start || step <= 0) return null;
  const bars = Math.floor((end - start) / step) + 1;
  return cap ? Math.min(Math.max(bars, 1), 20000) : Math.max(bars, 1);
}

function intervalMilliseconds(interval) {
  const raw = String(interval || "1d").trim();
  const normalized = normalizeIntervalAlias(raw);
  const match = /^(\d+)([mhdw])$/.exec(normalized);
  if (match) {
    const value = Number(match[1]);
    const unit = match[2];
    const units = { m: 60_000, h: 3_600_000, d: 86_400_000, w: 604_800_000 };
    return value * units[unit];
  }
  if (normalized === "1M") return 30 * 86_400_000;
  return 86_400_000;
}

function normalizeIntervalAlias(raw) {
  const value = String(raw || "1d").trim();
  if (value === "D") return "1d";
  if (value === "W") return "1w";
  if (value === "M") return "1M";
  if (value === "1M") return "1M";
  const normalized = value.toLowerCase().replace(/\s+/g, "");
  const match = /^(\d+)(minute|minutes|min|mins|m|hour|hours|hr|hrs|h|day|days|d|week|weeks|wk|w)$/.exec(normalized);
  if (!match) return normalized;
  const amount = match[1];
  const unit = match[2];
  if (["minute", "minutes", "min", "mins", "m"].includes(unit)) return `${amount}m`;
  if (["hour", "hours", "hr", "hrs", "h"].includes(unit)) return `${amount}h`;
  if (["day", "days", "d"].includes(unit)) return `${amount}d`;
  if (["week", "weeks", "wk", "w"].includes(unit)) return `${amount}w`;
  return normalized;
}

function chartDate(value) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return String(value).replace("T", " ").slice(0, 16);
  return date.toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "2-digit",
    timeZone: "UTC",
  });
}

function shortDate(value) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return String(value).replace("T", " ").slice(0, 16);
  return date.toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    "\"": "&quot;",
    "'": "&#39;",
  })[char]);
}

function friendlyError(error) {
  const message = error instanceof Error ? error.message : String(error);
  if (message.includes("CSV source selected")) {
    return `${message}\n\nQuick fix: Data Source ko Sample data kar do, ya Load CSV File se file select karo, ya CSV box me TradingView export paste karo.`;
  }
  if (message.includes("Request body too large")) {
    return `${message}\n\nQuick fix: CSV ko shorter date range me export karo ya 100MB se chhoti file load karo.`;
  }
  if (message.includes("Binance request failed")) {
    return `${message}\n\nQuick fix: symbol/timeframe check karo. Agar internet/API block hai toh abhi Sample data ya CSV use karo.`;
  }
  if (message.includes("CryptoCompare request failed")) {
    return `${message}\n\nQuick fix: source CryptoCompare rakho, symbol ETH ya BTC try karo, aur rate limit aaye toh API key field me free key paste karo.`;
  }
  if (message.includes("Yahoo Finance request failed")) {
    return `${message}\n\nQuick fix: Data Source = Yahoo Finance rakho aur symbol GOLD, SILVER, GC=F, ya SI=F try karo. 1h data ke liye date range ko zyada purana mat rakho.`;
  }
  if (message.includes("Stooq request failed") || message.includes("Stooq se candles")) {
    return `${message}\n\nQuick fix: Data Source = Stooq Spot Metals rakho aur symbol GOLD, SILVER, XAUUSD, ya XAGUSD try karo. Stooq daily/weekly/monthly support karta hai.`;
  }
  if (message.includes("TradingView")) {
    return `${message}\n\nQuick fix: symbol ko exact TradingView format me do, jaise TVC:SILVER ya CAPITALCOM:XAUUSD.`;
  }
  if (message.includes("CoinMarketCap source needs an API key")) {
    return `${message}\n\nCMC ka paid/pro access nahi hai toh Data Source = CryptoCompare use karo.`;
  }
  if (message.includes("Failed to fetch")) {
    return [
      "Server se connection nahi ho paya.",
      "",
      "PowerShell me WORK folder se server chalao:",
      "cd open-backtesting-engine-for-traders",
      "node src/cli.mjs serve --port 3000",
      "",
      "Agar port 3000 busy hai, old server stop karo ya use karo:",
      "node src/cli.mjs serve --port 3001",
    ].join("\n");
  }
  return message;
}

els.metrics.innerHTML = [
  ["Net Profit", "$0"],
  ["Return", "0%"],
  ["Max DD", "0%"],
  ["Trades", "0"],
].map(([label, value]) => `<div class="metric" data-code="${metricCode(label)}"><span>${label}</span><strong>${value}</strong></div>`).join("");

if (!els.from.value) els.from.value = "2017-11-14";
if (!els.to.value) els.to.value = inputDate(new Date());
if (activeMode() === "pine") {
  els.strategyName.value = "pine:auto";
  applyPineSettings();
}
syncBarsFromDateRange();
if (!els.downloadTo.value) els.downloadTo.value = inputDate(new Date());
syncDownloadRange();
