import { chmod, mkdir, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";

const LATEST_FILENAMES = [
  "run_config.json",
  "candle_fingerprint.json",
  "summary.json",
  "trades.csv",
  "equity.csv",
  "signal_debug.csv",
  "report.html",
];

export async function writeResultFiles(result, outDir) {
  const warnings = await ensureWritableDirectory(outDir);
  const files = resultFilePayloads(result);
  for (const [filename, content] of Object.entries(files)) {
    await safeWriteFile(join(outDir, filename), content);
  }
  return {
    outDir,
    files: Object.keys(files).map((filename) => join(outDir, filename)),
    warnings,
  };
}

export async function writeBacktestRunFiles(result, {
  resultsDir = "results",
  latestDir = join(resultsDir, "latest"),
  canonicalRoot = join(resultsDir, "runs"),
  mirrorLatest = true,
} = {}) {
  const canonicalDir = join(canonicalRoot, runFolderName(result));
  const output = {
    canonicalDir,
    latestDir: mirrorLatest ? latestDir : null,
    latestUpdated: false,
    latestWarning: null,
    warnings: [],
  };
  result.resultOutput = output;
  const canonical = await writeResultFiles(result, canonicalDir);
  output.warnings.push(...canonical.warnings);

  if (mirrorLatest) {
    try {
      if (process.env.BACKTEST_SIMULATE_LATEST_WRITE_FAILURE === "1") {
        const simulated = new Error("Simulated latest write lock for regression coverage.");
        simulated.code = "EPERM";
        simulated.path = join(latestDir, "run_config.json");
        throw simulated;
      }
      const latest = await writeResultFiles(result, latestDir);
      output.latestUpdated = true;
      output.warnings.push(...latest.warnings);
    } catch (error) {
      const warning = writeFailureWarning(error, error?.path ?? latestDir, canonicalDir);
      output.latestWarning = warning;
      output.warnings.push(warning);
    }
  }
  result.resultOutput = output;
  await safeWriteFile(join(canonicalDir, "summary.json"), JSON.stringify(resultSummary(result), null, 2));
  if (output.latestUpdated) {
    try {
      await safeWriteFile(join(latestDir, "summary.json"), JSON.stringify(resultSummary(result), null, 2));
    } catch (error) {
      const warning = writeFailureWarning(error, error?.path ?? latestDir, canonicalDir);
      output.latestUpdated = false;
      output.latestWarning = warning;
      output.warnings.push(warning);
      await safeWriteFile(join(canonicalDir, "summary.json"), JSON.stringify(resultSummary(result), null, 2));
    }
  }
  return output;
}

export async function writeOptimizationFiles(summary, outDir) {
  await mkdir(outDir, { recursive: true });
  const compact = {
    totalRuns: summary.totalRuns,
    validation: summary.validation,
    bestByNetProfit: simplifyRun(summary.bestByNetProfit),
    bestBySharpe: simplifyRun(summary.bestBySharpe),
    bestByRobustScore: simplifyRun(summary.bestByRobustScore),
    runs: summary.runs.map(simplifyRun),
  };
  await writeFile(join(outDir, "optimization.json"), JSON.stringify(compact, null, 2), "utf8");
  await writeFile(join(outDir, "optimization.csv"), optimizationCsv(summary.runs), "utf8");
}

export function resultSummary(result) {
  return {
    strategyName: result.strategyName,
    symbol: result.symbol,
    config: result.config,
    metrics: summaryMetrics(result),
    openPosition: result.openPosition ?? null,
    dataInfo: result.dataInfo ?? null,
    tradingViewParity: result.tradingViewParity ?? null,
    useBarMagnifier: result.useBarMagnifier === true || result.config?.useBarMagnifier === true,
    barMagnifierMode: result.barMagnifierMode ?? null,
    barMagnifierLowerTimeframe: result.barMagnifierLowerTimeframe ?? null,
    barMagnifierCoveragePct: result.barMagnifierCoveragePct ?? null,
    barMagnifierBarsTotal: result.barMagnifierBarsTotal ?? 0,
    barMagnifierBarsWithLowerTf: result.barMagnifierBarsWithLowerTf ?? 0,
    barMagnifierFallbackBars: result.barMagnifierFallbackBars ?? 0,
    barMagnifierWarnings: result.barMagnifierWarnings ?? [],
    barMagnifierRequestedFrom: result.barMagnifierRequestedFrom ?? null,
    barMagnifierRequestedTo: result.barMagnifierRequestedTo ?? null,
    barMagnifierLowerTfLoadedFrom: result.barMagnifierLowerTfLoadedFrom ?? null,
    barMagnifierLowerTfLoadedTo: result.barMagnifierLowerTfLoadedTo ?? null,
    barMagnifierLowerTfCandlesLoaded: result.barMagnifierLowerTfCandlesLoaded ?? 0,
    barMagnifierExpectedLowerTfCandlesApprox: result.barMagnifierExpectedLowerTfCandlesApprox ?? null,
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
    barMagnifierDataLimitWarning: result.barMagnifierDataLimitWarning ?? null,
    barMagnifierChunkCount: result.barMagnifierChunkCount ?? 0,
    barMagnifierCacheFilesUsed: result.barMagnifierCacheFilesUsed ?? [],
    tradingViewBackfillMode: result.tradingViewBackfillMode ?? result.runConfig?.tradingViewBackfillMode ?? result.tradingViewParity?.tradingViewBackfillMode ?? null,
    tradingViewBackfillPages: result.tradingViewBackfillPages ?? result.runConfig?.tradingViewBackfillPages ?? result.tradingViewParity?.tradingViewBackfillPages ?? null,
    tradingViewBackfillReachedRequestedStart: result.tradingViewBackfillReachedRequestedStart ?? result.runConfig?.tradingViewBackfillReachedRequestedStart ?? result.tradingViewParity?.tradingViewBackfillReachedRequestedStart ?? null,
    tradingViewBackfillStoppedReason: result.tradingViewBackfillStoppedReason ?? result.runConfig?.tradingViewBackfillStoppedReason ?? result.tradingViewParity?.tradingViewBackfillStoppedReason ?? null,
    tradingViewEarliestLowerTfReturned: result.tradingViewEarliestLowerTfReturned ?? result.runConfig?.tradingViewEarliestLowerTfReturned ?? result.tradingViewParity?.tradingViewEarliestLowerTfReturned ?? null,
    tradingViewLatestLowerTfReturned: result.tradingViewLatestLowerTfReturned ?? result.runConfig?.tradingViewLatestLowerTfReturned ?? result.tradingViewParity?.tradingViewLatestLowerTfReturned ?? null,
    barMagnifierHistoricalBackfillWarning: result.barMagnifierHistoricalBackfillWarning ?? result.runConfig?.barMagnifierHistoricalBackfillWarning ?? result.tradingViewParity?.barMagnifierHistoricalBackfillWarning ?? null,
    barMagnifierRequestedLowerTimeframe: result.barMagnifierRequestedLowerTimeframe ?? result.tradingViewParity?.barMagnifierRequestedLowerTimeframe ?? null,
    barMagnifierActualLowerTimeframe: result.barMagnifierActualLowerTimeframe ?? result.tradingViewParity?.barMagnifierActualLowerTimeframe ?? null,
    barMagnifierLowerTimeframeFallbackReason: result.barMagnifierLowerTimeframeFallbackReason ?? result.tradingViewParity?.barMagnifierLowerTimeframeFallbackReason ?? null,
    refreshTradingViewData: result.refreshTradingViewData === true || result.runConfig?.refreshTradingViewData === true || result.tradingViewParity?.refreshTradingViewData === true,
    includeRealtimeCandle: result.includeRealtimeCandle === true || result.runConfig?.includeRealtimeCandle === true || result.tradingViewParity?.includeRealtimeCandle === true,
    dataFreshnessMode: result.dataFreshnessMode ?? result.runConfig?.dataFreshnessMode ?? result.tradingViewParity?.dataFreshnessMode ?? null,
    requestedToRaw: result.requestedToRaw ?? result.runConfig?.requestedToRaw ?? result.tradingViewParity?.requestedToRaw ?? result.runConfig?.to ?? null,
    requestedToTimestamp: result.requestedToTimestamp ?? result.runConfig?.requestedToTimestamp ?? result.tradingViewParity?.requestedToTimestamp ?? null,
    effectiveToTimestamp: result.effectiveToTimestamp ?? result.runConfig?.effectiveToTimestamp ?? result.tradingViewParity?.effectiveToTimestamp ?? null,
    toWasDateOnly: result.toWasDateOnly === true || result.runConfig?.toWasDateOnly === true || result.tradingViewParity?.toWasDateOnly === true,
    toResolvedToNow: result.toResolvedToNow === true || result.runConfig?.toResolvedToNow === true || result.tradingViewParity?.toResolvedToNow === true,
    toResolutionReason: result.toResolutionReason ?? result.runConfig?.toResolutionReason ?? result.tradingViewParity?.toResolutionReason ?? null,
    actualLastCandleTimestamp: result.actualLastCandleTimestamp ?? result.runConfig?.actualLastCandleTimestamp ?? result.tradingViewParity?.actualLastCandleTimestamp ?? null,
    actualLastCandleAgeSeconds: result.actualLastCandleAgeSeconds ?? result.runConfig?.actualLastCandleAgeSeconds ?? result.tradingViewParity?.actualLastCandleAgeSeconds ?? null,
    includesRealtimeCandle: result.includesRealtimeCandle === true || result.runConfig?.includesRealtimeCandle === true || result.tradingViewParity?.includesRealtimeCandle === true,
    dataStaleWarning: result.dataStaleWarning ?? result.runConfig?.dataStaleWarning ?? result.tradingViewParity?.dataStaleWarning ?? null,
    realtimeCandleWarning: result.realtimeCandleWarning ?? result.runConfig?.realtimeCandleWarning ?? result.tradingViewParity?.realtimeCandleWarning ?? null,
    cacheUsed: result.cacheUsed === true || result.runConfig?.cacheUsed === true || result.tradingViewParity?.cacheUsed === true,
    cacheRefreshed: result.cacheRefreshed === true || result.runConfig?.cacheRefreshed === true || result.tradingViewParity?.cacheRefreshed === true,
    cacheFilePath: result.cacheFilePath ?? result.runConfig?.cacheFilePath ?? result.tradingViewParity?.cacheFilePath ?? null,
    marginSimulationEnabled: result.marginSimulationEnabled === true || result.config?.marginSimulationEnabled === true,
    marginMode: result.marginMode ?? null,
    marginLongPct: result.marginLongPct ?? result.config?.marginLongPct ?? null,
    marginShortPct: result.marginShortPct ?? result.config?.marginShortPct ?? null,
    marginCalls: result.marginCalls ?? [],
    marginCallCount: result.marginCallCount ?? result.metrics?.marginCallCount ?? 0,
    marginWarnings: result.marginWarnings ?? [],
    runConfig: result.runConfig ?? null,
    runFingerprint: result.runFingerprint ?? null,
    candleFingerprint: result.candleFingerprint ?? null,
    researchSafetyLabels: result.researchSafetyLabels ?? [],
    resultOutput: result.resultOutput ?? null,
  };
}

function summaryMetrics(result) {
  const metrics = result.metrics ?? {};
  const startingEquity = Number(result.config?.startingEquity);
  const buyHoldReturnPct = Number(metrics.buyHoldReturnPct);
  const buyHoldProfit = Number.isFinite(startingEquity) && Number.isFinite(buyHoldReturnPct)
    ? round2(startingEquity * (buyHoldReturnPct / 100))
    : null;
  return {
    ...metrics,
    buyHoldProfit,
    maxDrawdown: metrics.maxDrawdownAmount ?? null,
    sharpe: metrics.sharpeRatio ?? null,
    sortino: metrics.sortinoRatio ?? null,
  };
}

export async function cleanResultsLocks({ resultsDir = "results", removeTmp = true } = {}) {
  const warnings = [];
  await mkdir(resultsDir, { recursive: true });
  const latestDir = join(resultsDir, "latest");
  warnings.push(...await ensureWritableDirectory(latestDir));

  for (const filename of LATEST_FILENAMES) {
    const filePath = join(latestDir, filename);
    try {
      await chmod(filePath, 0o666);
    } catch (error) {
      if (!["ENOENT", "EPERM", "EACCES"].includes(error?.code)) warnings.push(`Could not adjust ${filePath}: ${error.message}`);
    }
  }

  const deletedTmpFiles = removeTmp ? await deleteTmpFiles(resultsDir) : [];
  return {
    ok: true,
    latestDir,
    warnings,
    deletedTmpFiles,
    advice: lockAdvice(),
  };
}

export function isWriteLockError(error) {
  return ["EPERM", "EBUSY", "EACCES"].includes(error?.code);
}

export function writeFailureWarning(error, filePath, canonicalDir = null) {
  return {
    code: error?.code ?? "WRITE_FAILED",
    filePath,
    likelyCause: "file locked, permission denied, read-only attribute, antivirus, or OneDrive/Windows file lock",
    canonicalRunFolder: canonicalDir,
    advice: lockAdvice(),
    message: error instanceof Error ? error.message : String(error),
  };
}

export function lockAdvice() {
  return "Close Excel/Notepad/browser viewers using result files, stop old server processes, then run: node src/cli.mjs clean-results-locks. If needed, delete results/latest; canonical runs remain under results/runs.";
}

function resultFilePayloads(result) {
  const files = {};
  if (result.runConfig) files["run_config.json"] = JSON.stringify(result.runConfig, null, 2);
  if (result.candleFingerprint) files["candle_fingerprint.json"] = JSON.stringify(result.candleFingerprint, null, 2);
  files["summary.json"] = JSON.stringify(resultSummary(result), null, 2);
  files["trades.csv"] = tradesCsv(result.trades);
  files["equity.csv"] = equityCsv(result.equityCurve);
  if (Array.isArray(result.signalDebugRows)) files["signal_debug.csv"] = genericCsv(result.signalDebugRows);
  files["report.html"] = reportHtml(result);
  return files;
}

async function safeWriteFile(filePath, content, { attempts = 5 } = {}) {
  await ensureWritableDirectory(dirname(filePath));
  await makeWritable(filePath);
  const tempPath = `${filePath}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  await writeFile(tempPath, content, "utf8");
  try {
    await retry(async () => {
      await makeWritable(filePath);
      await rename(tempPath, filePath);
    }, attempts);
  } catch (error) {
    await rm(tempPath, { force: true }).catch(() => {});
    throw error;
  }
}

async function ensureWritableDirectory(dirPath) {
  const warnings = [];
  try {
    const info = await stat(dirPath);
    if (!info.isDirectory()) {
      const brokenPath = `${dirPath}.broken.${timestampForPath()}`;
      await mkdir(dirname(dirPath), { recursive: true });
      await rename(dirPath, brokenPath);
      warnings.push({
        code: "LATEST_MALFORMED",
        filePath: dirPath,
        renamedTo: brokenPath,
        likelyCause: `${basename(dirPath)} existed as a file instead of a folder`,
        advice: lockAdvice(),
      });
    }
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }
  await retry(async () => {
    await mkdir(dirPath, { recursive: true });
  }, 8);
  await chmod(dirPath, 0o777).catch(() => {});
  return warnings;
}

async function makeWritable(filePath) {
  try {
    await chmod(filePath, 0o666);
  } catch (error) {
    if (error?.code !== "ENOENT") {
      // Best effort only. Rename/write will surface a precise error if this still matters.
    }
  }
}

async function retry(fn, attempts) {
  let lastError = null;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await fn();
    } catch (error) {
      lastError = error;
      if (!isWriteLockError(error) || attempt === attempts) break;
      await delay(75 * attempt);
    }
  }
  throw lastError;
}

async function deleteTmpFiles(dirPath) {
  const deleted = [];
  let entries = [];
  try {
    entries = await readdir(dirPath, { withFileTypes: true });
  } catch {
    return deleted;
  }
  for (const entry of entries) {
    const entryPath = join(dirPath, entry.name);
    if (entry.isDirectory()) {
      deleted.push(...await deleteTmpFiles(entryPath));
    } else if (/\.tmp-\d+-/u.test(entry.name)) {
      await rm(entryPath, { force: true });
      deleted.push(entryPath);
    }
  }
  return deleted;
}

function runFolderName(result) {
  const idSource = [
    result.runFingerprint?.candleChecksum,
    result.candleFingerprint?.candleChecksum,
    result.runConfig?.requestedSymbol,
    result.strategyName,
    Date.now(),
  ].filter(Boolean).join("|");
  const shortId = hashString(idSource).slice(0, 8);
  return `${timestampForPath()}-${shortId}`;
}

function timestampForPath(date = new Date()) {
  const pad = (value) => String(value).padStart(2, "0");
  return [
    date.getFullYear(),
    pad(date.getMonth() + 1),
    pad(date.getDate()),
    "-",
    pad(date.getHours()),
    pad(date.getMinutes()),
    pad(date.getSeconds()),
  ].join("");
}

function hashString(value) {
  let hash = 2166136261;
  for (const char of String(value)) {
    hash ^= char.charCodeAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

function delay(ms) {
  return new Promise((resolveDelay) => setTimeout(resolveDelay, ms));
}

export function tradesCsv(trades) {
  const header = "symbol,side,entry_time,exit_time,entry_chart_date,exit_chart_date,entry_price,exit_price,quantity,gross_pnl,net_pnl,pnl_pct,bars_held,exit_reason";
  return [header, ...trades.map((t) => [
    t.symbol,
    t.side,
    t.entryTime,
    t.exitTime,
    chartSessionDate(t.entryTime),
    chartSessionDate(t.exitTime),
    t.entryPrice,
    t.exitPrice,
    t.quantity,
    t.grossPnl,
    t.netPnl,
    t.pnlPct,
    t.barsHeld,
    t.exitReason,
  ].join(","))].join("\n");
}

export function equityCsv(points) {
  return ["timestamp,equity", ...points.map((p) => `${p.timestamp},${p.equity}`)].join("\n");
}

export function genericCsv(rows) {
  const columns = [...rows.reduce((set, row) => {
    Object.keys(row ?? {}).forEach((key) => set.add(key));
    return set;
  }, new Set())];
  return [
    columns.join(","),
    ...rows.map((row) => columns.map((column) => csvValue(row?.[column])).join(",")),
  ].join("\n");
}

export function optimizationCsv(runs) {
  const header = "rank,net_profit,total_return_pct,max_drawdown_pct,win_rate_pct,profit_factor,sharpe,trade_count,robust_score,test_return_pct,test_max_drawdown_pct,test_trades,params";
  const sorted = [...runs].sort((a, b) => (b.robustScore ?? b.result.metrics.netProfit) - (a.robustScore ?? a.result.metrics.netProfit));
  return [
    header,
    ...sorted.map((run, index) => [
      index + 1,
      run.result.metrics.netProfit,
      run.result.metrics.totalReturnPct,
      run.result.metrics.maxDrawdownPct,
      run.result.metrics.winRatePct,
      run.result.metrics.profitFactor,
      run.result.metrics.sharpeRatio,
      run.result.metrics.tradeCount,
      run.robustScore ?? "",
      run.testResult?.metrics.totalReturnPct ?? "",
      run.testResult?.metrics.maxDrawdownPct ?? "",
      run.testResult?.metrics.tradeCount ?? "",
      JSON.stringify(run.params).replaceAll(",", ";"),
    ].join(",")),
  ].join("\n");
}

export function reportHtml(result) {
  const m = result.metrics;
  const cards = [
    ["Net Profit", money(m.netProfit)],
    ["Total Return", `${m.totalReturnPct}%`],
    ["Buy & Hold Return", pctOrNA(m.buyHoldReturnPct)],
    ["Max Drawdown", `${m.maxDrawdownPct}%`],
    ["Win Rate", `${m.winRatePct}%`],
    ["Profit Factor", String(m.profitFactor)],
    ["Trades", String(m.tradeCount)],
    ["Sharpe", String(m.sharpeRatio)],
    ["Sortino", String(m.sortinoRatio ?? 0)],
    ["Bar Magnifier", result.barMagnifierMode ?? "off"],
    ["BM Coverage", result.barMagnifierCoveragePct === null || result.barMagnifierCoveragePct === undefined ? "N/A" : `${result.barMagnifierCoveragePct}%`],
    ["BM Lower Candles", String(result.barMagnifierLowerTfCandlesLoaded ?? 0)],
    ["BM Start Gap", result.barMagnifierLowerTfStartGapDays === null || result.barMagnifierLowerTfStartGapDays === undefined ? "N/A" : `${result.barMagnifierLowerTfStartGapDays}d`],
    ["BM Fallback Bars", String(result.barMagnifierFallbackBars ?? 0)],
    ["TV Backfill", result.tradingViewParity?.tradingViewBackfillMode ?? result.runConfig?.tradingViewBackfillMode ?? "n/a"],
    ["TV Backfill Pages", String(result.tradingViewParity?.tradingViewBackfillPages ?? result.runConfig?.tradingViewBackfillPages ?? "n/a")],
    ["Data Freshness", result.tradingViewParity?.dataFreshnessMode ?? result.runConfig?.dataFreshnessMode ?? "n/a"],
    ["Last Candle", chartSessionDate(result.tradingViewParity?.actualLastCandleTimestamp ?? result.dataInfo?.last ?? "")],
    ["Effective To", chartSessionDate(result.tradingViewParity?.effectiveToTimestamp ?? result.runConfig?.effectiveToTimestamp ?? "")],
    ["Realtime Candle", (result.tradingViewParity?.includesRealtimeCandle ?? false) ? "Yes" : "No"],
    ["Margin Calls", String(result.marginCallCount ?? m.marginCallCount ?? 0)],
    ["End Equity", money(m.endEquity)],
    ["Open P&L", money(m.openPnl ?? 0)],
    ["Account Equity", money(m.accountEquity ?? m.endEquity)],
  ];
  return `<!doctype html>
<html>
<head>
  <meta charset="utf-8">
  <title>${escapeHtml(result.strategyName)} Report</title>
  <style>
    body { font-family: Arial, sans-serif; margin: 24px; background: #f8fafc; color: #101828; }
    h1 { margin: 0 0 4px; }
    .muted { color: #667085; margin-bottom: 20px; }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 12px; }
    .card { background: white; border: 1px solid #e4e7ec; border-radius: 8px; padding: 14px; }
    .label { color: #667085; font-size: 12px; }
    .value { font-size: 22px; font-weight: 700; margin-top: 6px; }
    table { width: 100%; border-collapse: collapse; margin-top: 24px; background: white; }
    th, td { border-bottom: 1px solid #e4e7ec; padding: 8px; text-align: right; font-size: 13px; }
    th:first-child, td:first-child, th:nth-child(2), td:nth-child(2) { text-align: left; }
  </style>
</head>
<body>
  <h1>${escapeHtml(result.strategyName)}</h1>
  <div class="muted">${escapeHtml(result.symbol)} Strategy Tester Report</div>
  <div class="grid">${cards.map(([label, value]) => `<div class="card"><div class="label">${label}</div><div class="value">${value}</div></div>`).join("")}</div>
  <table>
    <thead><tr><th>Entry</th><th>Exit</th><th>Side</th><th>Entry Price</th><th>Exit Price</th><th>Net PnL</th><th>PnL %</th><th>Reason</th></tr></thead>
    <tbody>${result.trades.slice(-100).map((t) => `<tr><td title="${escapeHtml(t.entryTime)}">${chartSessionDate(t.entryTime)}</td><td title="${escapeHtml(t.exitTime)}">${chartSessionDate(t.exitTime)}</td><td>${t.side}</td><td>${t.entryPrice}</td><td>${t.exitPrice}</td><td>${t.netPnl}</td><td>${t.pnlPct}</td><td>${t.exitReason}</td></tr>`).join("")}</tbody>
  </table>
</body>
</html>`;
}

function simplifyRun(run) {
  if (!run) return null;
  return {
    params: run.params,
    metrics: run.result.metrics,
    robustScore: run.robustScore,
    trainMetrics: run.trainResult?.metrics,
    testMetrics: run.testResult?.metrics,
    runFingerprint: run.result?.runFingerprint,
    candleFingerprint: run.result?.candleFingerprint,
    researchSafetyLabels: run.result?.researchSafetyLabels ?? [],
    safety: run.safety ?? null,
  };
}

function money(value) {
  return `$${Number(value).toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
}

function round2(value) {
  return Math.round(Number(value) * 100) / 100;
}

function pctOrNA(value) {
  if (value === null || value === undefined) return "N/A";
  const number = Number(value);
  return Number.isFinite(number) ? `${number}%` : "N/A";
}

function chartSessionDate(value) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return String(value);
  const chartDate = new Date(date.getTime());
  if (chartDate.getUTCHours() >= 18) chartDate.setUTCDate(chartDate.getUTCDate() + 1);
  return chartDate.toISOString().slice(0, 10);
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

function csvValue(value) {
  if (value === null || value === undefined) return "";
  const text = String(value);
  return /[",\n\r]/u.test(text) ? `"${text.replace(/"/gu, "\"\"")}"` : text;
}
