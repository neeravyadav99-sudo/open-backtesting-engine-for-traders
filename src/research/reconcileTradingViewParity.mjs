import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export function parseCsvRows(text = "") {
  const lines = String(text).split(/\r?\n/u).filter((line) => line.trim());
  if (lines.length === 0) return [];
  const headers = parseCsvLine(lines[0]).map(normalizeHeader);
  return lines.slice(1).map((line) => {
    const values = parseCsvLine(line);
    return Object.fromEntries(headers.map((header, index) => [header, values[index] ?? ""]));
  });
}

export function normalizeEngineTrades(rows = []) {
  return rows.map((row, index) => normalizeClosedTrade(row, index + 1));
}

export function normalizeTradingViewTrades(rows = []) {
  if (rows.length === 0) return [];
  if (rows.some((row) => value(row, "entry_time", "entry_time_utc", "entry_date_time"))) {
    return rows.map((row, index) => normalizeClosedTrade(row, index + 1));
  }

  const groups = new Map();
  for (const [index, row] of rows.entries()) {
    const tradeNumber = value(row, "trade", "trade_number", "trade_no", "trade_", "trade_num");
    if (!tradeNumber) {
      throw new Error("TradingView trade export needs a Trade # column or normalized entry_time/exit_time columns.");
    }
    const group = groups.get(String(tradeNumber)) ?? { number: String(tradeNumber), rows: [], firstIndex: index };
    group.rows.push(row);
    groups.set(String(tradeNumber), group);
  }

  return [...groups.values()]
    .map((group) => normalizeTradingViewTradeGroup(group))
    .sort((left, right) => timestampMs(left.entryTime) - timestampMs(right.entryTime));
}

export function validateTradingViewFixture(trades = [], options = {}) {
  const expectedTradeCount = Number(options.expectedTradeCount ?? trades.length);
  const errors = [];
  if (!Number.isInteger(expectedTradeCount) || expectedTradeCount < 1) {
    errors.push("expectedTradeCount must be a positive integer");
  }
  if (trades.length !== expectedTradeCount) {
    errors.push(`expected ${expectedTradeCount} trades, found ${trades.length}`);
  }
  const numbers = trades.map((trade) => Number(trade.tradeNumber));
  const uniqueNumbers = new Set(numbers);
  if (uniqueNumbers.size !== trades.length) errors.push("trade numbers must be unique");
  for (let number = 1; number <= expectedTradeCount; number += 1) {
    if (!uniqueNumbers.has(number)) errors.push(`missing trade number ${number}`);
  }
  for (const trade of trades) {
    const label = `trade ${trade.tradeNumber}`;
    if (!Number.isInteger(Number(trade.tradeNumber)) || Number(trade.tradeNumber) < 1) errors.push(`${label} has an invalid trade number`);
    if (trade.side !== "long" && trade.side !== "short") errors.push(`${label} has an invalid side`);
    if (!Number.isFinite(timestampMs(trade.entryTime))) errors.push(`${label} has an invalid entry time`);
    if (!Number.isFinite(timestampMs(trade.exitTime))) errors.push(`${label} has an invalid exit time`);
    if (!Number.isFinite(trade.entryPrice)) errors.push(`${label} has an invalid entry price`);
    if (!Number.isFinite(trade.exitPrice)) errors.push(`${label} has an invalid exit price`);
    if (!Number.isFinite(trade.quantity)) errors.push(`${label} has an invalid quantity`);
    if (!Number.isFinite(trade.netPnl)) errors.push(`${label} has an invalid net PnL`);
    if (trade.sourcePage !== null && (!Number.isInteger(trade.sourcePage) || trade.sourcePage < 1)) errors.push(`${label} has an invalid source page`);
  }
  if (errors.length > 0) throw new Error(`TradingView fixture validation failed: ${errors.join("; ")}`);
  return {
    valid: true,
    expectedTradeCount,
    actualTradeCount: trades.length,
    firstTradeNumber: Math.min(...numbers),
    lastTradeNumber: Math.max(...numbers),
    sourcePages: [...new Set(trades.map((trade) => trade.sourcePage).filter(Number.isInteger))].sort((a, b) => a - b),
    lowConfidenceTrades: trades.filter((trade) => trade.extractionConfidence && trade.extractionConfidence !== "high").map((trade) => trade.tradeNumber),
  };
}

export function reconcileTrades(engineTrades = [], tradingViewTrades = [], options = {}) {
  const timestampToleranceMs = nonNegative(options.timestampToleranceMs, 0);
  const priceTolerance = nonNegative(options.priceTolerance, 1e-8);
  const quantityTolerance = nonNegative(options.quantityTolerance, 1e-8);
  const pnlTolerance = nonNegative(options.pnlTolerance, 0.01);
  const returnTolerance = nonNegative(options.returnTolerance, 0.01);
  const length = Math.max(engineTrades.length, tradingViewTrades.length);
  const rows = [];
  let firstDivergence = null;
  for (let index = 0; index < length; index += 1) {
    const engine = engineTrades[index] ?? null;
    const tradingView = tradingViewTrades[index] ?? null;
    const differences = [];
    if (!engine || !tradingView) {
      differences.push(engine ? "missing_tradingview_trade" : "missing_engine_trade");
    } else {
      if (engine.side !== tradingView.side) differences.push("side");
      if (!timestampsMatch(engine.entryTime, tradingView.entryTime, timestampToleranceMs)) differences.push("entry_time");
      if (!timestampsMatch(engine.exitTime, tradingView.exitTime, timestampToleranceMs)) differences.push("exit_time");
      if (!numbersMatch(engine.entryPrice, tradingView.entryPrice, priceTolerance)) differences.push("entry_price");
      if (!numbersMatch(engine.exitPrice, tradingView.exitPrice, priceTolerance)) differences.push("exit_price");
      if (!numbersMatch(engine.quantity, tradingView.quantity, quantityTolerance)) differences.push("quantity");
      if (Number.isFinite(engine.netPnl) && Number.isFinite(tradingView.netPnl) && !numbersMatch(engine.netPnl, tradingView.netPnl, pnlTolerance)) differences.push("net_pnl");
      if (Number.isFinite(engine.returnPct) && Number.isFinite(tradingView.returnPct) && !numbersMatch(engine.returnPct, tradingView.returnPct, returnTolerance)) differences.push("return_pct");
    }
    const row = { tradeIndex: index + 1, engine, tradingView, differences, matched: differences.length === 0 };
    rows.push(row);
    if (!firstDivergence && differences.length > 0) firstDivergence = row;
  }

  const paired = rows.filter((row) => row.engine && row.tradingView);
  const entryErrors = paired.map((row) => absoluteDifference(row.engine.entryPrice, row.tradingView.entryPrice)).filter(Number.isFinite);
  const exitErrors = paired.map((row) => absoluteDifference(row.engine.exitPrice, row.tradingView.exitPrice)).filter(Number.isFinite);
  const pnlErrors = paired.map((row) => absoluteDifference(row.engine.netPnl, row.tradingView.netPnl)).filter(Number.isFinite);
  return {
    criteria: { timestampToleranceMs, priceTolerance, quantityTolerance, pnlTolerance, returnTolerance },
    engineTradeCount: engineTrades.length,
    tradingViewTradeCount: tradingViewTrades.length,
    tradeCountMatchPct: matchPct(Math.abs(engineTrades.length - tradingViewTrades.length), Math.max(engineTrades.length, tradingViewTrades.length)),
    tradeByTradeMatchPct: percent(rows.filter((row) => row.matched).length, length),
    sideMatchPct: fieldMatchPct(paired, (row) => row.engine.side === row.tradingView.side),
    entryTimestampMatchPct: fieldMatchPct(paired, (row) => timestampsMatch(row.engine.entryTime, row.tradingView.entryTime, timestampToleranceMs)),
    exitTimestampMatchPct: fieldMatchPct(paired, (row) => timestampsMatch(row.engine.exitTime, row.tradingView.exitTime, timestampToleranceMs)),
    entryFillMatchPct: fieldMatchPct(paired, (row) => numbersMatch(row.engine.entryPrice, row.tradingView.entryPrice, priceTolerance)),
    exitFillMatchPct: fieldMatchPct(paired, (row) => numbersMatch(row.engine.exitPrice, row.tradingView.exitPrice, priceTolerance)),
    quantityMatchPct: fieldMatchPct(paired, (row) => numbersMatch(row.engine.quantity, row.tradingView.quantity, quantityTolerance)),
    netPnlMatchPct: fieldMatchPct(paired.filter((row) => Number.isFinite(row.engine.netPnl) && Number.isFinite(row.tradingView.netPnl)), (row) => numbersMatch(row.engine.netPnl, row.tradingView.netPnl, pnlTolerance)),
    returnMatchPct: fieldMatchPct(paired.filter((row) => Number.isFinite(row.engine.returnPct) && Number.isFinite(row.tradingView.returnPct)), (row) => numbersMatch(row.engine.returnPct, row.tradingView.returnPct, returnTolerance)),
    entryFillMae: average(entryErrors),
    entryFillMaxError: maximum(entryErrors),
    exitFillMae: average(exitErrors),
    exitFillMaxError: maximum(exitErrors),
    netPnlMae: average(pnlErrors),
    firstDivergence,
    rows,
  };
}

export function reconcileSignals(engineRows = [], tradingViewRows = [], options = {}) {
  if (engineRows.length === 0 || tradingViewRows.length === 0) {
    return { available: false, reason: "Both engine and TradingView signal/bar exports are required.", rows: [], firstDivergence: null };
  }
  const tolerance = nonNegative(options.numericTolerance, 1e-9);
  const engineByTime = new Map(engineRows.map((row) => [normalizedTime(row), row]).filter(([time]) => time));
  const tvByTime = new Map(tradingViewRows.map((row) => [normalizedTime(row), row]).filter(([time]) => time));
  const ignored = new Set(["time", "timestamp", "date", "datetime", "date_time", "bar_index"]);
  const engineColumns = new Set(engineRows.flatMap((row) => Object.keys(row)));
  const tvColumns = new Set(tradingViewRows.flatMap((row) => Object.keys(row)));
  const commonColumns = [...engineColumns].filter((column) => tvColumns.has(column) && !ignored.has(column)).sort();
  const times = [...new Set([...engineByTime.keys(), ...tvByTime.keys()])].sort();
  const rows = [];
  let comparedCells = 0;
  let matchingCells = 0;
  let firstDivergence = null;
  for (const time of times) {
    const engine = engineByTime.get(time) ?? null;
    const tradingView = tvByTime.get(time) ?? null;
    const differences = [];
    if (!engine || !tradingView) {
      differences.push(engine ? "missing_tradingview_bar" : "missing_engine_bar");
    } else {
      for (const column of commonColumns) {
        comparedCells += 1;
        if (sameCell(engine[column], tradingView[column], tolerance)) matchingCells += 1;
        else differences.push(column);
      }
    }
    const row = { time, engine, tradingView, differences, matched: differences.length === 0 };
    rows.push(row);
    if (!firstDivergence && differences.length > 0) firstDivergence = row;
  }
  return {
    available: true,
    commonColumns,
    commonTimestampCount: times.filter((time) => engineByTime.has(time) && tvByTime.has(time)).length,
    barMatchPct: percent(rows.filter((row) => row.matched).length, rows.length),
    signalCellMatchPct: percent(matchingCells, comparedCells),
    firstDivergence,
    rows,
  };
}

export function reconcileAggregateMetrics(summary = {}, tv = {}) {
  const local = summary.metrics ?? summary;
  const mappings = [
    ["netProfit", local.netProfit, value(tv, "netProfit", "net_profit", "total_pnl")],
    ["returnPct", local.totalReturnPct, value(tv, "returnPct", "return_pct", "total_return_pct")],
    ["tradeCount", local.tradeCount, value(tv, "tradeCount", "trade_count", "total_trades")],
    ["winRatePct", local.winRatePct, value(tv, "winRatePct", "win_rate_pct", "percent_profitable")],
    ["profitFactor", local.profitFactor, value(tv, "profitFactor", "profit_factor")],
    ["maxDrawdownPct", local.maxDrawdownPct, value(tv, "maxDrawdownPct", "max_drawdown_pct")],
    ["finalEquity", local.accountEquity ?? local.endEquity, value(tv, "finalEquity", "final_equity", "account_equity")],
  ];
  return mappings.map(([metric, engine, tradingView]) => {
    const engineNumber = numeric(engine);
    const tvNumber = numeric(tradingView);
    const absoluteError = absoluteDifference(engineNumber, tvNumber);
    return {
      metric,
      engine: engineNumber,
      tradingView: tvNumber,
      absoluteError,
      percentError: Number.isFinite(absoluteError) && Number.isFinite(tvNumber)
        ? round((absoluteError / Math.max(Math.abs(tvNumber), 1e-12)) * 100, 6)
        : null,
    };
  });
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.engine || !args.tvTrades) {
    throw new Error("Usage: node src/research/reconcileTradingViewParity.mjs --engine results/latest --tv-trades tradingview_trades.csv [--tv-signals tradingview_signals.csv] [--tv-metrics tv_metrics.json] [--out results/parity]");
  }
  const engineDir = resolve(args.engine);
  const outDir = resolve(args.out ?? join(engineDir, "parity"));
  const [engineTradeText, tvTradeText, engineSignalText, tvSignalText, summary, tvMetrics] = await Promise.all([
    readFile(join(engineDir, "trades.csv"), "utf8"),
    readFile(resolve(args.tvTrades), "utf8"),
    readMaybe(join(engineDir, "signal_debug.csv")),
    args.tvSignals ? readMaybe(resolve(args.tvSignals)) : null,
    readJsonMaybe(join(engineDir, "summary.json")),
    args.tvMetrics ? readJsonMaybe(resolve(args.tvMetrics)) : null,
  ]);
  const normalizedTradingViewTrades = normalizeTradingViewTrades(parseCsvRows(tvTradeText));
  const tvFixtureValidation = validateTradingViewFixture(normalizedTradingViewTrades, {
    expectedTradeCount: Number(args.expectedTradeCount ?? normalizedTradingViewTrades.length),
  });
  const trades = reconcileTrades(
    normalizeEngineTrades(parseCsvRows(engineTradeText)),
    normalizedTradingViewTrades,
    {
      timestampToleranceMs: args.timestampToleranceMs,
      priceTolerance: args.priceTolerance,
      quantityTolerance: args.quantityTolerance,
      pnlTolerance: args.pnlTolerance,
      returnTolerance: args.returnTolerance,
    },
  );
  const signals = reconcileSignals(
    engineSignalText ? parseCsvRows(engineSignalText) : [],
    tvSignalText ? parseCsvRows(tvSignalText) : [],
    { numericTolerance: args.numericTolerance },
  );
  const aggregateMetrics = tvMetrics ? reconcileAggregateMetrics(summary ?? {}, tvMetrics) : [];
  const report = {
    generatedAt: new Date().toISOString(),
    engineDir,
    tradingViewTradesPath: resolve(args.tvTrades),
    tradingViewSignalsPath: args.tvSignals ? resolve(args.tvSignals) : null,
    accuracyDefinition: {
      tradeByTrade: "same ordered closed trade with matching side, entry/exit timestamps, prices, quantity, and available PnL within configured tolerances",
      signalParity: "matching values for common exported columns at common timestamps",
      metricParity: "absolute and relative differences for comparable aggregate metrics",
    },
    trades,
    tvFixtureValidation,
    signals,
    aggregateMetrics,
  };
  await mkdir(outDir, { recursive: true });
  await Promise.all([
    writeFile(join(outDir, "parity_report.json"), JSON.stringify(report, null, 2), "utf8"),
    writeFile(join(outDir, "parity_report.md"), renderMarkdown(report), "utf8"),
    writeFile(join(outDir, "trade_differences.csv"), renderTradeCsv(trades.rows), "utf8"),
    writeFile(join(outDir, "signal_differences.csv"), renderSignalCsv(signals.rows), "utf8"),
  ]);
  console.log(JSON.stringify({ outDir, tradeByTradeMatchPct: trades.tradeByTradeMatchPct, firstDivergence: trades.firstDivergence, signalFirstDivergence: signals.firstDivergence }, null, 2));
}

function normalizeClosedTrade(row, fallbackNumber) {
  return {
    tradeNumber: String(value(row, "trade_number", "trade_no", "trade", "trade_") ?? fallbackNumber),
    side: normalizeSide(value(row, "side", "direction", "type", "signal")),
    entryTime: normalizeTimestamp(value(row, "entry_time", "entry_time_utc", "entry_date_time")),
    exitTime: normalizeTimestamp(value(row, "exit_time", "exit_time_utc", "exit_date_time")),
    entryPrice: numeric(value(row, "entry_price", "entry_price_usd")),
    exitPrice: numeric(value(row, "exit_price", "exit_price_usd")),
    quantity: numeric(value(row, "quantity", "position_size_qty", "position_size", "qty")),
    netPnl: numeric(value(row, "net_pnl_raw", "net_pnl", "net_p_l", "profit", "pnl")),
    returnPct: numeric(value(row, "return_pct", "pnl_pct", "return")),
    sourcePage: optionalInteger(value(row, "source_page", "page")),
    extractionConfidence: String(value(row, "extraction_confidence", "confidence") ?? "").toLowerCase() || null,
  };
}

function normalizeTradingViewTradeGroup(group) {
  const entry = group.rows.find((row) => /entry/iu.test(String(value(row, "type", "order_type", "event") ?? "")));
  const exit = group.rows.find((row) => /exit/iu.test(String(value(row, "type", "order_type", "event") ?? "")));
  if (!entry || !exit) throw new Error(`TradingView trade ${group.number} does not contain both Entry and Exit rows.`);
  return {
    tradeNumber: group.number,
    side: normalizeSide(value(entry, "type", "signal", "direction", "side")),
    entryTime: normalizeTimestamp(value(entry, "date_time", "datetime", "date", "time")),
    exitTime: normalizeTimestamp(value(exit, "date_time", "datetime", "date", "time")),
    entryPrice: numeric(value(entry, "price", "price_usd", "fill_price")),
    exitPrice: numeric(value(exit, "price", "price_usd", "fill_price")),
    quantity: numeric(value(entry, "position_size_qty", "position_size", "quantity", "qty")),
    netPnl: numeric(value(exit, "net_p_l", "net_pnl", "profit", "pnl")),
    returnPct: numeric(value(exit, "return_pct", "return", "pnl_pct")),
    sourcePage: optionalInteger(value(entry, "source_page", "page") ?? value(exit, "source_page", "page")),
    extractionConfidence: String(value(entry, "extraction_confidence", "confidence") ?? value(exit, "extraction_confidence", "confidence") ?? "").toLowerCase() || null,
  };
}

function renderMarkdown(report) {
  const t = report.trades;
  const s = report.signals;
  const first = t.firstDivergence;
  return `# TradingView Reconciliation Report

Generated: ${report.generatedAt}

## Measured parity

| Metric | Result |
| --- | ---: |
| Engine trades | ${t.engineTradeCount} |
| TradingView trades | ${t.tradingViewTradeCount} |
| Trade-count match | ${formatPct(t.tradeCountMatchPct)} |
| Trade-by-trade match | ${formatPct(t.tradeByTradeMatchPct)} |
| Direction match | ${formatPct(t.sideMatchPct)} |
| Entry timestamp match | ${formatPct(t.entryTimestampMatchPct)} |
| Exit timestamp match | ${formatPct(t.exitTimestampMatchPct)} |
| Entry fill match | ${formatPct(t.entryFillMatchPct)} |
| Exit fill match | ${formatPct(t.exitFillMatchPct)} |
| Quantity match | ${formatPct(t.quantityMatchPct)} |
| Net P&L match | ${formatPct(t.netPnlMatchPct)} |
| Return match | ${formatPct(t.returnMatchPct)} |
| Entry fill MAE | ${display(t.entryFillMae)} |
| Exit fill MAE | ${display(t.exitFillMae)} |
| Net P&L MAE | ${display(t.netPnlMae)} |
| Signal/bar match | ${s.available ? formatPct(s.barMatchPct) : "N/A"} |

## Earliest divergence

${first ? `Trade ${first.tradeIndex}: ${first.differences.join(", ")}\n\n\`\`\`json\n${JSON.stringify({ engine: first.engine, tradingView: first.tradingView }, null, 2)}\n\`\`\`` : "No trade divergence within configured tolerances."}

${s.firstDivergence ? `First signal/bar divergence: ${s.firstDivergence.time}; fields: ${s.firstDivergence.differences.join(", ")}.` : "No signal divergence measured, or TradingView signal export was not supplied."}

## Interpretation

Trade-by-trade parity is the strict headline metric. Aggregate P&L similarity alone is not evidence of execution parity. A 98-99% claim is valid only when this report reaches that threshold on the named metric, fixed data fingerprint, configuration, symbol, timeframe, and date window.
`;
}

function renderTradeCsv(rows) {
  const headers = ["trade_index", "matched", "differences", "engine_side", "tv_side", "engine_entry_time", "tv_entry_time", "engine_exit_time", "tv_exit_time", "engine_entry_price", "tv_entry_price", "engine_exit_price", "tv_exit_price", "engine_quantity", "tv_quantity", "engine_net_pnl", "tv_net_pnl", "engine_return_pct", "tv_return_pct", "tv_source_page"];
  const data = rows.map((row) => [row.tradeIndex, row.matched, row.differences.join("|"), row.engine?.side, row.tradingView?.side, row.engine?.entryTime, row.tradingView?.entryTime, row.engine?.exitTime, row.tradingView?.exitTime, row.engine?.entryPrice, row.tradingView?.entryPrice, row.engine?.exitPrice, row.tradingView?.exitPrice, row.engine?.quantity, row.tradingView?.quantity, row.engine?.netPnl, row.tradingView?.netPnl, row.engine?.returnPct, row.tradingView?.returnPct, row.tradingView?.sourcePage]);
  return [headers, ...data].map((row) => row.map(csvValue).join(",")).join("\n");
}

function renderSignalCsv(rows) {
  const headers = ["time", "matched", "differences", "engine", "tradingview"];
  return [headers, ...rows.map((row) => [row.time, row.matched, row.differences.join("|"), JSON.stringify(row.engine), JSON.stringify(row.tradingView)])]
    .map((row) => row.map(csvValue).join(",")).join("\n");
}

function parseCsvLine(line) {
  const values = [];
  let current = "";
  let quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (char === '"') {
      if (quoted && line[index + 1] === '"') { current += '"'; index += 1; }
      else quoted = !quoted;
    } else if (char === "," && !quoted) { values.push(current.trim()); current = ""; }
    else current += char;
  }
  values.push(current.trim());
  return values;
}

function normalizeHeader(header) {
  return String(header).trim().toLowerCase().replace(/%/gu, "pct").replace(/[^a-z0-9]+/gu, "_").replace(/^_+|_+$/gu, "");
}

function value(row, ...keys) {
  for (const key of keys) {
    if (row && Object.prototype.hasOwnProperty.call(row, key) && row[key] !== "") return row[key];
  }
  return null;
}

function normalizeSide(input) {
  const text = String(input ?? "").toLowerCase();
  if (text.includes("short") || text.includes("sell")) return "short";
  if (text.includes("long") || text.includes("buy")) return "long";
  return text || null;
}

function normalizeTimestamp(input) {
  if (input === undefined || input === null || input === "") return null;
  const raw = String(input).trim();
  const numericValue = Number(raw);
  const ms = Number.isFinite(numericValue) && /^\d{10,13}$/u.test(raw)
    ? (raw.length === 10 ? numericValue * 1000 : numericValue)
    : new Date(raw).getTime();
  return Number.isFinite(ms) ? new Date(ms).toISOString() : raw;
}

function normalizedTime(row) {
  return normalizeTimestamp(value(row, "time", "timestamp", "date_time", "datetime", "date"));
}

function numeric(input) {
  if (input === undefined || input === null || input === "") return Number.NaN;
  const cleaned = String(input).replace(/[,%$€£₹\s]/gu, "");
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : Number.NaN;
}

function optionalInteger(input) {
  if (input === undefined || input === null || input === "") return null;
  const number = Number(input);
  return Number.isInteger(number) ? number : null;
}

function timestampMs(input) {
  const parsed = new Date(input).getTime();
  return Number.isFinite(parsed) ? parsed : Number.POSITIVE_INFINITY;
}

function timestampsMatch(left, right, tolerance) {
  const a = timestampMs(left);
  const b = timestampMs(right);
  return Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= tolerance;
}

function numbersMatch(left, right, tolerance) {
  return Number.isFinite(left) && Number.isFinite(right) && Math.abs(left - right) <= tolerance;
}

function sameCell(left, right, tolerance) {
  if (String(left ?? "") === String(right ?? "")) return true;
  const a = numeric(left);
  const b = numeric(right);
  return Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= tolerance;
}

function absoluteDifference(left, right) {
  return Number.isFinite(left) && Number.isFinite(right) ? Math.abs(left - right) : Number.NaN;
}

function fieldMatchPct(rows, predicate) { return percent(rows.filter(predicate).length, rows.length); }
function matchPct(errorCount, total) { return total === 0 ? 100 : round(Math.max(0, 1 - errorCount / total) * 100, 4); }
function percent(valueCount, total) { return total === 0 ? 100 : round((valueCount / total) * 100, 4); }
function average(values) { return values.length === 0 ? null : round(values.reduce((sum, value) => sum + value, 0) / values.length, 8); }
function maximum(values) { return values.length === 0 ? null : round(Math.max(...values), 8); }
function nonNegative(value, fallback) { const number = Number(value); return Number.isFinite(number) && number >= 0 ? number : fallback; }
function round(value, digits = 8) { const scale = 10 ** digits; return Math.round(Number(value) * scale) / scale; }
function display(value) { return value === null || value === undefined || Number.isNaN(value) ? "N/A" : String(value); }
function formatPct(value) { return value === null || value === undefined ? "N/A" : `${value}%`; }
function csvValue(value) { const text = value === undefined || value === null ? "" : String(value); return /[",\n\r]/u.test(text) ? `"${text.replace(/"/gu, '""')}"` : text; }

function parseArgs(values) {
  const args = {};
  for (let index = 0; index < values.length; index += 1) {
    const token = values[index];
    if (!token.startsWith("--")) continue;
    const key = token.slice(2).replace(/-([a-z])/gu, (_, char) => char.toUpperCase());
    args[key] = values[index + 1] && !values[index + 1].startsWith("--") ? values[++index] : true;
  }
  return args;
}

async function readMaybe(path) { try { return await readFile(path, "utf8"); } catch { return null; } }
async function readJsonMaybe(path) { const text = await readMaybe(path); return text ? JSON.parse(text) : null; }

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  main().catch((error) => {
    console.error(`${basename(process.argv[1])}: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  });
}
