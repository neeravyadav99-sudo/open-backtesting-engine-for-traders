import { intervalMs } from "./data.mjs";

export function runBacktest({ bars, strategy, config = {} }) {
  const preparedBars = prepareBars(bars);
  const cfg = normalizeConfig(config);
  const broker = new BrokerEmulator({ cfg, strategy, bars: preparedBars });
  return broker.run();
}

function normalizeConfig(config = {}) {
  const pointValue = Number(config.pointValue ?? config.point_value ?? 1);
  if (!Number.isFinite(pointValue) || pointValue <= 0) throw new Error("pointValue must be a finite positive contract multiplier.");
  const defaultQtyType = normalizeQtyType(config.defaultQtyType ?? config.default_qty_type);
  const defaultQtyValue = Number.isFinite(Number(config.defaultQtyValue))
    ? Number(config.defaultQtyValue)
    : Number.isFinite(Number(config.defaultQtyPct))
      ? Number(config.defaultQtyPct)
      : 100;
  const processOrdersOnClose = config.processOrdersOnClose === true || config.marketOrderFill === "close";
  const marginSimulationEnabled = boolValue(config.marginSimulationEnabled);
  const margin = normalizeMarginConfig(config, marginSimulationEnabled);
  return {
    symbol: "UNKNOWN",
    startingEquity: 10_000,
    commissionRate: 0,
    commissionAwarePercentSizing: true,
    slippagePct: 0,
    slippageTicks: 0,
    tickSize: 0,
    defaultQtyPct: defaultQtyValue,
    defaultQtyType,
    defaultQtyValue,
    allowShort: true,
    allowedEntryDirection: "all",
    sizingMode: "equity",
    sameBarRiskExit: false,
    closeOpenAtEnd: false,
    marketOrderFill: processOrdersOnClose ? "close" : "next_open",
    processOrdersOnClose,
    backtestFillLimitsAssumptionTicks: Number(config.backtestFillLimitsAssumptionTicks ?? config.backtest_fill_limits_assumption ?? 0) || 0,
    riskFreeRateAnnualPct: 2,
    useBarMagnifier: false,
    magnifierInterval: null,
    calcOnOrderFills: false,
    maxRecalculationsPerBar: 8,
    barMagnifierLowerBars: [],
    requestSecurityData: {},
    requestSecurityWarnings: [],
    barMagnifierLowerTimeframe: null,
    barMagnifierWarnings: [],
    barMagnifierRequestedFrom: null,
    barMagnifierRequestedTo: null,
    barMagnifierLowerTfLoadedFrom: null,
    barMagnifierLowerTfLoadedTo: null,
    barMagnifierLowerTfCandlesLoaded: 0,
    barMagnifierExpectedLowerTfCandlesApprox: null,
    barMagnifierLowerTfExpectedBarsApprox: null,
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
    barMagnifierLowerTfIntervalMs: null,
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
    marginLongPct: 100,
    marginShortPct: 100,
    marginSimulationEnabled: false,
    leverageLong: 1,
    leverageShort: 1,
    quantityStep: 0,
    pyramiding: Number.isFinite(Number(config.pyramiding)) ? Math.max(0, Math.trunc(Number(config.pyramiding))) : 0,
    tradeStart: null,
    tradeEnd: null,
    ...config,
    pointValue,
    commissionAwarePercentSizing: config.commissionAwarePercentSizing !== false,
    defaultQtyType,
    defaultQtyValue,
    defaultQtyPct: defaultQtyValue,
    processOrdersOnClose,
    marketOrderFill: processOrdersOnClose ? "close" : (config.marketOrderFill ?? "next_open"),
    marginLongPct: margin.marginLongPct,
    marginShortPct: margin.marginShortPct,
    marginSimulationEnabled,
    marginWarnings: margin.warnings,
  };
}

function normalizeMarginConfig(config = {}, enabled = false) {
  const long = normalizeMarginPct(config.marginLongPct ?? config.margin_long, "marginLongPct", enabled);
  const short = normalizeMarginPct(config.marginShortPct ?? config.margin_short, "marginShortPct", enabled);
  return {
    marginLongPct: long.value,
    marginShortPct: short.value,
    warnings: [...long.warnings, ...short.warnings],
  };
}

function normalizeMarginPct(value, label, enabled = false) {
  if (value === undefined || value === null || value === "") return { value: 100, warnings: [] };
  const parsed = Number(value);
  if (Number.isFinite(parsed) && parsed >= 0) return { value: parsed, warnings: [] };
  return {
    value: 100,
    warnings: enabled ? [`${label} was invalid; falling back to 100% margin.`] : [],
  };
}

function boolValue(value) {
  return value === true || value === "true";
}

function publicConfig(cfg = {}) {
  const { barMagnifierLowerBars, requestSecurityData, ...rest } = cfg;
  return {
    ...rest,
    barMagnifierLowerBars: Array.isArray(barMagnifierLowerBars) ? `[${barMagnifierLowerBars.length} lower bars omitted]` : undefined,
    requestSecurityData: requestSecurityData && typeof requestSecurityData === "object"
      ? Object.fromEntries(Object.entries(requestSecurityData).map(([key, bars]) => [key, `[${Array.isArray(bars) ? bars.length : 0} HTF bars omitted]`]))
      : undefined,
  };
}

function buildBarMagnifierState(cfg = {}, higherBars = []) {
  const lowerBars = prepareLowerBars(cfg.barMagnifierLowerBars);
  const coverageIndexes = barMagnifierCoverageIndexes(higherBars, cfg);
  const coverageIndexSet = new Set(coverageIndexes);
  const barsTotal = coverageIndexes.length;
  const lowerTimeframe = cfg.barMagnifierLowerTimeframe ?? null;
  const warnings = [...(cfg.barMagnifierWarnings ?? [])];
  if (cfg.barMagnifierDataLimitWarning) warnings.push(cfg.barMagnifierDataLimitWarning);
  const diagnostics = {
    requestedFrom: cfg.barMagnifierRequestedFrom ?? null,
    requestedTo: cfg.barMagnifierRequestedTo ?? null,
    lowerTfLoadedFrom: cfg.barMagnifierLowerTfLoadedFrom ?? null,
    lowerTfLoadedTo: cfg.barMagnifierLowerTfLoadedTo ?? null,
    lowerTfCandlesLoaded: Number(cfg.barMagnifierLowerTfCandlesLoaded ?? lowerBars.length) || 0,
    expectedLowerTfCandlesApprox: cfg.barMagnifierExpectedLowerTfCandlesApprox ?? null,
    lowerTfExpectedBarsApprox: cfg.barMagnifierLowerTfExpectedBarsApprox ?? cfg.barMagnifierExpectedLowerTfCandlesApprox ?? null,
    lowerTfStartGapDays: cfg.barMagnifierLowerTfStartGapDays ?? null,
    lowerTfStartGapReason: cfg.barMagnifierLowerTfStartGapReason ?? null,
    lowerTfRequestedLimit: cfg.barMagnifierLowerTfRequestedLimit ?? null,
    lowerTfEffectiveLimit: cfg.barMagnifierLowerTfEffectiveLimit ?? null,
    lowerTfMaxBarsCap: cfg.barMagnifierLowerTfMaxBarsCap ?? null,
    lowerTfCapReason: cfg.barMagnifierLowerTfCapReason ?? null,
    lowerTfCapWarning: cfg.barMagnifierLowerTfCapWarning ?? null,
    lowerTfCachePath: cfg.barMagnifierLowerTfCachePath ?? null,
    lowerTfLoaderPath: cfg.barMagnifierLowerTfLoaderPath ?? null,
    lowerTfRequestStartMs: cfg.barMagnifierLowerTfRequestStartMs ?? null,
    lowerTfRequestEndMs: cfg.barMagnifierLowerTfRequestEndMs ?? null,
    lowerTfIntervalMs: cfg.barMagnifierLowerTfIntervalMs ?? null,
    dataLimitWarning: cfg.barMagnifierDataLimitWarning ?? null,
    chunkCount: Number(cfg.barMagnifierChunkCount ?? 0) || 0,
    cacheFilesUsed: Array.isArray(cfg.barMagnifierCacheFilesUsed) ? cfg.barMagnifierCacheFilesUsed : [],
    tradingViewBackfillMode: cfg.tradingViewBackfillMode ?? null,
    tradingViewBackfillPages: cfg.tradingViewBackfillPages ?? null,
    tradingViewBackfillReachedRequestedStart: cfg.tradingViewBackfillReachedRequestedStart ?? null,
    tradingViewBackfillStoppedReason: cfg.tradingViewBackfillStoppedReason ?? null,
    tradingViewEarliestLowerTfReturned: cfg.tradingViewEarliestLowerTfReturned ?? null,
    tradingViewLatestLowerTfReturned: cfg.tradingViewLatestLowerTfReturned ?? null,
    historicalBackfillWarning: cfg.barMagnifierHistoricalBackfillWarning ?? null,
  };
  const lowerBarsByIndex = new Map();

  if (cfg.useBarMagnifier !== true) {
    return {
      mode: "off",
      lowerTimeframe: null,
      lowerBarsByIndex,
      coveragePct: null,
      barsTotal,
      barsWithLowerTf: 0,
      fallbackBars: 0,
      warnings: [],
      ...diagnostics,
    };
  }

  if (lowerBars.length === 0) {
    warnings.push("Bar Magnifier lower-timeframe data unavailable; using OHLC fallback heuristic.");
    warnings.push("Exact TradingView Bar Magnifier parity is not guaranteed.");
    return {
      mode: "ohlc_fallback",
      lowerTimeframe,
      lowerBarsByIndex,
      coveragePct: 0,
      barsTotal,
      barsWithLowerTf: 0,
      fallbackBars: barsTotal,
      warnings: [...new Set(warnings)],
      ...diagnostics,
    };
  }

  const higherTimes = higherBars.map((bar) => new Date(bar.timestamp).getTime());
  const fallbackStep = intervalMs(cfg.timeframe ?? cfg.interval ?? "1h");
  let cursor = 0;
  const coveredIndexes = new Set();
  for (let index = 0; index < higherBars.length; index += 1) {
    const start = higherTimes[index];
    const nextTime = higherTimes[index + 1];
    const end = Number.isFinite(nextTime) && nextTime > start ? nextTime : start + fallbackStep;
    const bucket = [];
    while (cursor < lowerBars.length && lowerBars[cursor].time < start) cursor += 1;
    let scan = cursor;
    while (scan < lowerBars.length && lowerBars[scan].time >= start && lowerBars[scan].time < end) {
      bucket.push(lowerBars[scan].bar);
      scan += 1;
    }
    if (bucket.length > 0) {
      lowerBarsByIndex.set(index, bucket);
      if (coverageIndexSet.has(index)) coveredIndexes.add(index);
    }
  }

  const barsWithLowerTf = coveredIndexes.size;
  const fallbackBars = Math.max(0, barsTotal - barsWithLowerTf);
  const coveragePct = barsTotal === 0 ? null : round2((barsWithLowerTf / barsTotal) * 100);
  if (fallbackBars > 0 && cfg.tradingViewBackfillMode === "provider_limited") {
    for (let index = warnings.length - 1; index >= 0; index -= 1) {
      if (/Bar Magnifier TradingView lower-timeframe backfill could not reach requested start/iu.test(warnings[index])) warnings.splice(index, 1);
    }
    const backfillWarning = `Bar Magnifier TradingView lower-timeframe backfill could not reach requested start. Requested ${cfg.barMagnifierRequestedFrom ?? "start"}, earliest returned ${cfg.tradingViewEarliestLowerTfReturned ?? diagnostics.lowerTfLoadedFrom ?? "none"}. Coverage ${coveragePct ?? 0}%; ${fallbackBars}/${barsTotal} higher bars used OHLC fallback. This is a TradingView/source backfill limitation or loader pagination limitation. TradingView loader returned latest-N/backfilled lower-timeframe candles only; it could not date-anchor old lower-TF history through the current websocket path. Use an alternate lower-TF source or CSV for full historical Bar Magnifier. Stopped reason: ${cfg.tradingViewBackfillStoppedReason ?? "provider_limited"}.`;
    diagnostics.historicalBackfillWarning = backfillWarning;
    diagnostics.dataLimitWarning = backfillWarning;
    warnings.push(backfillWarning);
  } else if (fallbackBars > 0) {
    warnings.push(`Bar Magnifier lower-timeframe coverage is incomplete: loaded ${diagnostics.lowerTfCandlesLoaded} ${lowerTimeframe ?? "lower-timeframe"} candles cover only ${coveragePct ?? 0}% of higher bars. ${fallbackBars}/${barsTotal} higher bars used OHLC fallback. This usually means the lower-timeframe data loader did not fetch enough historical candles or provider history is limited.`);
  }
  if (coveragePct !== null && coveragePct < 80) warnings.push("Bar Magnifier lower-timeframe coverage is below 80%; results may differ from TradingView.");
  warnings.push("Exact TradingView Bar Magnifier parity is not guaranteed.");
  return {
    mode: "lower_tf",
    lowerTimeframe,
    lowerBarsByIndex,
    coveragePct,
    barsTotal,
    barsWithLowerTf,
    fallbackBars,
    warnings: [...new Set(warnings)],
    ...diagnostics,
  };
}

function barMagnifierCoverageIndexes(higherBars = [], cfg = {}) {
  const startMs = tradeWindowStartMs(cfg.tradeStart);
  const endMs = tradeWindowEndMs(cfg.tradeEnd);
  const indexes = [];
  for (let index = 0; index < higherBars.length; index += 1) {
    const time = new Date(higherBars[index].timestamp).getTime();
    if (Number.isFinite(time) && time >= startMs && time <= endMs) indexes.push(index);
  }
  return indexes.length > 0 ? indexes : higherBars.map((_, index) => index);
}

function prepareLowerBars(lowerBars) {
  if (!Array.isArray(lowerBars) || lowerBars.length === 0) return [];
  const seen = new Set();
  return lowerBars
    .map((bar) => ({ bar, time: new Date(bar.timestamp).getTime() }))
    .filter((item) => {
      if (!Number.isFinite(item.time) || seen.has(item.bar.timestamp)) return false;
      seen.add(item.bar.timestamp);
      return true;
    })
    .sort((a, b) => a.time - b.time);
}

function normalizeQtyType(value) {
  const normalized = String(value ?? "").toLowerCase();
  if (normalized.includes("fixed")) return "fixed";
  if (normalized.includes("cash")) return "cash";
  if (normalized.includes("percent")) return "percent_of_equity";
  return "percent_of_equity";
}

class BrokerEmulator {
  constructor({ cfg, strategy, bars }) {
    this.cfg = cfg;
    this.strategy = strategy;
    this.bars = bars;
    this.cash = cfg.startingEquity;
    this.position = null;
    this.trades = [];
    this.equityCurve = [];
    this.marketOrders = [];
    this.priceOrders = [];
    this.exitTemplates = new Map();
    this.nextOrderSeq = 1;
    this.warnings = [];
    this.marginCalls = [];
    this.blockedMarginOrders = 0;
    this.barMagnifier = buildBarMagnifierState(cfg, bars);
    this.maxClosedEquity = cfg.startingEquity;
    this.drawdownStats = { maxAmount: 0, maxPct: 0 };
    this.tradeStartMs = tradeWindowStartMs(cfg.tradeStart);
    this.tradeEndMs = tradeWindowEndMs(cfg.tradeEnd);
    this.series = {
      time: bars.map((bar) => bar.timestamp),
      open: bars.map((bar) => bar.open),
      high: bars.map((bar) => bar.high),
      low: bars.map((bar) => bar.low),
      close: bars.map((bar) => bar.close),
      volume: bars.map((bar) => bar.volume),
    };
    if (cfg.calcOnOrderFills && cfg.processOrdersOnClose) {
      this.warn("calc_on_order_fills with process_orders_on_close uses synthetic OHLC ticks and does not replay pre-close intrabar prices for orders created after a close fill.");
    }
    for (const warning of cfg.marginWarnings ?? []) this.warn(warning);
    for (const warning of cfg.requestSecurityWarnings ?? []) this.warn(warning);
    for (const warning of this.barMagnifier.warnings) this.warn(warning);
  }

  run() {
    for (let index = 0; index < this.bars.length; index += 1) {
      const bar = this.bars[index];
      const openFills = this.fillMarketOrders({ bar, index, price: bar.open, reason: "next_open" });
      if (this.cfg.calcOnOrderFills && openFills > 0) {
        this.recalculateAfterFill({ bar, index, recalcCount: 0, allowCurrentBarPriceOrders: true });
      }
      updateTradingViewDrawdown(this.drawdownStats, this.position, bar);
      const marginCallFill = this.processMarginCallOnBar({ bar, index });
      if (this.cfg.calcOnOrderFills && marginCallFill > 0) {
        this.recalculateAfterFill({ bar, index, recalcCount: 0, allowCurrentBarPriceOrders: true });
      }
      const priceFills = this.processPriceOrdersOnBar({ bar, index });
      if (this.cfg.calcOnOrderFills && priceFills > 0) {
        this.recalculateAfterFill({ bar, index, recalcCount: 0, allowCurrentBarPriceOrders: true });
      }

      this.runStrategyAtClose({ bar, index, recalcCount: 0 });

      const barTime = new Date(bar.timestamp).getTime();
      if (barTime >= this.tradeStartMs && barTime <= this.tradeEndMs) {
        this.equityCurve.push({
          timestamp: bar.timestamp,
          equity: round2(markToMarket(this.cash, this.position, bar.close)),
          drawdownEquity: round2(markAdverseEquity(this.cash, this.position, bar)),
        });
      }
    }

    const lastBar = this.bars.at(-1);
    if (lastBar && this.position !== null && this.cfg.closeOpenAtEnd) {
      this.closePosition({
        qty: this.position.qty,
        fill: lastBar.close,
        bar: lastBar,
        index: this.bars.length - 1,
        reason: "end_of_test",
      });
      this.equityCurve.push({ timestamp: lastBar.timestamp, equity: round2(this.cash), drawdownEquity: round2(this.cash) });
    }

    const buyHoldBenchmark = computeBuyHoldBenchmark(this.bars, {
      from: this.cfg.tradeStart,
      to: this.cfg.tradeEnd,
    });
    if (buyHoldBenchmark.warning) this.warn(buyHoldBenchmark.warning);
    const metrics = {
      ...computeMetrics(this.cfg.startingEquity, this.trades, this.equityCurve, this.drawdownStats, {
        openPnl: this.position ? unrealized(this.position, lastBar?.close ?? this.position.entryPrice) : 0,
        riskFreeRateAnnualPct: this.cfg.riskFreeRateAnnualPct,
      }),
      ...buyHoldBenchmark.metrics,
      marginCallCount: this.cfg.marginSimulationEnabled ? this.marginCalls.length : 0,
      barMagnifierCoveragePct: this.barMagnifier.coveragePct,
      barMagnifierBarsTotal: this.barMagnifier.barsTotal,
      barMagnifierBarsWithLowerTf: this.barMagnifier.barsWithLowerTf,
      barMagnifierFallbackBars: this.barMagnifier.fallbackBars,
    };
    metrics.buyHoldProfit = Number.isFinite(metrics.buyHoldReturnPct)
      ? round2(this.cfg.startingEquity * (metrics.buyHoldReturnPct / 100))
      : null;
    metrics.maxDrawdown = metrics.maxDrawdownAmount ?? null;
    metrics.sharpe = metrics.sharpeRatio ?? null;
    metrics.sortino = metrics.sortinoRatio ?? null;

    return {
      strategyName: this.strategy.name,
      symbol: this.cfg.symbol,
      config: {
        ...publicConfig(this.cfg),
        tradingViewParityWarnings: [...new Set([...(this.cfg.tradingViewParityWarnings ?? []), ...this.warnings])],
      },
      metrics,
      trades: this.trades,
      equityCurve: this.equityCurve,
      useBarMagnifier: this.cfg.useBarMagnifier === true,
      barMagnifierMode: this.barMagnifier.mode,
      barMagnifierLowerTimeframe: this.barMagnifier.lowerTimeframe,
      barMagnifierCoveragePct: this.barMagnifier.coveragePct,
      barMagnifierBarsTotal: this.barMagnifier.barsTotal,
      barMagnifierBarsWithLowerTf: this.barMagnifier.barsWithLowerTf,
      barMagnifierFallbackBars: this.barMagnifier.fallbackBars,
      barMagnifierWarnings: this.barMagnifier.warnings,
      barMagnifierRequestedFrom: this.barMagnifier.requestedFrom,
      barMagnifierRequestedTo: this.barMagnifier.requestedTo,
      barMagnifierLowerTfLoadedFrom: this.barMagnifier.lowerTfLoadedFrom,
      barMagnifierLowerTfLoadedTo: this.barMagnifier.lowerTfLoadedTo,
      barMagnifierLowerTfCandlesLoaded: this.barMagnifier.lowerTfCandlesLoaded,
      barMagnifierExpectedLowerTfCandlesApprox: this.barMagnifier.expectedLowerTfCandlesApprox,
      barMagnifierLowerTfExpectedBarsApprox: this.barMagnifier.lowerTfExpectedBarsApprox,
      barMagnifierLowerTfStartGapDays: this.barMagnifier.lowerTfStartGapDays,
      barMagnifierLowerTfStartGapReason: this.barMagnifier.lowerTfStartGapReason,
      barMagnifierLowerTfRequestedLimit: this.barMagnifier.lowerTfRequestedLimit,
      barMagnifierLowerTfEffectiveLimit: this.barMagnifier.lowerTfEffectiveLimit,
      barMagnifierLowerTfMaxBarsCap: this.barMagnifier.lowerTfMaxBarsCap,
      barMagnifierLowerTfCapReason: this.barMagnifier.lowerTfCapReason,
      barMagnifierLowerTfCapWarning: this.barMagnifier.lowerTfCapWarning,
      barMagnifierLowerTfCachePath: this.barMagnifier.lowerTfCachePath,
      barMagnifierLowerTfLoaderPath: this.barMagnifier.lowerTfLoaderPath,
      barMagnifierLowerTfRequestStartMs: this.barMagnifier.lowerTfRequestStartMs,
      barMagnifierLowerTfRequestEndMs: this.barMagnifier.lowerTfRequestEndMs,
      barMagnifierLowerTfIntervalMs: this.barMagnifier.lowerTfIntervalMs,
      barMagnifierDataLimitWarning: this.barMagnifier.dataLimitWarning,
      barMagnifierChunkCount: this.barMagnifier.chunkCount,
      barMagnifierCacheFilesUsed: this.barMagnifier.cacheFilesUsed,
      tradingViewBackfillMode: this.barMagnifier.tradingViewBackfillMode,
      tradingViewBackfillPages: this.barMagnifier.tradingViewBackfillPages,
      tradingViewBackfillReachedRequestedStart: this.barMagnifier.tradingViewBackfillReachedRequestedStart,
      tradingViewBackfillStoppedReason: this.barMagnifier.tradingViewBackfillStoppedReason,
      tradingViewEarliestLowerTfReturned: this.barMagnifier.tradingViewEarliestLowerTfReturned,
      tradingViewLatestLowerTfReturned: this.barMagnifier.tradingViewLatestLowerTfReturned,
      barMagnifierHistoricalBackfillWarning: this.barMagnifier.historicalBackfillWarning,
      marginSimulationEnabled: this.cfg.marginSimulationEnabled,
      marginMode: this.cfg.marginSimulationEnabled ? "basic" : "off",
      marginLongPct: this.cfg.marginLongPct,
      marginShortPct: this.cfg.marginShortPct,
      marginCalls: this.cfg.marginSimulationEnabled ? this.marginCalls : [],
      marginCallCount: this.cfg.marginSimulationEnabled ? this.marginCalls.length : 0,
      marginWarnings: this.cfg.marginSimulationEnabled ? this.warnings.filter((warning) => /margin/iu.test(warning)) : [],
      openPosition: this.position
        ? {
            id: this.position.id,
            side: this.position.side,
            entryTime: this.position.entryTime,
            entryPrice: round6(this.position.entryPrice),
            quantity: round8(this.position.qty),
            unrealizedPnl: round2(unrealized(this.position, lastBar?.close ?? this.position.entryPrice)),
          }
        : null,
    };
  }

  runStrategyAtClose({ bar, index, recalcCount }) {
    const orders = createOrderCollector();
    const openProfit = this.position ? unrealized(this.position, bar.close) : 0;
    const netProfit = this.trades.reduce((sum, trade) => sum + trade.netPnl, 0);
    const winningTrades = this.trades.filter((trade) => trade.netPnl > 0);
    const losingTrades = this.trades.filter((trade) => trade.netPnl < 0);
    const context = {
      index,
      bar,
      bars: this.bars,
      series: this.series,
      position: snapshot(this.position),
      equity: markToMarket(this.cash, this.position, bar.close),
      cash: this.cash,
      netProfit,
      openProfit,
      closedTrades: this.trades.length,
      openTrades: this.position?.legs?.length ?? 0,
      winTrades: winningTrades.length,
      lossTrades: losingTrades.length,
      avgTrade: this.trades.length > 0 ? netProfit / this.trades.length : 0,
      avgWinningTrade: winningTrades.length > 0 ? winningTrades.reduce((sum, trade) => sum + trade.netPnl, 0) / winningTrades.length : 0,
      avgLosingTrade: losingTrades.length > 0 ? losingTrades.reduce((sum, trade) => sum + trade.netPnl, 0) / losingTrades.length : 0,
      initialCapital: this.cfg.startingEquity,
      tickSize: this.cfg.tickSize,
      pointValue: this.cfg.pointValue ?? 1,
      quantityStep: this.cfg.quantityStep ?? 0,
      symbol: this.cfg.symbol,
      timeframe: this.cfg.timeframe ?? this.cfg.interval ?? null,
      requestSecurityData: this.cfg.requestSecurityData ?? {},
      orders,
      params: this.strategy.params ?? {},
      tradingViewParity: { warnings: this.warnings },
    };

    this.strategy.onBar(context);
    const commands = orders.flush().map((order) => ({
      ...order,
      signalTime: bar.timestamp,
      signalPrice: bar.close,
      signalEquity: context.equity,
      signalIndex: index,
      createdIndex: index,
      createdAt: "close",
      seq: this.nextOrderSeq++,
    }));
    const fills = this.applyCommands({ commands, bar, index, price: bar.close, recalcCount });

    if (this.cfg.calcOnOrderFills && fills > 0 && recalcCount < this.cfg.maxRecalculationsPerBar) {
      this.recalculateAfterFill({
        bar,
        index,
        recalcCount: recalcCount + 1,
        allowCurrentBarPriceOrders: !this.cfg.processOrdersOnClose,
      });
    } else if (this.cfg.calcOnOrderFills && recalcCount >= this.cfg.maxRecalculationsPerBar) {
      this.warn("calc_on_order_fills recalculation guard reached; later same-bar recalculations were skipped.");
    }
  }

  recalculateAfterFill({ bar, index, recalcCount, allowCurrentBarPriceOrders }) {
    if (recalcCount > this.cfg.maxRecalculationsPerBar) {
      this.warn("calc_on_order_fills recalculation guard reached; later same-bar recalculations were skipped.");
      return;
    }
    this.runStrategyAtClose({ bar, index, recalcCount });
    if (!allowCurrentBarPriceOrders) return;
    const fills = this.processPriceOrdersOnBar({ bar, index, includeCreatedOnCurrentBar: true });
    if (this.cfg.calcOnOrderFills && fills > 0) {
      this.recalculateAfterFill({
        bar,
        index,
        recalcCount: recalcCount + 1,
        allowCurrentBarPriceOrders,
      });
    }
  }

  applyCommands({ commands, bar, index, price, recalcCount = 0 }) {
    let fills = 0;
    for (const command of commands) {
      if (command.type === "cancel") {
        this.cancelOrders(command.id);
        continue;
      }
      if (command.type === "cancel_all") {
        this.priceOrders = [];
        this.exitTemplates.clear();
        continue;
      }
      if (command.type === "exit") {
        this.placeExit(command, bar, index);
        continue;
      }
      if (command.type === "close" || command.type === "close_all") {
        const market = { ...command, style: "market" };
        if (command.immediately === true || this.cfg.processOrdersOnClose || this.cfg.marketOrderFill === "close") {
          fills += this.fillMarketOrder({ order: market, bar, index, price });
        } else {
          this.marketOrders.push(market);
        }
        continue;
      }
      if (command.type === "entry" || command.type === "order") {
        const priceOrder = this.priceOrderFromEntryCommand(command);
        if (priceOrder) {
          this.priceOrders.push(priceOrder);
        } else if (command.immediately === true || this.cfg.processOrdersOnClose || this.cfg.marketOrderFill === "close") {
          fills += this.fillMarketOrder({ order: { ...command, style: "market" }, bar, index, price });
        } else {
          this.marketOrders.push({ ...command, style: "market" });
        }
      }
    }
    if (this.cfg.calcOnOrderFills && recalcCount > 0) fills += this.processMarketableCurrentClose({ bar, index, price });
    return fills;
  }

  priceOrderFromEntryCommand(command) {
    const limitPrice = finiteOrUndefined(command.limitPrice ?? command.limit);
    const stopPrice = finiteOrUndefined(command.stopPrice ?? command.stop);
    if (!Number.isFinite(limitPrice) && !Number.isFinite(stopPrice)) return null;
    const side = command.side === "short" ? "short" : "long";
    const action = side === "long" ? "buy" : "sell";
    return {
      ...command,
      type: "entry",
      side,
      action,
      style: Number.isFinite(stopPrice) && Number.isFinite(limitPrice)
        ? "stop_limit"
        : Number.isFinite(stopPrice)
          ? "stop"
          : "limit",
      price: Number.isFinite(stopPrice) ? stopPrice : limitPrice,
      limitPrice,
      stopPrice,
      status: "active",
      createdIndex: command.createdIndex,
      seq: command.seq ?? this.nextOrderSeq++,
    };
  }

  placeExit(command) {
    const exitId = command.id ?? "EXIT";
    this.removeExitOrders(exitId);
    const template = { ...command, id: exitId };
    const matchingQty = this.matchingPositionQty(template.fromEntryId);
    if (!this.position || matchingQty <= 0) {
      this.exitTemplates.set(exitId, template);
      return;
    }

    const reservedElsewhere = this.reservedExitQty(template.fromEntryId);
    const explicitQty = finiteOrUndefined(template.qty);
    const qtyPercent = finiteOrUndefined(template.qtyPercent ?? template.qtyPct);
    const wanted = Number.isFinite(explicitQty)
      ? explicitQty
      : matchingQty * ((Number.isFinite(qtyPercent) ? qtyPercent : 100) / 100);
    const qty = round8(Math.max(0, Math.min(wanted, matchingQty - reservedElsewhere)));
    if (qty <= 0) return;

    const prices = this.exitPrices(template);
    const action = this.position.side === "long" ? "sell" : "buy";
    const common = {
      exitId,
      fromEntryId: template.fromEntryId,
      qty,
      reservedQty: qty,
      action,
      type: "exit",
      status: "active",
      createdIndex: template.createdIndex,
      seq: template.seq ?? this.nextOrderSeq++,
      comment: template.comment,
    };
    if (Number.isFinite(prices.stopPrice)) {
      this.priceOrders.push({ ...common, id: `${exitId}:stop`, style: "stop", price: prices.stopPrice, reason: "stop_loss" });
    }
    if (Number.isFinite(prices.limitPrice)) {
      this.priceOrders.push({ ...common, id: `${exitId}:limit`, style: "limit", price: prices.limitPrice, reason: "take_profit" });
    }
    if (Number.isFinite(prices.trailingActivationPrice)) {
      this.priceOrders.push({
        ...common,
        id: `${exitId}:trail`,
        style: "trailing_activation",
        price: prices.trailingActivationPrice,
        reason: "trailing_stop",
        trailing: prices.trailing,
      });
    }
  }

  exitPrices(command) {
    const tickSize = Number(this.cfg.tickSize ?? 0) || 0;
    const avg = this.position?.entryPrice;
    const side = this.position?.side;
    let stopPrice = finiteOrUndefined(command.stopPrice ?? command.stop);
    let limitPrice = finiteOrUndefined(command.limitPrice ?? command.limit);
    const loss = finiteOrUndefined(command.loss);
    const profit = finiteOrUndefined(command.profit);
    if (Number.isFinite(avg) && tickSize > 0 && Number.isFinite(loss)) {
      stopPrice = side === "long" ? avg - loss * tickSize : avg + loss * tickSize;
    }
    if (Number.isFinite(avg) && tickSize > 0 && Number.isFinite(profit)) {
      limitPrice = side === "long" ? avg + profit * tickSize : avg - profit * tickSize;
    }

    const trailPrice = finiteOrUndefined(command.trailPrice ?? command.trail_price);
    const trailPoints = finiteOrUndefined(command.trailPoints ?? command.trail_points);
    const trailOffset = finiteOrUndefined(command.trailOffset ?? command.trail_offset);
    let trailingActivationPrice;
    let trailing = null;
    if (this.position && Number.isFinite(trailOffset) && (Number.isFinite(trailPrice) || Number.isFinite(trailPoints))) {
      const pointSize = tickSize || 1;
      const offset = trailOffset * pointSize;
      if (offset > 0) {
        const pointsActivation = Number.isFinite(avg) && Number.isFinite(trailPoints)
          ? (side === "long" ? avg + trailPoints * pointSize : avg - trailPoints * pointSize)
          : undefined;
        if (Number.isFinite(trailPrice) && Number.isFinite(pointsActivation)) {
          trailingActivationPrice = side === "long" ? Math.min(trailPrice, pointsActivation) : Math.max(trailPrice, pointsActivation);
        } else {
          trailingActivationPrice = Number.isFinite(trailPrice) ? trailPrice : pointsActivation;
        }
        trailing = { offset, activationPrice: trailingActivationPrice, active: false, best: null, positionSide: side };
      }
    }
    return { stopPrice, limitPrice, trailingActivationPrice, trailing };
  }

  fillMarketOrders({ bar, index, price }) {
    if (this.marketOrders.length === 0) return 0;
    const toFill = this.marketOrders;
    this.marketOrders = [];
    let fills = 0;
    for (const order of toFill) fills += this.fillMarketOrder({ order, bar, index, price });
    return fills;
  }

  fillMarketOrder({ order, bar, index, price }) {
    if (order.type === "entry" || order.type === "order") {
      return this.enterPosition({ order, bar, index, rawFill: price });
    }
    if (order.type === "close_all") {
      if (!this.position) return 0;
      this.closePosition({ qty: this.position.qty, fill: this.exitFillPrice(price, this.position.side), bar, index, reason: order.reason ?? "strategy_close_all" });
      return 1;
    }
    if (order.type === "close" && this.position && matchesEntry(order, this.position)) {
      const matchingQty = this.matchingPositionQty(order.id ?? order.fromEntryId);
      const qtyPercent = finiteOrUndefined(order.qtyPercent ?? order.qtyPct);
      const explicitQty = finiteOrUndefined(order.qty);
      const qty = Number.isFinite(explicitQty) ? explicitQty : matchingQty * ((Number.isFinite(qtyPercent) ? qtyPercent : 100) / 100);
      this.closePosition({
        qty: Math.min(qty, matchingQty),
        fromEntryId: order.id ?? order.fromEntryId,
        fill: this.exitFillPrice(price, this.position.side),
        bar,
        index,
        reason: order.reason ?? "strategy_close",
      });
      return 1;
    }
    return 0;
  }

  enterPosition({ order, bar, index, rawFill }) {
    const signalTime = new Date(order.signalTime ?? bar.timestamp).getTime();
    if (signalTime < this.tradeStartMs || signalTime > this.tradeEndMs) return 0;
    const side = order.side === "short" ? "short" : "long";
    const allowShort = this.cfg.allowShort !== false && this.cfg.allowedEntryDirection !== "long";
    if (side === "short" && !allowShort) {
      if (this.position?.side === "long") {
        this.closePosition({ qty: this.position.qty, fill: this.exitFillPrice(rawFill, "long"), bar, index, reason: "opposite_entry_disallowed" });
        return 1;
      }
      return 0;
    }
    if (side === "long" && this.cfg.allowedEntryDirection === "short") {
      if (this.position?.side === "short") {
        this.closePosition({ qty: this.position.qty, fill: this.exitFillPrice(rawFill, "short"), bar, index, reason: "opposite_entry_disallowed" });
        return 1;
      }
      return 0;
    }

    const fill = applySlippage(rawFill, side, "entry", this.cfg);
    const equity = markToMarket(this.cash, this.position, fill);
    const sizingEquity = order.percentSizingAtSignal === true && Number.isFinite(Number(order.signalEquity))
      ? Number(order.signalEquity)
      : equity;
    const sizingPrice = order.percentSizingAtSignal === true && Number.isFinite(Number(order.signalPrice))
      ? Number(order.signalPrice)
      : fill;
    const qty = resolveQuantity(order, sizingEquity, sizingPrice, this.cfg);
    if (qty <= 0) return 0;
    if (!this.hasEnoughMarginForEntry({ side, qty, fill, equity, order })) return 0;

    if (this.position && this.position.side !== side) {
      this.closePosition({ qty: this.position.qty, fill: this.exitFillPrice(rawFill, this.position.side), bar, index, reason: "reversal" });
    } else if (this.position && this.position.side === side) {
      const sameSideEntries = this.position.legs.length;
      if (sameSideEntries > this.cfg.pyramiding) return 0;
    }

    const commission = fill * qty * this.cfg.pointValue * this.cfg.commissionRate;
    this.cash -= commission;
    const leg = {
      id: order.id,
      side,
      qty,
      entryPrice: fill,
      entryTime: bar.timestamp,
      entryIndex: index,
      commissionPaid: commission,
      pointValue: this.cfg.pointValue,
      entryEquity: equity,
      maxEquityBeforeEntry: this.maxClosedEquity,
    };
    this.position = addLeg(this.position, leg);
    this.activateExitTemplates(bar, index);
    return 1;
  }

  hasEnoughMarginForEntry({ side, qty, fill, equity, order }) {
    if (!this.cfg.marginSimulationEnabled) return true;
    const totalQty = this.position && this.position.side === side ? this.position.qty + qty : qty;
    const requiredMargin = requiredMarginFor(side, totalQty, fill, this.cfg);
    if (requiredMargin <= equity + 1e-8) return true;
    this.blockedMarginOrders += 1;
    this.warn(
      `Margin blocked ${side} entry${order?.id ? ` ${order.id}` : ""}: required ${round2(requiredMargin)} exceeded account equity ${round2(equity)}.`,
    );
    return false;
  }

  processMarginCallOnBar({ bar, index }) {
    if (!this.cfg.marginSimulationEnabled) return 0;
    if (!this.position) return 0;
    const adversePrice = this.position.side === "long" ? bar.low : bar.high;
    const accountEquity = markToMarket(this.cash, this.position, adversePrice);
    const requiredMargin = requiredMarginFor(this.position.side, this.position.qty, adversePrice, this.cfg);
    if (accountEquity + 1e-8 >= requiredMargin) return 0;

    const call = {
      timestamp: bar.timestamp,
      side: this.position.side,
      price: round6(adversePrice),
      accountEquity: round2(accountEquity),
      requiredMargin: round2(requiredMargin),
      quantity: round8(this.position.qty),
      reason: "margin_call",
    };
    this.marginCalls.push(call);
    this.warn("Margin call triggered; basic margin mode liquidated the full open position.");
    this.closePosition({
      qty: this.position.qty,
      fill: this.exitFillPrice(adversePrice, this.position.side),
      bar,
      index,
      reason: "margin_call",
    });
    return 1;
  }

  processPriceOrdersOnBar({ bar, index, includeCreatedOnCurrentBar = false }) {
    if (!this.position && this.priceOrders.length === 0) return 0;
    if (this.barMagnifier.mode === "lower_tf" && !includeCreatedOnCurrentBar) {
      return this.processPriceOrdersWithLowerBars({ bar, index, includeCreatedOnCurrentBar });
    }
    return this.processPriceOrdersOnSingleBar({ bar, index, includeCreatedOnCurrentBar });
  }

  processPriceOrdersWithLowerBars({ bar, index, includeCreatedOnCurrentBar = false }) {
    const lowerBars = this.barMagnifier.lowerBarsByIndex.get(index);
    if (!lowerBars || lowerBars.length === 0) {
      return this.processPriceOrdersOnSingleBar({ bar, index, includeCreatedOnCurrentBar });
    }
    let fills = 0;
    for (const lowerBar of lowerBars) {
      let lowerFills = 0;
      const marginCallFill = this.processMarginCallOnBar({ bar: lowerBar, index });
      lowerFills += marginCallFill;
      if (this.cfg.calcOnOrderFills && marginCallFill > 0) {
        this.recalculateAfterFill({ bar, index, recalcCount: 0, allowCurrentBarPriceOrders: true });
      }
      lowerFills += this.processPriceOrdersOnSingleBar({ bar: lowerBar, index, includeCreatedOnCurrentBar });
      if (this.cfg.calcOnOrderFills && lowerFills > 0) {
        this.recalculateAfterFill({ bar, index, recalcCount: 0, allowCurrentBarPriceOrders: true });
      }
      fills += lowerFills;
      if (!this.position && this.priceOrders.length === 0) break;
    }
    return fills;
  }

  processPriceOrdersOnSingleBar({ bar, index, includeCreatedOnCurrentBar = false }) {
    if (!this.position && this.priceOrders.length === 0) return 0;
    const path = intrabarPath(bar);
    let fills = 0;

    this.updateTrailingOrdersAtPrice(path[0].price);
    fills += this.fillOrdersAtOpen({ price: path[0].price, bar, index, includeCreatedOnCurrentBar });
    for (let i = 1; i < path.length; i += 1) {
      let from = path[i - 1].price;
      const to = path[i].price;
      let guard = 0;
      while (guard < 100) {
        guard += 1;
        const fill = this.nextSegmentFill({ from, to, bar, index, includeCreatedOnCurrentBar });
        if (!fill) break;
        if (fill.activateStopLimit) {
          this.activateStopLimitOrder(fill.order);
          if (this.openGapsThroughOrder(fill.order, fill.price)) {
            fills += this.fillPriceOrder(fill.order, fill.price, bar, index);
          }
        } else if (fill.activateTrailing) {
          this.activateTrailingOrder(fill.order, fill.price);
        } else {
          fills += this.fillPriceOrder(fill.order, fill.price, bar, index);
        }
        from = fill.price;
        if (this.priceOrders.length === 0) break;
      }
      this.updateTrailingOrdersAtPrice(to);
    }
    return fills;
  }

  fillOrdersAtOpen({ price, bar, index, includeCreatedOnCurrentBar }) {
    let fills = 0;
    let changed = true;
    while (changed) {
      changed = false;
      const order = this.priceOrders
        .filter((candidate) => this.isOrderEligible(candidate, index, includeCreatedOnCurrentBar))
        .find((candidate) => this.openGapsThroughOrder(candidate, price));
      if (order) {
        if (order.style === "stop_limit") {
          this.activateStopLimitOrder(order);
        } else if (order.style === "trailing_activation") {
          this.activateTrailingOrder(order, price);
        } else {
          fills += this.fillPriceOrder(order, price, bar, index);
        }
        changed = true;
      }
    }
    return fills;
  }

  nextSegmentFill({ from, to, index, includeCreatedOnCurrentBar }) {
    const candidates = this.priceOrders
      .filter((order) => this.isOrderEligible(order, index, includeCreatedOnCurrentBar))
      .map((order) => {
        const trigger = orderTriggerPrice(order, this.cfg);
        const fraction = segmentTouchFraction({ from, to, order, trigger });
        return Number.isFinite(fraction)
          ? {
              order,
              price: trigger,
              fraction,
              activateStopLimit: order.style === "stop_limit",
              activateTrailing: order.style === "trailing_activation",
            }
          : null;
      })
      .filter(Boolean)
      .sort((a, b) => a.fraction - b.fraction || a.order.seq - b.order.seq);
    return candidates[0] ?? null;
  }

  fillPriceOrder(order, rawFill, bar, index) {
    this.priceOrders = this.priceOrders.filter((candidate) => candidate !== order);
    if (order.type === "entry") {
      return this.enterPosition({ order, bar, index, rawFill });
    }
    if (order.type === "exit" && this.position) {
      const qty = Math.min(order.qty, this.matchingPositionQty(order.fromEntryId));
      if (qty > 0) {
        this.closePosition({
          qty,
          fromEntryId: order.fromEntryId,
          fill: this.exitFillPrice(rawFill, this.position.side),
          bar,
          index,
          reason: order.reason,
        });
      }
      this.removeExitOrders(order.exitId);
      return 1;
    }
    return 0;
  }

  activateStopLimitOrder(order) {
    if (!Number.isFinite(order.limitPrice)) return;
    order.style = "limit";
    order.price = order.limitPrice;
  }

  activateTrailingOrder(order, price) {
    if (!order.trailing) return;
    const positionSide = order.trailing.positionSide;
    const activationPrice = Number.isFinite(order.trailing.activationPrice) ? order.trailing.activationPrice : price;
    order.trailing.active = true;
    order.trailing.best = positionSide === "long"
      ? Math.max(activationPrice, price)
      : Math.min(activationPrice, price);
    order.style = "stop";
    order.price = positionSide === "long"
      ? order.trailing.best - order.trailing.offset
      : order.trailing.best + order.trailing.offset;
  }

  processMarketableCurrentClose({ bar, index, price }) {
    let fills = 0;
    let changed = true;
    while (changed) {
      changed = false;
      const order = this.priceOrders
        .filter((candidate) => candidate.createdIndex === index)
        .find((candidate) => this.openGapsThroughOrder(candidate, price));
      if (order) {
        if (order.style === "stop_limit") {
          this.activateStopLimitOrder(order);
        } else if (order.style === "trailing_activation") {
          this.activateTrailingOrder(order, price);
        } else {
          fills += this.fillPriceOrder(order, price, bar, index);
        }
        changed = true;
      }
    }
    return fills;
  }

  isOrderEligible(order, index, includeCreatedOnCurrentBar) {
    return order.status === "active" && (includeCreatedOnCurrentBar || order.createdIndex < index);
  }

  openGapsThroughOrder(order, openPrice) {
    const trigger = orderTriggerPrice(order, this.cfg);
    if (!Number.isFinite(trigger)) return false;
    if (order.action === "buy" && order.style === "stop") return openPrice >= trigger;
    if (order.action === "buy" && order.style === "stop_limit") return openPrice >= trigger;
    if (order.style === "trailing_activation" && order.trailing?.positionSide === "long") return openPrice >= trigger;
    if (order.action === "sell" && order.style === "limit") return openPrice >= trigger;
    if (order.action === "sell" && order.style === "stop") return openPrice <= trigger;
    if (order.action === "sell" && order.style === "stop_limit") return openPrice <= trigger;
    if (order.style === "trailing_activation" && order.trailing?.positionSide === "short") return openPrice <= trigger;
    if (order.action === "buy" && order.style === "limit") return openPrice <= trigger;
    return false;
  }

  closePosition({ qty, fromEntryId, fill, bar, index, reason }) {
    if (!this.position || qty <= 0) return;
    const result = closePositionSlice({
      position: this.position,
      qty,
      fromEntryId,
      fill,
      bar,
      index,
      cash: this.cash,
      cfg: this.cfg,
      reason,
    });
    this.cash = result.cash;
    this.position = result.position;
    if (result.trades.length > 0) this.trades.push(...result.trades);
    if (this.position === null) {
      this.priceOrders = this.priceOrders.filter((order) => order.type !== "exit");
      this.maxClosedEquity = Math.max(this.maxClosedEquity, this.cash);
    }
  }

  activateExitTemplates(bar, index) {
    for (const [id, template] of [...this.exitTemplates.entries()]) {
      if (this.matchingPositionQty(template.fromEntryId) > 0) {
        this.exitTemplates.delete(id);
        this.placeExit({
          ...template,
          createdIndex: Number.isFinite(template.createdIndex) ? template.createdIndex : index,
          seq: template.seq ?? this.nextOrderSeq++,
        }, bar, index);
      }
    }
  }

  removeExitOrders(exitId) {
    this.priceOrders = this.priceOrders.filter((order) => order.exitId !== exitId);
  }

  cancelOrders(id) {
    if (!id) return;
    this.priceOrders = this.priceOrders.filter((order) => order.id !== id && order.exitId !== id);
    this.marketOrders = this.marketOrders.filter((order) => order.id !== id);
    this.exitTemplates.delete(id);
  }

  matchingPositionQty(fromEntryId) {
    if (!this.position) return 0;
    if (!fromEntryId) return this.position.qty;
    return this.position.legs
      .filter((leg) => leg.id === fromEntryId)
      .reduce((sum, leg) => sum + leg.qty, 0);
  }

  reservedExitQty(fromEntryId) {
    const groups = new Map();
    for (const order of this.priceOrders.filter((candidate) => candidate.type === "exit")) {
      const key = `${order.exitId}|${order.fromEntryId ?? ""}`;
      if (!groups.has(key)) groups.set(key, order);
    }
    let sum = 0;
    for (const order of groups.values()) {
      if (!fromEntryId || !order.fromEntryId || order.fromEntryId === fromEntryId) sum += order.reservedQty ?? order.qty ?? 0;
    }
    return sum;
  }

  updateTrailingOrdersAtPrice(price) {
    for (const order of this.priceOrders) {
      if (!order.trailing?.active || !this.position) continue;
      if (this.position.side === "long") {
        order.trailing.best = Math.max(order.trailing.best, price);
        order.price = Math.max(order.price, order.trailing.best - order.trailing.offset);
      } else {
        order.trailing.best = Math.min(order.trailing.best, price);
        order.price = Math.min(order.price, order.trailing.best + order.trailing.offset);
      }
    }
  }

  exitFillPrice(price, positionSide) {
    return applySlippage(price, positionSide, "exit", this.cfg);
  }

  warn(message) {
    if (!this.warnings.includes(message)) this.warnings.push(message);
  }
}

export function createOrderCollector() {
  let queue = [];
  return {
    reset() {
      queue = [];
    },
    entry(id, side = "long", options = {}) {
      queue.push({ type: "entry", id, side, ...normalizeOrderOptions(options) });
    },
    order(id, side = "long", options = {}) {
      queue.push({ type: "order", id, side, ...normalizeOrderOptions(options) });
    },
    close(id, options = {}) {
      queue.push({ type: "close", id, reason: "signal_change", ...normalizeOrderOptions(options) });
    },
    closeAll(options = {}) {
      queue.push({ type: "close_all", reason: "signal_change", ...normalizeOrderOptions(options) });
    },
    close_all(options = {}) {
      queue.push({ type: "close_all", reason: "signal_change", ...normalizeOrderOptions(options) });
    },
    exit(id, fromEntryId, options = {}) {
      queue.push({ type: "exit", id, fromEntryId, ...normalizeOrderOptions(options) });
    },
    cancel(id) {
      queue.push({ type: "cancel", id });
    },
    cancelAll() {
      queue.push({ type: "cancel_all" });
    },
    cancel_all() {
      queue.push({ type: "cancel_all" });
    },
    flush() {
      const out = [...queue];
      queue = [];
      return out;
    },
  };
}

function normalizeOrderOptions(options = {}) {
  return {
    ...options,
    qtyPercent: options.qtyPercent ?? options.qty_percent ?? options.qtyPct,
    limitPrice: options.limitPrice ?? options.limit,
    stopPrice: options.stopPrice ?? options.stop,
    trailPrice: options.trailPrice ?? options.trail_price,
    trailPoints: options.trailPoints ?? options.trail_points,
    trailOffset: options.trailOffset ?? options.trail_offset,
    immediately: options.immediately === true,
  };
}

function intrabarPath(bar) {
  const highFirst = Math.abs(bar.open - bar.high) < Math.abs(bar.open - bar.low);
  return highFirst
    ? [
        { name: "open", price: bar.open },
        { name: "high", price: bar.high },
        { name: "low", price: bar.low },
        { name: "close", price: bar.close },
      ]
    : [
        { name: "open", price: bar.open },
        { name: "low", price: bar.low },
        { name: "high", price: bar.high },
        { name: "close", price: bar.close },
      ];
}

function orderTriggerPrice(order, cfg) {
  const verify = order.style === "limit" ? limitFillVerificationDistance(cfg) : 0;
  if (order.style === "limit") {
    return order.action === "buy" ? order.price - verify : order.price + verify;
  }
  return order.price;
}

function segmentTouchFraction({ from, to, order, trigger }) {
  if (from === to) return Number.NaN;
  const up = to > from;
  if (up) {
    if (order.action === "buy" && order.style === "stop" && from <= trigger && to >= trigger) return (trigger - from) / (to - from);
    if (order.action === "buy" && order.style === "stop_limit" && from <= trigger && to >= trigger) return (trigger - from) / (to - from);
    if (order.style === "trailing_activation" && order.trailing?.positionSide === "long" && from <= trigger && to >= trigger) return (trigger - from) / (to - from);
    if (order.action === "sell" && order.style === "limit" && from <= trigger && to >= trigger) return (trigger - from) / (to - from);
  } else {
    if (order.action === "sell" && order.style === "stop" && from >= trigger && to <= trigger) return (from - trigger) / (from - to);
    if (order.action === "sell" && order.style === "stop_limit" && from >= trigger && to <= trigger) return (from - trigger) / (from - to);
    if (order.style === "trailing_activation" && order.trailing?.positionSide === "short" && from >= trigger && to <= trigger) return (from - trigger) / (from - to);
    if (order.action === "buy" && order.style === "limit" && from >= trigger && to <= trigger) return (from - trigger) / (from - to);
  }
  return Number.NaN;
}

function addLeg(position, leg) {
  const legs = position ? [...position.legs, leg] : [leg];
  const qty = legs.reduce((sum, item) => sum + item.qty, 0);
  const entryValue = legs.reduce((sum, item) => sum + item.entryPrice * item.qty, 0);
  const first = legs[0];
  return {
    id: first.id,
    side: leg.side,
    qty: round8(qty),
    entryPrice: entryValue / qty,
    entryTime: first.entryTime,
    entryIndex: first.entryIndex,
    commissionPaid: legs.reduce((sum, item) => sum + item.commissionPaid, 0),
    pointValue: first.pointValue ?? 1,
    entryEquity: first.entryEquity,
    maxEquityBeforeEntry: first.maxEquityBeforeEntry,
    legs,
  };
}

export function computeMetrics(startEquity, trades, equityCurve, drawdownStats = null, options = {}) {
  const openPnl = Number(options.openPnl ?? 0);
  const riskFreeRateAnnualPct = Number(options.riskFreeRateAnnualPct ?? 2);
  const wins = trades.filter((trade) => preciseTradeNetPnl(trade) > 0);
  const losses = trades.filter((trade) => preciseTradeNetPnl(trade) < 0);
  const grossProfit = wins.reduce((sum, trade) => sum + preciseTradeNetPnl(trade), 0);
  const grossLoss = Math.abs(losses.reduce((sum, trade) => sum + preciseTradeNetPnl(trade), 0));
  const netProfit = trades.reduce((sum, trade) => sum + preciseTradeNetPnl(trade), 0);
  const endEquity = startEquity + netProfit;
  const accountEquity = endEquity + openPnl;
  const equityDrawdownPct = maxDrawdownPct(equityCurve);
  const equityDrawdownAmount = maxDrawdownAmount(equityCurve);
  const tradingViewDrawdownPct = drawdownStats?.maxPct ?? 0;
  const tradingViewDrawdownAmount = drawdownStats?.maxAmount ?? 0;
  const hasTradingViewDrawdown = drawdownStats !== null && trades.length > 0;
  const maxDdPct = hasTradingViewDrawdown ? tradingViewDrawdownPct : equityDrawdownPct;
  const maxDdAmount = hasTradingViewDrawdown ? tradingViewDrawdownAmount : equityDrawdownAmount;
  const returns = equityCurve.slice(1).map((point, index) => {
    const previous = equityCurve[index]?.equity ?? startEquity;
    return previous === 0 ? 0 : (point.equity - previous) / previous;
  });
  const monthlyReturns = monthlyEquityReturns(equityCurve, startEquity);
  const monthlySharpe = sharpeMonthly(monthlyReturns, riskFreeRateAnnualPct);
  const monthlySortino = sortinoMonthly(monthlyReturns, riskFreeRateAnnualPct);

  return {
    startEquity: round2(startEquity),
    endEquity: round2(endEquity),
    accountEquity: round2(accountEquity),
    openPnl: round2(openPnl),
    netProfit: round2(netProfit),
    totalReturnPct: round2((netProfit / startEquity) * 100),
    maxDrawdownPct: round2(maxDdPct),
    maxDrawdownAmount: round2(maxDdAmount),
    tradeCount: trades.length,
    winRatePct: trades.length === 0 ? 0 : round2((wins.length / trades.length) * 100),
    // TradingView reports profit factor to three decimal places. Keep the
    // underlying PnL calculation at full precision and round only for output.
    profitFactor: grossLoss === 0 ? (grossProfit > 0 ? 999 : 0) : round3(grossProfit / grossLoss),
    avgTradePct: trades.length === 0 ? 0 : round2(avg(trades.map((trade) => trade.pnlPct))),
    avgWinPct: wins.length === 0 ? 0 : round2(avg(wins.map((trade) => trade.pnlPct))),
    avgLossPct: losses.length === 0 ? 0 : round2(avg(losses.map((trade) => trade.pnlPct))),
    payoffRatio: losses.length === 0 ? (wins.length > 0 ? 999 : 0) : round2(avg(wins.map((trade) => trade.pnlPct)) / Math.abs(avg(losses.map((trade) => trade.pnlPct)) || 1)),
    expectancyPct: trades.length === 0 ? 0 : round2(avg(trades.map((trade) => trade.pnlPct))),
    barsPerYear: round2(barsPerYearFromCurve(equityCurve)),
    sharpeRatio: round2(monthlySharpe),
    sortinoRatio: round2(monthlySortino),
    barSharpeRatio: round2(sharpe(returns, barsPerYearFromCurve(equityCurve))),
    calmarRatio: maxDdPct === 0
      ? (netProfit > 0 ? 999 : 0)
      : round2(((netProfit / startEquity) * 100) / maxDdPct),
    winningTrades: wins.length,
    losingTrades: losses.length,
  };
}

function preciseTradeNetPnl(trade) {
  const raw = Number(trade?.netPnlRaw);
  return Number.isFinite(raw) ? raw : Number(trade?.netPnl) || 0;
}

export function computeBuyHoldBenchmark(bars, { from = null, to = null } = {}) {
  const barList = barsInDateWindow(Array.isArray(bars) ? bars : [], from, to);
  const firstClose = Number(barList[0]?.close);
  const lastClose = Number(barList.at(-1)?.close);
  const metrics = {
    buyHoldReturnPct: null,
    buyHoldStartPrice: Number.isFinite(firstClose) && firstClose > 0 ? round6(firstClose) : null,
    buyHoldEndPrice: Number.isFinite(lastClose) && lastClose > 0 ? round6(lastClose) : null,
  };

  if (!Number.isFinite(firstClose) || !Number.isFinite(lastClose) || firstClose <= 0 || lastClose <= 0) {
    return {
      metrics,
      warning: "Buy & Hold Return unavailable because first/last close was invalid.",
    };
  }

  const buyHoldReturnPct = ((lastClose - firstClose) / firstClose) * 100;
  return {
    metrics: {
      ...metrics,
      buyHoldReturnPct: round2(buyHoldReturnPct),
    },
    warning: null,
  };
}

function barsInDateWindow(bars, from, to) {
  const startMs = dateWindowStartMs(from);
  const endMs = dateWindowEndMs(to);
  return bars.filter((bar) => {
    const time = new Date(bar.timestamp).getTime();
    return Number.isFinite(time) && time >= startMs && time <= endMs;
  });
}

function dateWindowStartMs(value) {
  if (!value) return Number.NEGATIVE_INFINITY;
  const time = new Date(value).getTime();
  return Number.isFinite(time) ? time : Number.NEGATIVE_INFINITY;
}

function dateWindowEndMs(value) {
  if (!value) return Number.POSITIVE_INFINITY;
  const time = tradeWindowEndMs(value);
  return Number.isFinite(time) ? time : Number.POSITIVE_INFINITY;
}

function tradeWindowStartMs(value) {
  if (value === undefined || value === null || value === "") return Number.NEGATIVE_INFINITY;
  const time = new Date(value).getTime();
  return Number.isFinite(time) ? time : Number.NEGATIVE_INFINITY;
}

function tradeWindowEndMs(value) {
  if (value === undefined || value === null || value === "") return Number.POSITIVE_INFINITY;
  const raw = String(value).trim();
  const time = new Date(raw).getTime();
  if (!Number.isFinite(time)) return Number.POSITIVE_INFINITY;
  return /^\d{4}-\d{2}-\d{2}$/u.test(raw) ? time + 86_400_000 - 1 : time;
}

function closePositionSlice({ position, qty, fromEntryId, fill, bar, index, cash, cfg, reason }) {
  let remainingToClose = Math.min(qty, position.qty);
  const nextLegs = [];
  const trades = [];
  let nextCash = cash;

  for (const leg of position.legs) {
    const canClose = remainingToClose > 0 && (!fromEntryId || leg.id === fromEntryId);
    const closeQty = canClose ? Math.min(leg.qty, remainingToClose) : 0;
    if (closeQty > 0) {
      const closeRatio = leg.qty === 0 ? 1 : closeQty / leg.qty;
      const entryCommission = leg.commissionPaid * closeRatio;
      const pointValue = leg.pointValue ?? cfg.pointValue ?? 1;
      const grossPnl = leg.side === "long"
        ? (fill - leg.entryPrice) * closeQty * pointValue
        : (leg.entryPrice - fill) * closeQty * pointValue;
      const exitCommission = fill * closeQty * pointValue * cfg.commissionRate;
      const totalCommission = entryCommission + exitCommission;
      const netPnlRaw = grossPnl - totalCommission;
      const entryNotional = leg.entryPrice * closeQty * pointValue;
      const tradingViewReturnBasis = entryNotional + entryCommission;
      nextCash += grossPnl - exitCommission;
      trades.push({
        symbol: cfg.symbol,
        side: leg.side,
        entryTime: leg.entryTime,
        exitTime: bar.timestamp,
        entryPrice: round6(leg.entryPrice),
        exitPrice: round6(fill),
        quantity: round8(closeQty),
        pointValue,
        grossPnl: round2(grossPnl),
        netPnl: round2(netPnlRaw),
        netPnlRaw,
        commission: round2(totalCommission),
        entryCommission: round8(entryCommission),
        exitCommission: round8(exitCommission),
        returnBasis: round8(tradingViewReturnBasis),
        pnlPct: round2((netPnlRaw / Math.max(tradingViewReturnBasis, 1e-12)) * 100),
        barsHeld: Math.max(0, index - leg.entryIndex),
        exitReason: reason ?? "manual_close",
      });
      remainingToClose = round8(remainingToClose - closeQty);
    }

    const remainingQty = round8(leg.qty - closeQty);
    if (remainingQty > 0) {
      const remainRatio = leg.qty === 0 ? 0 : remainingQty / leg.qty;
      nextLegs.push({ ...leg, qty: remainingQty, commissionPaid: leg.commissionPaid * remainRatio });
    }
  }

  if (nextLegs.length === 0) return { cash: nextCash, position: null, trades };
  const rebuilt = null;
  const positionOut = nextLegs.reduce((pos, leg) => addLeg(pos, leg), rebuilt);
  return { cash: nextCash, position: positionOut, trades };
}

function resolveQuantity(order, equity, price, cfg) {
  if (Number.isFinite(Number(order.qty))) return roundQuantity(Number(order.qty), cfg.quantityStep);
  const qtyPercent = finiteOrUndefined(order.qtyPercent ?? order.qtyPct);
  if (Number.isFinite(qtyPercent)) return percentOfEquityQuantity(equity, qtyPercent, price, cfg);
  if (cfg.defaultQtyType === "fixed") return roundQuantity(Number(cfg.defaultQtyValue), cfg.quantityStep);
  if (cfg.defaultQtyType === "cash") return roundQuantity(Number(cfg.defaultQtyValue) / (price * cfg.pointValue), cfg.quantityStep);
  const sizingEquity = cfg.sizingMode === "initial" ? cfg.startingEquity : equity;
  return percentOfEquityQuantity(sizingEquity, Number(cfg.defaultQtyValue), price, cfg);
}

function percentOfEquityQuantity(equity, percent, price, cfg) {
  const commissionRate = cfg.commissionAwarePercentSizing === false ? 0 : Math.max(0, Number(cfg.commissionRate) || 0);
  const allInEntryPrice = price * cfg.pointValue * (1 + commissionRate);
  return roundQuantity((equity * (percent / 100)) / allInEntryPrice, cfg.quantityStep);
}

function roundQuantity(qty, quantityStep = 0) {
  if (!Number.isFinite(qty) || qty <= 0) return 0;
  const step = Number(quantityStep);
  if (!Number.isFinite(step) || step <= 0) return qty;
  const units = qty / step;
  const nearest = Math.round(units);
  // Correct only machine-precision error at a whole-lot boundary. A genuinely
  // undersized order must still round down, never up to the next lot.
  const tolerance = Math.min(1e-7, Number.EPSILON * Math.max(1, Math.abs(units)) * 4);
  const lots = Math.abs(units - nearest) <= tolerance ? nearest : Math.floor(units);
  return lots * step;
}

function matchesEntry(order, position) {
  if (!position) return false;
  const id = order.id ?? order.fromEntryId;
  return !id || position.legs.some((leg) => leg.id === id);
}

function snapshot(position) {
  if (!position) return { size: 0, side: null, averagePrice: null, entryId: null };
  return {
    size: position.side === "long" ? position.qty : -position.qty,
    side: position.side,
    averagePrice: position.entryPrice,
    entryId: position.id,
  };
}

function markToMarket(cash, position, price) {
  if (!position) return cash;
  return cash + unrealized(position, price);
}

function unrealized(position, price) {
  if (!position) return 0;
  return position.legs.reduce((sum, leg) => (
    sum + (leg.side === "long" ? (price - leg.entryPrice) * leg.qty : (leg.entryPrice - price) * leg.qty) * (leg.pointValue ?? 1)
  ), 0);
}

function requiredMarginFor(side, qty, price, cfg = {}) {
  const marginPct = side === "short" ? Number(cfg.marginShortPct ?? 100) : Number(cfg.marginLongPct ?? 100);
  const normalized = Number.isFinite(marginPct) && marginPct > 0 ? marginPct : 100;
  return Math.max(0, Number(qty) * Number(price) * (cfg.pointValue ?? 1) * (normalized / 100));
}

function markAdverseEquity(cash, position, bar) {
  if (!position) return cash;
  const adversePrice = position.side === "long" ? bar.low : bar.high;
  return markToMarket(cash, position, adversePrice);
}

function updateTradingViewDrawdown(stats, position, bar) {
  if (!position || !bar) return;
  const maxEquity = Number.isFinite(position.maxEquityBeforeEntry)
    ? position.maxEquityBeforeEntry
    : position.entryEquity;
  const entryEquity = Number.isFinite(position.entryEquity) ? position.entryEquity : maxEquity;
  if (!Number.isFinite(maxEquity) || maxEquity <= 0 || !Number.isFinite(entryEquity)) return;

  const adversePrice = position.side === "long" ? bar.low : bar.high;
  const tradeDrawdown = position.side === "long"
    ? Math.max(0, (position.entryPrice - adversePrice) * position.qty * (position.pointValue ?? 1))
    : Math.max(0, (adversePrice - position.entryPrice) * position.qty * (position.pointValue ?? 1));
  const priorEquityDrop = Math.max(0, maxEquity - entryEquity);
  const entryCommission = Math.max(0, Number(position.commissionPaid) || 0);
  const amount = priorEquityDrop + entryCommission + tradeDrawdown;
  const pct = (amount / maxEquity) * 100;
  if (amount > stats.maxAmount) stats.maxAmount = amount;
  if (pct > stats.maxPct) stats.maxPct = pct;
}

function applySlippage(price, side, intent, cfg = {}) {
  const ticks = Number(cfg.slippageTicks ?? 0);
  const tickSize = Number(cfg.tickSize ?? 0);
  const legacyPct = Number(cfg.slippagePct ?? 0);
  const slip = ticks > 0 && tickSize > 0 ? ticks * tickSize : price * legacyPct;
  if (intent === "entry") return side === "long" ? price + slip : price - slip;
  return side === "long" ? price - slip : price + slip;
}

function limitFillVerificationDistance(cfg = {}) {
  const ticks = Number(cfg.backtestFillLimitsAssumptionTicks ?? 0);
  const tickSize = Number(cfg.tickSize ?? 0);
  if (!Number.isFinite(ticks) || ticks <= 0 || !Number.isFinite(tickSize) || tickSize <= 0) return 0;
  return ticks * tickSize;
}

function finiteOrUndefined(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : undefined;
}

function maxDrawdownPct(equityCurve) {
  let peak = equityCurve[0]?.equity ?? 0;
  let maxDd = 0;
  for (const point of equityCurve) {
    peak = Math.max(peak, point.equity);
    const trough = point.equity;
    if (peak > 0) maxDd = Math.max(maxDd, ((peak - trough) / peak) * 100);
  }
  return maxDd;
}

function maxDrawdownAmount(equityCurve) {
  let peak = equityCurve[0]?.equity ?? 0;
  let maxDd = 0;
  for (const point of equityCurve) {
    peak = Math.max(peak, point.equity);
    maxDd = Math.max(maxDd, peak - point.equity);
  }
  return maxDd;
}

function sharpe(returns, barsPerYear = 365) {
  const filtered = returns.filter(Number.isFinite);
  if (filtered.length < 2) return 0;
  const mean = avg(filtered);
  const variance = avg(filtered.map((value) => (value - mean) ** 2));
  const sd = Math.sqrt(variance);
  return nearZero(sd) ? 0 : (mean / sd) * Math.sqrt(barsPerYear);
}

function monthlyEquityReturns(equityCurve, startEquity) {
  const points = [...equityCurve]
    .filter((point) => Number.isFinite(point.equity) && Number.isFinite(new Date(point.timestamp).getTime()))
    .sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
  if (points.length === 0) return [];

  const monthEnds = [];
  let currentKey = null;
  let previousPoint = null;
  for (const point of points) {
    const date = new Date(point.timestamp);
    const key = `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
    if (currentKey !== null && key !== currentKey) monthEnds.push(previousPoint);
    currentKey = key;
    previousPoint = point;
  }
  if (previousPoint) monthEnds.push(previousPoint);

  const returns = [];
  let previousEquity = startEquity;
  for (const point of monthEnds) {
    if (previousEquity !== 0) returns.push((point.equity - previousEquity) / previousEquity);
    previousEquity = point.equity;
  }
  return returns.filter(Number.isFinite);
}

function sharpeMonthly(monthlyReturns, riskFreeRateAnnualPct = 2) {
  const filtered = monthlyReturns.filter(Number.isFinite);
  if (filtered.length < 2) return 0;
  const required = (Number(riskFreeRateAnnualPct) || 0) / 100 / 12;
  const excess = filtered.map((value) => value - required);
  const mean = avg(excess);
  const sd = standardDeviation(filtered);
  return nearZero(sd) ? 0 : (mean / sd) * Math.sqrt(12);
}

function sortinoMonthly(monthlyReturns, riskFreeRateAnnualPct = 2) {
  const filtered = monthlyReturns.filter(Number.isFinite);
  if (filtered.length < 2) return 0;
  const required = (Number(riskFreeRateAnnualPct) || 0) / 100 / 12;
  const excess = filtered.map((value) => value - required);
  const downside = excess.filter((value) => value < 0);
  if (downside.length === 0) return avg(excess) > 0 ? 999 : 0;
  const downsideDeviation = Math.sqrt(avg(downside.map((value) => value ** 2)));
  return nearZero(downsideDeviation) ? 0 : (avg(excess) / downsideDeviation) * Math.sqrt(12);
}

function standardDeviation(values) {
  if (values.length < 2) return 0;
  const mean = avg(values);
  const sd = Math.sqrt(avg(values.map((value) => (value - mean) ** 2)));
  return nearZero(sd) ? 0 : sd;
}

function nearZero(value) {
  return Math.abs(value) < 1e-12;
}

function barsPerYearFromCurve(equityCurve) {
  const times = equityCurve
    .map((point) => new Date(point.timestamp).getTime())
    .filter(Number.isFinite)
    .sort((a, b) => a - b);
  const gaps = [];
  for (let i = 1; i < times.length; i += 1) {
    const gap = times[i] - times[i - 1];
    if (gap > 0) gaps.push(gap);
  }
  if (gaps.length === 0) return 365;
  gaps.sort((a, b) => a - b);
  const medianGap = gaps[Math.floor(gaps.length / 2)];
  return (365.25 * 24 * 60 * 60 * 1000) / medianGap;
}

function avg(values) {
  return values.length === 0 ? 0 : values.reduce((sum, value) => sum + value, 0) / values.length;
}

function round2(value) {
  return Math.round(value * 100) / 100;
}

function round3(value) {
  return Math.round(value * 1_000) / 1_000;
}

function round6(value) {
  return Math.round(value * 1_000_000) / 1_000_000;
}

function round8(value) {
  return Math.round(value * 100_000_000) / 100_000_000;
}

function prepareBars(bars) {
  if (!Array.isArray(bars) || bars.length === 0) {
    throw new Error("Backtest needs at least one OHLCV candle.");
  }
  const normalized = bars.map((bar, index) => {
    const timestampMs = new Date(bar.timestamp).getTime();
    if (!Number.isFinite(timestampMs)) throw new Error(`Invalid candle at index ${index}: timestamp is invalid.`);
    const timestamp = new Date(timestampMs).toISOString();
    const open = Number(bar.open);
    const high = Number(bar.high);
    const low = Number(bar.low);
    const close = Number(bar.close);
    const volume = Number(bar.volume ?? 0);
    if (![open, high, low, close, volume].every(Number.isFinite) || [open, high, low, close].some((value) => value <= 0)) {
      throw new Error(`Invalid candle at index ${index}: OHLCV values must be finite numbers.`);
    }
    if (high < Math.max(open, close) || low > Math.min(open, close)) {
      throw new Error(`Invalid candle at index ${index}: high/low do not wrap open/close.`);
    }
    return { ...bar, timestamp, open, high, low, close, volume };
  });
  normalized.sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
  for (let index = 1; index < normalized.length; index += 1) {
    if (normalized[index].timestamp === normalized[index - 1].timestamp) {
      throw new Error(`Duplicate candle timestamp: ${normalized[index].timestamp}. Remove or reconcile duplicate OHLCV rows before backtesting.`);
    }
  }
  return normalized;
}
