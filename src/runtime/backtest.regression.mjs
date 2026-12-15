import assert from "node:assert/strict";
import "./accuracy.regression.mjs";
import { readFileSync } from "node:fs";
import { computeBuyHoldBenchmark, computeMetrics, runBacktest } from "./backtest.mjs";
import { computeDataFreshnessMetadata, intervalMs, mergeTradingViewSeriesPages, normalizeBinanceInterval, resolveTradingViewEndTime, summarizeTradingViewBackfill } from "./data.mjs";
import { ALL_CHARTS_DATA_DIR, aggregateBars, buildDownloadPlan, cleanDatasetBars, datasetFolderForPlan, detectGaps, generateChartDataRequest, parseScreenshotEvidence, resolveChartDataRequest, resolveDataCandidates, sourceMismatchWarningFor, validateCandlesCsvText, validateManualCsv } from "./datasets.mjs";
import { buildBarMagnifierHistoricalBackfillWarning, buildBarMagnifierLowerTimeframeRequest, buildLowerTimeframeChunks, buildLowerTimeframeDiagnostics, buildRunContext, estimatePineHistoryBars, mergeLowerTimeframeBars, selectBacktestBars } from "./runContext.mjs";
import { analyzePine, createStrategy } from "./strategies.mjs";
import { supportedPineHelpers } from "./pineHelpers.mjs";
import { normalizeEngineTrades, normalizeTradingViewTrades, parseCsvRows, reconcileSignals, reconcileTrades, validateTradingViewFixture } from "../research/reconcileTradingViewParity.mjs";

const bars = [
  bar("2025-01-01T00:00:00Z", 100, 105, 99, 104),
  bar("2025-01-01T01:00:00Z", 110, 112, 108, 111),
  bar("2025-01-01T02:00:00Z", 120, 121, 109, 119),
  bar("2025-01-01T03:00:00Z", 118, 119, 95, 96),
  bar("2025-01-01T04:00:00Z", 97, 98, 94, 95),
];

testNextOpenMarketFill();
testProcessOrdersOnCloseFill();
testPersistentRiskExit();
testOpenPnlExcludedFromNetProfit();
testSlippageTicks();
testLimitFillAssumptionTicks();
testMonthlySharpeAndSortino();
testSharpeSortinoEdgeCases();
testBuyHoldBenchmarkMetrics();
testSameBarStopLimitCollision();
testPartialClose();
testDefaultCloseFillsNextTick();
testCloseImmediatelyFillsSameTick();
testStopOnlyExit();
testLimitOnlyExit();
testBracketCollisionLowFirstStopsFirst();
testGapThroughStopFillsAtOpen();
testExitIdModifiesPendingExit();
testFromEntryOnly();
testQtyPercentExit();
testExitReservation();
testExitBeforeEntryFillActivatesLater();
testLimitEntryFillAssumption();
testLongStopLimitEntryActivatesLimit();
testShortStopLimitEntryActivatesLimit();
testStopLimitEntryGapActivation();
testMarketableStopLimitEntryFillsAtActivation();
testTwoTickSlippageWithCentTick();
testLongTrailingStopDoesNotUseFutureHighBeforeLow();
testShortTrailingStopDoesNotUseFutureLowBeforeHigh();
testTrailingStopRequiresActivationArgument();
testTrailPointsActivatesBeforeTrailing();
testTrailPriceAndPointsUseFirstActivation();
testCalcOnOrderFillsSameBarExit();
testCalcOnOrderFillsCloseFillDoesNotReplayPriorIntrabar();
testPercentOfEquitySizingAtFill();
testPercentOfEquitySizingReservesEntryCommission();
testTradingViewTradeReturnIncludesEntryCommissionInBasis();
testPercentOfEquitySizingHonorsQuantityStep();
testLegacyPercentSizingCanBeConfigured();
testExitBeforeNextOpenEntryFillStopActivates();
testTwoExitCallsReserveAndPartiallyClose();
testBracketOcaCancelsSibling();
testOppositeEntryReversesWhenAllowed();
testPyramidingLimitRespected();
testLongAdverseExcursionDrawdown();
testShortAdverseExcursionDrawdown();
testGapAdverseMovementDrawdown();
testPartialExitDrawdownUsesRemainingSize();
testPyramidingDrawdownUsesCombinedExposure();
testOpenPositionDrawdownAndOpenPnlSeparation();
testNoTradeDrawdownIsNeutral();
testBacktestWindowKeepsWarmupAndStopsAtExactEnd();
testInsufficientPineWarmupFailsClearly();
testPineWarmupEstimateUsesInputOverrides();
testIndicatorWarmupEstimateUsesLengths();
testExplicitTradeEndDoesNotAddOneDay();
testDuplicateCandlesFailClearly();
testTradingViewReconciliationFindsEarliestDivergence();


testCertifiedManifestMatchesRuntimeRegistry();
testRunConfigPreservesRerunDataPaths();
testPublicRunContextIgnoresPremiumBarMagnifier();
testBarMagnifierOffPreservesOhlcHeuristic();
testBarMagnifierTargetBeforeStop();
testBarMagnifierStopBeforeTarget();
testBarMagnifierMissingLowerFallback();
testBarMagnifierPartialCoverage();
testBarMagnifierProcessOrdersOnCloseDoesNotReplayEarlierLowerCandles();
testBarMagnifierCalcOnOrderFillsRemainsGuarded();
testBarMagnifierMarginCallUsesLowerCandle();
testBarMagnifierMergeDedupesAndSortsLowerCandles();
testBarMagnifierLongRangeChunkPlan();
testBarMagnifierDiagnosticsLoadedRange();
testBarMagnifierLowCoverageFiniteMetrics();
testBarMagnifierCoverageUsesSelectedTradeWindow();
testBarMagnifierLowerTfRequestUsesSameFromTo();
testBarMagnifierLowerTfLimitUsesFullRange();
testBarMagnifierPartialStartGapDiagnostics();
testBarMagnifierLowerTfOverrideIsRespected();
testBarMagnifierHugeLowerTfRequestHasExplicitCapWarning();
testTradingViewBackfillLatestNProviderLimited();
testTradingViewBackfillMergeDedupesAndSortsPages();
testTradingViewBackfillStopsWhenRequestedStartReached();
testTradingViewBackfillWarningIsCleanAndMetadataSafe();
testTradingViewFreshnessConfirmedDaily();
testTradingViewFreshnessRealtimeIncluded();
testTradingViewFreshnessStaleCacheWarning();
testOneSecondIntervalNormalization();
testIntradayDateOnlyCurrentDayResolvesToNow();
testIntradayPastDateDoesNotResolveToNow();
testDailyDateOnlyDoesNotUseIntradayNowResolution();
testToNowAndLatestResolveToNow();
testRequestSecurityProviderAnchoredBars();
testNestedTrueRangePreservesPineSeriesHistory();
testDirectTaHelperHistoryReference();
testGaussianWordDoesNotReplaceGenericStrategy();
testPineEmaUsesTradingViewWarmupSeed();
testPineV6LazyAndPreservesConditionalTaCallHistory();
testPineMathRoundingMatchesTradingView();
testPinePercentSizingLocksAtSignalClose();
testDefaultMarginPreservesSimpleLongBehavior();
testExplicitZeroMarginIsPreserved();
testLowerMarginAllowsLargerNotional();
testLongMarginCallLiquidates();
testShortMarginCallLiquidates();
testNoMarginCallForNormalUnleveragedMove();
testCloseAllClosesFullPosition();
testCancelCancelsPendingExit();
testDefaultQtyFixedAndCashSizing();
testDatasetSymbolVerificationAndMismatchWarning();
testDatasetPathAndBinanceMapping();
testDatasetCleansDuplicatesInvalidAndGaps();
testDatasetThreeHourAggregation();
testDatasetCsvWorksAsBacktestSource();
testDatasetCsvWorksAsBarMagnifierLowerSource();
testDataCandidatesDeltaDoesNotReturnBinanceExact();
testScreenshotDetectionHighConfidenceAndLowConfidence();
testResolveChartDataRequestDeltaUnsupportedNoBinanceExact();
testResolveChartDataRequestPathsAndAiRequest();
testManualImportCsvValidation();
testStrictCandlesCsvValidation();
testRunConfigIncludesSelectedChartDataMetadata();
testIntradayCryptoTrendRunnerSmoke();
testGaussianChannel1hLongShortSmoke();

console.log("backtest.regression: ok");

function testNextOpenMarketFill() {
  const strategy = {
    name: "Next Open Fill Test",
    onBar(ctx) {
      if (ctx.index === 0) ctx.orders.entry("L", "long", { qty: 1 });
      if (ctx.index === 1 && ctx.position.size > 0) ctx.orders.close("L", { reason: "test_close" });
    },
  };
  const result = runBacktest({ bars, strategy, config: { startingEquity: 1000, defaultQtyPct: 100 } });
  assert.equal(result.trades.length, 1);
  assert.equal(result.trades[0].entryTime, iso(bars[1].timestamp));
  assert.equal(result.trades[0].entryPrice, bars[1].open);
  assert.equal(result.trades[0].exitTime, iso(bars[2].timestamp));
  assert.equal(result.trades[0].exitPrice, bars[2].open);
}

function testPersistentRiskExit() {
  const strategy = {
    name: "Persistent Risk Exit Test",
    onBar(ctx) {
      if (ctx.index === 0) ctx.orders.entry("L", "long", { qty: 1 });
      if (ctx.index === 1 && ctx.position.size > 0) {
        ctx.orders.exit("SL", "L", { stopPrice: 100 });
      }
    },
  };
  const result = runBacktest({ bars, strategy, config: { startingEquity: 1000, defaultQtyPct: 100 } });
  assert.equal(result.trades.length, 1);
  assert.equal(result.trades[0].exitTime, iso(bars[3].timestamp));
  assert.equal(result.trades[0].exitPrice, 100);
  assert.equal(result.trades[0].exitReason, "stop_loss");
}

function testProcessOrdersOnCloseFill() {
  const strategy = {
    name: "Process On Close Fill Test",
    onBar(ctx) {
      if (ctx.index === 0) ctx.orders.entry("L", "long", { qty: 1 });
      if (ctx.index === 1 && ctx.position.size > 0) ctx.orders.close("L", { reason: "test_close" });
    },
  };
  const result = runBacktest({
    bars,
    strategy,
    config: { startingEquity: 1000, defaultQtyPct: 100, processOrdersOnClose: true },
  });
  assert.equal(result.trades.length, 1);
  assert.equal(result.trades[0].entryTime, iso(bars[0].timestamp));
  assert.equal(result.trades[0].entryPrice, bars[0].close);
  assert.equal(result.trades[0].exitTime, iso(bars[1].timestamp));
  assert.equal(result.trades[0].exitPrice, bars[1].close);
}

function testOpenPnlExcludedFromNetProfit() {
  const strategy = {
    name: "Open PnL Exclusion Test",
    onBar(ctx) {
      if (ctx.index === 0) ctx.orders.entry("L", "long", { qty: 1 });
    },
  };
  const result = runBacktest({
    bars,
    strategy,
    config: { startingEquity: 1000, processOrdersOnClose: true, closeOpenAtEnd: false },
  });
  assert.equal(result.trades.length, 0);
  assert.equal(result.openPosition?.entryPrice, bars[0].close);
  assert.equal(result.metrics.netProfit, 0);
  assert.equal(result.metrics.totalReturnPct, 0);
  assert.equal(result.metrics.endEquity, 1000);
  assert.equal(result.metrics.openPnl, bars.at(-1).close - bars[0].close);
  assert.equal(result.metrics.accountEquity, 1000 + result.metrics.openPnl);
}

function testSlippageTicks() {
  const strategy = {
    name: "Slippage Tick Test",
    onBar(ctx) {
      if (ctx.index === 0) ctx.orders.entry("L", "long", { qty: 1 });
      if (ctx.index === 1 && ctx.position.size > 0) ctx.orders.close("L", { reason: "done" });
    },
  };
  const result = runBacktest({
    bars,
    strategy,
    config: { startingEquity: 1000, processOrdersOnClose: true, slippageTicks: 2, tickSize: 0.25 },
  });
  assert.equal(result.trades.length, 1);
  assert.equal(result.trades[0].entryPrice, bars[0].close + 0.5);
  assert.equal(result.trades[0].exitPrice, bars[1].close - 0.5);
}

function testLimitFillAssumptionTicks() {
  const limitBars = [
    bar("2025-02-01T00:00:00Z", 100, 101, 99, 100),
    bar("2025-02-01T01:00:00Z", 100, 101, 99, 100),
    bar("2025-02-01T02:00:00Z", 100, 110.24, 99, 100),
    bar("2025-02-01T03:00:00Z", 100, 110.25, 99, 100),
  ];
  const strategy = {
    name: "Limit Fill Assumption Test",
    onBar(ctx) {
      if (ctx.index === 0) ctx.orders.entry("L", "long", { qty: 1 });
      if (ctx.position.size > 0) ctx.orders.exit("TP", "L", { limitPrice: 110 });
    },
  };
  const strict = runBacktest({
    bars: limitBars,
    strategy,
    config: { startingEquity: 1000, processOrdersOnClose: true, tickSize: 0.25, backtestFillLimitsAssumptionTicks: 1 },
  });
  assert.equal(strict.trades.length, 1);
  assert.equal(strict.trades[0].exitTime, iso(limitBars[3].timestamp));

  const loose = runBacktest({
    bars: limitBars,
    strategy,
    config: { startingEquity: 1000, processOrdersOnClose: true, tickSize: 0.25, backtestFillLimitsAssumptionTicks: 0 },
  });
  assert.equal(loose.trades[0].exitTime, iso(limitBars[2].timestamp));
}

function testMonthlySharpeAndSortino() {
  const metrics = computeMetrics(100, [], [
    { timestamp: "2025-01-31T00:00:00Z", equity: 110 },
    { timestamp: "2025-02-28T00:00:00Z", equity: 99 },
    { timestamp: "2025-03-31T00:00:00Z", equity: 118.8 },
  ], null, { riskFreeRateAnnualPct: 0 });
  assert.equal(metrics.sharpeRatio, 1.85);
  assert.equal(metrics.sortinoRatio, 2.31);
}

function testSharpeSortinoEdgeCases() {
  const flat = computeMetrics(100, [], [
    { timestamp: "2025-01-31T00:00:00Z", equity: 100 },
    { timestamp: "2025-02-28T00:00:00Z", equity: 100 },
    { timestamp: "2025-03-31T00:00:00Z", equity: 100 },
  ], null, { riskFreeRateAnnualPct: 0 });
  assertFiniteRiskMetrics(flat);
  assert.equal(flat.sharpeRatio, 0);
  assert.equal(flat.sortinoRatio, 0);

  const positive = computeMetrics(100, [], [
    { timestamp: "2025-01-31T00:00:00Z", equity: 110 },
    { timestamp: "2025-02-28T00:00:00Z", equity: 121 },
    { timestamp: "2025-03-31T00:00:00Z", equity: 133.1 },
  ], null, { riskFreeRateAnnualPct: 0 });
  assertFiniteRiskMetrics(positive);
  assert.equal(positive.sharpeRatio, 0);
  assert.equal(positive.sortinoRatio, 999);

  const mixed = computeMetrics(100, [], [
    { timestamp: "2025-01-31T00:00:00Z", equity: 110 },
    { timestamp: "2025-02-28T00:00:00Z", equity: 104.5 },
    { timestamp: "2025-03-31T00:00:00Z", equity: 112.86 },
    { timestamp: "2025-04-30T00:00:00Z", equity: 110.6028 },
  ], null, { riskFreeRateAnnualPct: 0 });
  assertFiniteRiskMetrics(mixed);
  assert.equal(mixed.sharpeRatio, 1.49);
  assert.equal(mixed.sortinoRatio, 2.5);

  const oneMonth = computeMetrics(100, [], [
    { timestamp: "2025-01-31T00:00:00Z", equity: 110 },
  ], null, { riskFreeRateAnnualPct: 0 });
  assertFiniteRiskMetrics(oneMonth);
  assert.equal(oneMonth.sharpeRatio, 0);
  assert.equal(oneMonth.sortinoRatio, 0);

  const openBars = [
    bar("2025-01-31T00:00:00Z", 100, 100, 100, 100),
    bar("2025-02-28T00:00:00Z", 100, 110, 100, 110),
    bar("2025-03-31T00:00:00Z", 110, 110, 90, 90),
  ];
  const strategy = {
    name: "Open Risk Metrics",
    onBar(ctx) {
      if (ctx.index === 0) ctx.orders.entry("L", "long", { qty: 1 });
    },
  };
  const open = runBacktest({ bars: openBars, strategy, config: { startingEquity: 1000, processOrdersOnClose: true, closeOpenAtEnd: false, riskFreeRateAnnualPct: 0 } });
  assertFiniteRiskMetrics(open.metrics);
  assert.equal(open.trades.length, 0);
  assert.equal(open.metrics.netProfit, 0);
  assert.equal(open.metrics.openPnl, -10);
  assert.equal(open.metrics.endEquity, 1000);
  assert.equal(open.metrics.accountEquity, 990);
  assert.notEqual(open.metrics.sharpeRatio, 0);
  assert.notEqual(open.metrics.sortinoRatio, 0);
}

function testBuyHoldBenchmarkMetrics() {
  const benchmarkBars = [
    bar("2025-01-01T00:00:00Z", 100, 101, 99, 100),
    bar("2025-01-02T00:00:00Z", 120, 121, 119, 120),
  ];
  const strategy = {
    name: "No Trade Benchmark",
    onBar() {},
  };
  const result = runBacktest({ bars: benchmarkBars, strategy, config: { startingEquity: 1000 } });
  assert.equal(result.metrics.buyHoldReturnPct, 20);
  assert.equal(result.metrics.buyHoldProfit, 200);
  assert.equal(result.metrics.buyHoldStartPrice, 100);
  assert.equal(result.metrics.buyHoldEndPrice, 120);
  assert.equal(result.metrics.maxDrawdown, result.metrics.maxDrawdownAmount);
  assert.equal(result.metrics.sharpe, result.metrics.sharpeRatio);
  assert.equal(result.metrics.sortino, result.metrics.sortinoRatio);
  assert.equal(result.metrics.tradeCount, 0);
  assert.equal(result.metrics.netProfit, 0);
  assert.equal(result.metrics.totalReturnPct, 0);

  const warmupWindow = runBacktest({
    bars: [
      bar("2024-12-31T00:00:00Z", 80, 81, 79, 80),
      ...benchmarkBars,
    ],
    strategy,
    config: { startingEquity: 1000, tradeStart: "2025-01-01", tradeEnd: "2025-01-02" },
  });
  assert.equal(warmupWindow.metrics.buyHoldReturnPct, 20);
  assert.equal(warmupWindow.metrics.buyHoldStartPrice, 100);
  assert.equal(warmupWindow.metrics.buyHoldEndPrice, 120);

  const invalid = computeBuyHoldBenchmark([{ close: 0 }, { close: 120 }]);
  assert.equal(invalid.metrics.buyHoldReturnPct, null);
  assert.equal("buyHoldProfit" in invalid.metrics, false);
  assert.match(invalid.warning, /Buy & Hold Return unavailable/);
}

function testSameBarStopLimitCollision() {
  const collisionBars = [
    bar("2025-03-01T00:00:00Z", 100, 101, 99, 100),
    bar("2025-03-01T01:00:00Z", 100, 101, 99, 100),
    bar("2025-03-01T02:00:00Z", 100, 105, 90, 100),
  ];
  const strategy = {
    name: "Stop Limit Collision Test",
    onBar(ctx) {
      if (ctx.index === 0) ctx.orders.entry("L", "long", { qty: 1 });
      if (ctx.position.size > 0) ctx.orders.exit("BR", "L", { stopPrice: 95, limitPrice: 104 });
    },
  };
  const result = runBacktest({
    bars: collisionBars,
    strategy,
    config: { startingEquity: 1000, processOrdersOnClose: true },
  });
  assert.equal(result.trades.length, 1);
  assert.equal(result.trades[0].exitReason, "take_profit");
  assert.equal(result.trades[0].exitPrice, 104);
}

function testPartialClose() {
  const strategy = {
    name: "Partial Close Test",
    onBar(ctx) {
      if (ctx.index === 0) ctx.orders.entry("L", "long", { qty: 2 });
      if (ctx.index === 1 && ctx.position.size > 0) ctx.orders.close("L", { qtyPct: 50, reason: "half" });
      if (ctx.index === 2 && ctx.position.size > 0) ctx.orders.close("L", { reason: "rest" });
    },
  };
  const result = runBacktest({ bars, strategy, config: { startingEquity: 1000, processOrdersOnClose: true } });
  assert.equal(result.trades.length, 2);
  assert.equal(result.trades[0].quantity, 1);
  assert.equal(result.trades[1].quantity, 1);
}

function testDefaultCloseFillsNextTick() {
  const strategy = {
    name: "Default Close Timing",
    onBar(ctx) {
      if (ctx.index === 0) ctx.orders.entry("L", "long", { qty: 1 });
      if (ctx.index === 2 && ctx.position.size > 0) ctx.orders.close("L", { reason: "default_close" });
    },
  };
  const result = runBacktest({ bars, strategy, config: { startingEquity: 1000 } });
  assert.equal(result.trades[0].exitTime, iso(bars[3].timestamp));
  assert.equal(result.trades[0].exitPrice, bars[3].open);
}

function testCloseImmediatelyFillsSameTick() {
  const strategy = {
    name: "Immediate Close Timing",
    onBar(ctx) {
      if (ctx.index === 0) ctx.orders.entry("L", "long", { qty: 1 });
      if (ctx.index === 1 && ctx.position.size > 0) ctx.orders.close("L", { immediately: true, reason: "now" });
    },
  };
  const result = runBacktest({ bars, strategy, config: { startingEquity: 1000 } });
  assert.equal(result.trades[0].exitTime, iso(bars[1].timestamp));
  assert.equal(result.trades[0].exitPrice, bars[1].close);
}

function testStopOnlyExit() {
  const strategy = {
    name: "Stop Only",
    onBar(ctx) {
      if (ctx.index === 0) ctx.orders.entry("L", "long", { qty: 1 });
      if (ctx.position.size > 0) ctx.orders.exit("SL", "L", { stopPrice: 96 });
    },
  };
  const result = runBacktest({ bars, strategy, config: { startingEquity: 1000, processOrdersOnClose: true } });
  assert.equal(result.trades[0].exitReason, "stop_loss");
  assert.equal(result.trades[0].exitPrice, 96);
}

function testLimitOnlyExit() {
  const strategy = {
    name: "Limit Only",
    onBar(ctx) {
      if (ctx.index === 0) ctx.orders.entry("L", "long", { qty: 1 });
      if (ctx.position.size > 0) ctx.orders.exit("TP", "L", { limitPrice: 120 });
    },
  };
  const result = runBacktest({ bars, strategy, config: { startingEquity: 1000, processOrdersOnClose: true } });
  assert.equal(result.trades[0].exitReason, "take_profit");
  assert.equal(result.trades[0].exitPrice, 120);
}

function testBracketCollisionLowFirstStopsFirst() {
  const collisionBars = [
    bar("2025-04-01T00:00:00Z", 100, 101, 99, 100),
    bar("2025-04-01T01:00:00Z", 100, 101, 99, 100),
    bar("2025-04-01T02:00:00Z", 100, 110, 96, 100),
  ];
  const strategy = {
    name: "Low First Collision",
    onBar(ctx) {
      if (ctx.index === 0) ctx.orders.entry("L", "long", { qty: 1 });
      if (ctx.position.size > 0) ctx.orders.exit("BR", "L", { stopPrice: 98, limitPrice: 108 });
    },
  };
  const result = runBacktest({ bars: collisionBars, strategy, config: { startingEquity: 1000, processOrdersOnClose: true } });
  assert.equal(result.trades[0].exitReason, "stop_loss");
  assert.equal(result.trades[0].exitPrice, 98);
}

function testGapThroughStopFillsAtOpen() {
  const gapBars = [
    bar("2025-04-02T00:00:00Z", 100, 101, 99, 100),
    bar("2025-04-02T01:00:00Z", 100, 101, 99, 100),
    bar("2025-04-02T02:00:00Z", 90, 94, 88, 93),
  ];
  const strategy = {
    name: "Gap Stop",
    onBar(ctx) {
      if (ctx.index === 0) ctx.orders.entry("L", "long", { qty: 1 });
      if (ctx.position.size > 0) ctx.orders.exit("SL", "L", { stopPrice: 95 });
    },
  };
  const result = runBacktest({ bars: gapBars, strategy, config: { startingEquity: 1000, processOrdersOnClose: true } });
  assert.equal(result.trades[0].exitPrice, 90);
}

function testExitIdModifiesPendingExit() {
  const modBars = [
    bar("2025-04-03T00:00:00Z", 100, 101, 99, 100),
    bar("2025-04-03T01:00:00Z", 100, 101, 99, 100),
    bar("2025-04-03T02:00:00Z", 100, 104, 97, 100),
    bar("2025-04-03T03:00:00Z", 100, 110, 97, 100),
  ];
  const strategy = {
    name: "Modify Exit",
    onBar(ctx) {
      if (ctx.index === 0) ctx.orders.entry("L", "long", { qty: 1 });
      if (ctx.index === 1 && ctx.position.size > 0) {
        ctx.orders.exit("TP", "L", { limitPrice: 103 });
        ctx.orders.exit("TP", "L", { limitPrice: 108 });
      }
    },
  };
  const result = runBacktest({ bars: modBars, strategy, config: { startingEquity: 1000, processOrdersOnClose: true } });
  assert.equal(result.trades[0].exitPrice, 108);
}

function testFromEntryOnly() {
  const strategy = {
    name: "From Entry",
    onBar(ctx) {
      if (ctx.index === 0) {
        ctx.orders.entry("A", "long", { qty: 1 });
        ctx.orders.entry("B", "long", { qty: 1 });
      }
      if (ctx.position.size > 0) ctx.orders.exit("BTP", "B", { limitPrice: 120 });
    },
  };
  const result = runBacktest({ bars, strategy, config: { startingEquity: 1000, pyramiding: 1 } });
  assert.equal(result.trades.length, 1);
  assert.equal(result.trades[0].quantity, 1);
}

function testQtyPercentExit() {
  const strategy = {
    name: "Qty Percent Exit",
    onBar(ctx) {
      if (ctx.index === 0) ctx.orders.entry("L", "long", { qty: 4 });
      if (ctx.position.size > 0) ctx.orders.exit("PART", "L", { limitPrice: 120, qtyPercent: 25 });
    },
  };
  const result = runBacktest({ bars, strategy, config: { startingEquity: 1000, processOrdersOnClose: true } });
  assert.equal(result.trades[0].quantity, 1);
  assert.equal(result.openPosition.quantity, 3);
}

function testExitReservation() {
  const strategy = {
    name: "Exit Reservation",
    onBar(ctx) {
      if (ctx.index === 0) ctx.orders.entry("L", "long", { qty: 10 });
      if (ctx.position.size > 0) {
        ctx.orders.exit("E1", "L", { stopPrice: 96, qtyPercent: 60 });
        ctx.orders.exit("E2", "L", { stopPrice: 96, qtyPercent: 60 });
      }
    },
  };
  const result = runBacktest({ bars, strategy, config: { startingEquity: 2000, processOrdersOnClose: true } });
  assert.deepEqual(result.trades.map((trade) => trade.quantity), [6, 4]);
}

function testExitBeforeEntryFillActivatesLater() {
  const strategy = {
    name: "Exit Template",
    onBar(ctx) {
      if (ctx.index === 0) {
        ctx.orders.exit("TP", "L", { limitPrice: 120 });
        ctx.orders.entry("L", "long", { qty: 1 });
      }
    },
  };
  const result = runBacktest({ bars, strategy, config: { startingEquity: 1000 } });
  assert.equal(result.trades[0].exitPrice, 120);
}

function testLimitEntryFillAssumption() {
  const limitBars = [
    bar("2025-04-04T00:00:00Z", 100, 101, 99, 100),
    bar("2025-04-04T01:00:00Z", 100, 101, 99.76, 100),
    bar("2025-04-04T02:00:00Z", 100, 101, 99.75, 100),
  ];
  const strategy = {
    name: "Entry Limit Assumption",
    onBar(ctx) {
      if (ctx.index === 0) ctx.orders.entry("L", "long", { qty: 1, limitPrice: 100 });
    },
  };
  const strict = runBacktest({ bars: limitBars, strategy, config: { startingEquity: 1000, tickSize: 0.25, backtestFillLimitsAssumptionTicks: 1 } });
  assert.equal(strict.openPosition.entryTime, iso(limitBars[2].timestamp));
  const loose = runBacktest({ bars: limitBars, strategy, config: { startingEquity: 1000, tickSize: 0.25 } });
  assert.equal(loose.openPosition.entryTime, iso(limitBars[1].timestamp));
}

function testLongStopLimitEntryActivatesLimit() {
  const localBars = [
    bar("2025-04-04T00:00:00Z", 100, 101, 99, 100),
    bar("2025-04-04T01:00:00Z", 100, 106, 93, 104),
  ];
  const strategy = {
    name: "Long Stop Limit Entry",
    onBar(ctx) {
      if (ctx.index === 0) ctx.orders.entry("L", "long", { qty: 1, stopPrice: 105, limitPrice: 103 });
    },
  };
  const result = runBacktest({ bars: localBars, strategy, config: { startingEquity: 1000 } });
  assert.equal(result.openPosition.entryTime, iso(localBars[1].timestamp));
  assert.equal(result.openPosition.entryPrice, 103);
}

function testShortStopLimitEntryActivatesLimit() {
  const localBars = [
    bar("2025-04-04T00:00:00Z", 100, 101, 99, 100),
    bar("2025-04-04T01:00:00Z", 100, 107, 94, 96),
  ];
  const strategy = {
    name: "Short Stop Limit Entry",
    onBar(ctx) {
      if (ctx.index === 0) ctx.orders.entry("S", "short", { qty: 1, stopPrice: 95, limitPrice: 97 });
    },
  };
  const result = runBacktest({ bars: localBars, strategy, config: { startingEquity: 1000 } });
  assert.equal(result.openPosition.entryTime, iso(localBars[1].timestamp));
  assert.equal(result.openPosition.entryPrice, 97);
}

function testStopLimitEntryGapActivation() {
  const longBars = [
    bar("2025-04-04T00:00:00Z", 100, 101, 99, 100),
    bar("2025-04-04T01:00:00Z", 106, 107, 102, 104),
  ];
  const longStrategy = {
    name: "Long Stop Limit Gap",
    onBar(ctx) {
      if (ctx.index === 0) ctx.orders.entry("L", "long", { qty: 1, stopPrice: 105, limitPrice: 103 });
    },
  };
  const longResult = runBacktest({ bars: longBars, strategy: longStrategy, config: { startingEquity: 1000 } });
  assert.equal(longResult.openPosition.entryPrice, 103);

  const shortBars = [
    bar("2025-04-04T00:00:00Z", 100, 101, 99, 100),
    bar("2025-04-04T01:00:00Z", 94, 98, 93, 96),
  ];
  const shortStrategy = {
    name: "Short Stop Limit Gap",
    onBar(ctx) {
      if (ctx.index === 0) ctx.orders.entry("S", "short", { qty: 1, stopPrice: 95, limitPrice: 97 });
    },
  };
  const shortResult = runBacktest({ bars: shortBars, strategy: shortStrategy, config: { startingEquity: 1000 } });
  assert.equal(shortResult.openPosition.entryPrice, 97);
}

function testMarketableStopLimitEntryFillsAtActivation() {
  const longBars = [
    bar("2025-04-04T00:00:00Z", 100, 101, 99, 100),
    bar("2025-04-04T01:00:00Z", 100, 106, 99, 104),
  ];
  const longStrategy = {
    name: "Long Marketable Stop Limit",
    onBar(ctx) {
      if (ctx.index === 0) ctx.orders.entry("L", "long", { qty: 1, stopPrice: 105, limitPrice: 107 });
    },
  };
  const longResult = runBacktest({ bars: longBars, strategy: longStrategy, config: { startingEquity: 1000 } });
  assert.equal(longResult.openPosition.entryPrice, 105);

  const shortBars = [
    bar("2025-04-04T00:00:00Z", 100, 101, 99, 100),
    bar("2025-04-04T01:00:00Z", 100, 101, 94, 96),
  ];
  const shortStrategy = {
    name: "Short Marketable Stop Limit",
    onBar(ctx) {
      if (ctx.index === 0) ctx.orders.entry("S", "short", { qty: 1, stopPrice: 95, limitPrice: 93 });
    },
  };
  const shortResult = runBacktest({ bars: shortBars, strategy: shortStrategy, config: { startingEquity: 1000 } });
  assert.equal(shortResult.openPosition.entryPrice, 95);
}

function testTwoTickSlippageWithCentTick() {
  const strategy = {
    name: "Cent Tick Slippage",
    onBar(ctx) {
      if (ctx.index === 0) ctx.orders.entry("S", "short", { qty: 1 });
      if (ctx.index === 1 && ctx.position.size < 0) ctx.orders.close("S", { reason: "done" });
    },
  };
  const result = runBacktest({
    bars,
    strategy,
    config: { startingEquity: 1000, processOrdersOnClose: true, slippageTicks: 2, tickSize: 0.01 },
  });
  assert.equal(result.trades[0].entryPrice, bars[0].close - 0.02);
  assert.equal(result.trades[0].exitPrice, bars[1].close + 0.02);
}

function testLongTrailingStopDoesNotUseFutureHighBeforeLow() {
  const localBars = [
    bar("2025-04-04T00:00:00Z", 100, 100, 100, 100),
    bar("2025-04-04T01:00:00Z", 100, 120, 94, 110),
  ];
  const strategy = {
    name: "Long Trail No Future High",
    onBar(ctx) {
      if (ctx.index === 0) {
        ctx.orders.exit("TR", "L", { trailPrice: 100, trailOffset: 5 });
        ctx.orders.entry("L", "long", { qty: 1 });
      }
    },
  };
  const result = runBacktest({ bars: localBars, strategy, config: { startingEquity: 1000, processOrdersOnClose: true } });
  assert.equal(result.trades.length, 1);
  assert.equal(result.trades[0].exitReason, "trailing_stop");
  assert.equal(result.trades[0].exitPrice, 95);
}

function testShortTrailingStopDoesNotUseFutureLowBeforeHigh() {
  const localBars = [
    bar("2025-04-04T00:00:00Z", 100, 100, 100, 100),
    bar("2025-04-04T01:00:00Z", 100, 106, 80, 90),
  ];
  const strategy = {
    name: "Short Trail No Future Low",
    onBar(ctx) {
      if (ctx.index === 0) {
        ctx.orders.exit("TR", "S", { trailPrice: 100, trailOffset: 5 });
        ctx.orders.entry("S", "short", { qty: 1 });
      }
    },
  };
  const result = runBacktest({ bars: localBars, strategy, config: { startingEquity: 1000, processOrdersOnClose: true } });
  assert.equal(result.trades.length, 1);
  assert.equal(result.trades[0].exitReason, "trailing_stop");
  assert.equal(result.trades[0].exitPrice, 105);
}

function testTrailingStopRequiresActivationArgument() {
  const localBars = [
    bar("2025-04-04T00:00:00Z", 100, 100, 100, 100),
    bar("2025-04-04T01:00:00Z", 100, 120, 90, 110),
  ];
  const strategy = {
    name: "Trail Offset Alone Ignored",
    onBar(ctx) {
      if (ctx.index === 0) {
        ctx.orders.exit("TR", "L", { trailOffset: 5 });
        ctx.orders.entry("L", "long", { qty: 1 });
      }
    },
  };
  const result = runBacktest({ bars: localBars, strategy, config: { startingEquity: 1000, processOrdersOnClose: true } });
  assert.equal(result.trades.length, 0);
  assert.equal(result.openPosition.quantity, 1);
}

function testTrailPointsActivatesBeforeTrailing() {
  const localBars = [
    bar("2025-04-04T00:00:00Z", 100, 100, 100, 100),
    bar("2025-04-04T01:00:00Z", 100, 120, 94, 110),
  ];
  const strategy = {
    name: "Trail Points Activation",
    onBar(ctx) {
      if (ctx.index === 0) {
        ctx.orders.exit("TR", "L", { trailPoints: 10, trailOffset: 5 });
        ctx.orders.entry("L", "long", { qty: 1 });
      }
    },
  };
  const result = runBacktest({ bars: localBars, strategy, config: { startingEquity: 1000, processOrdersOnClose: true, tickSize: 1 } });
  assert.equal(result.trades.length, 1);
  assert.equal(result.trades[0].exitReason, "trailing_stop");
  assert.equal(result.trades[0].exitPrice, 115);
}

function testTrailPriceAndPointsUseFirstActivation() {
  const localBars = [
    bar("2025-04-04T00:00:00Z", 100, 100, 100, 100),
    bar("2025-04-04T01:00:00Z", 100, 112, 94, 106),
  ];
  const strategy = {
    name: "Trail First Activation",
    onBar(ctx) {
      if (ctx.index === 0) {
        ctx.orders.exit("TR", "L", { trailPrice: 120, trailPoints: 10, trailOffset: 5 });
        ctx.orders.entry("L", "long", { qty: 1 });
      }
    },
  };
  const result = runBacktest({ bars: localBars, strategy, config: { startingEquity: 1000, processOrdersOnClose: true, tickSize: 1 } });
  assert.equal(result.trades.length, 1);
  assert.equal(result.trades[0].exitReason, "trailing_stop");
  assert.equal(result.trades[0].exitPrice, 107);
}

function testCalcOnOrderFillsSameBarExit() {
  const sameBar = [
    bar("2025-04-05T00:00:00Z", 100, 101, 99, 100),
    bar("2025-04-05T01:00:00Z", 100, 105, 90, 100),
    bar("2025-04-05T02:00:00Z", 100, 101, 100, 100),
  ];
  const strategy = {
    name: "Calc On Fill",
    onBar(ctx) {
      if (ctx.index === 0 && ctx.position.size === 0) ctx.orders.entry("L", "long", { qty: 1 });
      if (ctx.position.size > 0) ctx.orders.exit("SL", "L", { stopPrice: 99 });
    },
  };
  const without = runBacktest({ bars: sameBar, strategy, config: { startingEquity: 1000, calcOnOrderFills: false } });
  const withRecalc = runBacktest({ bars: sameBar, strategy, config: { startingEquity: 1000, calcOnOrderFills: true } });
  assert.equal(without.trades.length, 0);
  assert.equal(withRecalc.trades.length, 1);
  assert.equal(withRecalc.trades[0].exitTime, iso(sameBar[1].timestamp));
}

function testCalcOnOrderFillsCloseFillDoesNotReplayPriorIntrabar() {
  const closeFillBars = [
    bar("2025-04-06T00:00:00Z", 100, 110, 90, 100),
    bar("2025-04-06T01:00:00Z", 100, 101, 94, 96),
  ];
  const strategy = {
    name: "Calc Close Fill Timing",
    onBar(ctx) {
      if (ctx.index === 0 && ctx.position.size === 0) ctx.orders.entry("L", "long", { qty: 1 });
      if (ctx.position.size > 0) ctx.orders.exit("X", "L", { stopPrice: 95, limitPrice: 105 });
    },
  };
  const result = runBacktest({
    bars: closeFillBars,
    strategy,
    config: { startingEquity: 1000, processOrdersOnClose: true, calcOnOrderFills: true },
  });
  assert.equal(result.trades.length, 1);
  assert.equal(result.trades[0].exitTime, iso(closeFillBars[1].timestamp));
  assert.equal(result.config.tradingViewParityWarnings.some((warning) => warning.includes("does not replay pre-close")), true);
}

function testPercentOfEquitySizingAtFill() {
  const strategy = {
    name: "Percent Sizing",
    onBar(ctx) {
      if (ctx.index === 0) ctx.orders.entry("L", "long");
    },
  };
  const result = runBacktest({
    bars,
    strategy,
    config: { startingEquity: 1000, defaultQtyType: "percent_of_equity", defaultQtyValue: 50 },
  });
  assert.equal(round(result.openPosition.quantity, 8), round((1000 * 0.5) / bars[1].open, 8));
}

function testPercentOfEquitySizingReservesEntryCommission() {
  const strategy = {
    name: "Commission Aware Percent Sizing",
    onBar(ctx) {
      if (ctx.index === 0) ctx.orders.entry("L", "long");
    },
  };
  const result = runBacktest({
    bars,
    strategy,
    config: {
      startingEquity: 1000,
      defaultQtyType: "percent_of_equity",
      defaultQtyValue: 50,
      commissionRate: 0.001,
    },
  });
  assert.equal(round(result.openPosition.quantity, 8), round((1000 * 0.5) / (bars[1].open * 1.001), 8));
  assert.equal(result.config.commissionAwarePercentSizing, true);
}

function testTradingViewTradeReturnIncludesEntryCommissionInBasis() {
  const localBars = [
    bar("2025-01-01T00:00:00Z", 100, 101, 99, 100),
    bar("2025-01-02T00:00:00Z", 100, 101, 99, 100),
    bar("2025-01-03T00:00:00Z", 110, 111, 109, 110),
  ];
  const strategy = {
    name: "TradingView Return Basis",
    onBar(ctx) {
      if (ctx.index === 0) ctx.orders.entry("L", "long", { qty: 1 });
      if (ctx.index === 1 && ctx.position.size > 0) ctx.orders.close("L");
    },
  };
  const result = runBacktest({
    bars: localBars,
    strategy,
    config: { startingEquity: 1000, commissionRate: 0.001 },
  });
  assert.equal(result.trades.length, 1);
  const trade = result.trades[0];
  assert.equal(trade.netPnlRaw, 9.79);
  assert.equal(trade.entryCommission, 0.1);
  assert.equal(trade.exitCommission, 0.11);
  assert.equal(trade.returnBasis, 100.1);
  assert.equal(trade.pnlPct, 9.78);
}

function testPercentOfEquitySizingHonorsQuantityStep() {
  const strategy = {
    name: "Commission Aware Step Sizing",
    onBar(ctx) {
      if (ctx.index === 0) ctx.orders.entry("L", "long");
    },
  };
  const result = runBacktest({
    bars,
    strategy,
    config: {
      startingEquity: 1000,
      defaultQtyType: "percent_of_equity",
      defaultQtyValue: 50,
      commissionRate: 0.001,
      quantityStep: 0.01,
    },
  });
  const raw = (1000 * 0.5) / (bars[1].open * 1.001);
  assert.equal(round(result.openPosition.quantity, 8), round(Math.floor(raw / 0.01) * 0.01, 8));
}

function testLegacyPercentSizingCanBeConfigured() {
  const strategy = {
    name: "Legacy Percent Sizing",
    onBar(ctx) {
      if (ctx.index === 0) ctx.orders.entry("L", "long");
    },
  };
  const result = runBacktest({
    bars,
    strategy,
    config: {
      startingEquity: 1000,
      defaultQtyType: "percent_of_equity",
      defaultQtyValue: 50,
      commissionRate: 0.001,
      commissionAwarePercentSizing: false,
    },
  });
  assert.equal(round(result.openPosition.quantity, 8), round((1000 * 0.5) / bars[1].open, 8));
}

function testExitBeforeNextOpenEntryFillStopActivates() {
  const localBars = [
    bar("2025-05-01T00:00:00Z", 100, 101, 99, 100),
    bar("2025-05-01T01:00:00Z", 100, 110, 94, 105),
    bar("2025-05-01T02:00:00Z", 105, 106, 100, 102),
  ];
  const strategy = {
    name: "Pre Entry Stop Template",
    onBar(ctx) {
      if (ctx.index === 0) {
        ctx.orders.entry("L", "long", { qty: 1 });
        ctx.orders.exit("X", "L", { stopPrice: 95 });
      }
    },
  };
  const result = runBacktest({ bars: localBars, strategy, config: { startingEquity: 1000 } });
  assert.equal(result.trades.length, 1);
  assert.equal(result.trades[0].entryTime, iso(localBars[1].timestamp));
  assert.equal(result.trades[0].exitTime, iso(localBars[1].timestamp));
  assert.equal(result.trades[0].exitPrice, 95);
}

function testTwoExitCallsReserveAndPartiallyClose() {
  const localBars = [
    bar("2025-05-02T00:00:00Z", 100, 101, 99, 100),
    bar("2025-05-02T01:00:00Z", 100, 101, 99, 100),
    bar("2025-05-02T02:00:00Z", 100, 106, 99, 105),
    bar("2025-05-02T03:00:00Z", 105, 112, 104, 110),
  ];
  const strategy = {
    name: "Separate Exit Reservations",
    onBar(ctx) {
      if (ctx.index === 0) ctx.orders.entry("L", "long", { qty: 10 });
      if (ctx.index === 1 && ctx.position.size > 0) {
        ctx.orders.exit("E1", "L", { limitPrice: 105, qty: 4 });
        ctx.orders.exit("E2", "L", { limitPrice: 110, qtyPercent: 60 });
      }
    },
  };
  const result = runBacktest({ bars: localBars, strategy, config: { startingEquity: 2000, processOrdersOnClose: true } });
  assert.deepEqual(result.trades.map((trade) => trade.quantity), [4, 6]);
  assert.equal(result.openPosition, null);
}

function testBracketOcaCancelsSibling() {
  const localBars = [
    bar("2025-05-03T00:00:00Z", 100, 101, 99, 100),
    bar("2025-05-03T01:00:00Z", 100, 101, 99, 100),
    bar("2025-05-03T02:00:00Z", 100, 106, 96, 104),
    bar("2025-05-03T03:00:00Z", 104, 105, 90, 91),
  ];
  const strategy = {
    name: "OCA Bracket",
    onBar(ctx) {
      if (ctx.index === 0) ctx.orders.entry("L", "long", { qty: 1 });
      if (ctx.position.size > 0) ctx.orders.exit("BR", "L", { limitPrice: 105, stopPrice: 95 });
    },
  };
  const result = runBacktest({ bars: localBars, strategy, config: { startingEquity: 1000, processOrdersOnClose: true } });
  assert.equal(result.trades.length, 1);
  assert.equal(result.trades[0].exitReason, "take_profit");
  assert.equal(result.trades[0].exitPrice, 105);
}

function testOppositeEntryReversesWhenAllowed() {
  const strategy = {
    name: "Reversal Entry",
    onBar(ctx) {
      if (ctx.index === 0) ctx.orders.entry("L", "long", { qty: 1 });
      if (ctx.index === 1 && ctx.position.size > 0) ctx.orders.entry("S", "short", { qty: 2 });
    },
  };
  const result = runBacktest({ bars, strategy, config: { startingEquity: 1000, processOrdersOnClose: true } });
  assert.equal(result.trades.length, 1);
  assert.equal(result.trades[0].exitReason, "reversal");
  assert.equal(result.openPosition.side, "short");
  assert.equal(result.openPosition.quantity, 2);
}

function testPyramidingLimitRespected() {
  const strategy = {
    name: "Pyramiding Limit",
    onBar(ctx) {
      if (ctx.index === 0) {
        ctx.orders.entry("A", "long", { qty: 1 });
        ctx.orders.entry("B", "long", { qty: 1 });
        ctx.orders.entry("C", "long", { qty: 1 });
      }
    },
  };
  const result = runBacktest({ bars, strategy, config: { startingEquity: 1000, processOrdersOnClose: true, pyramiding: 1 } });
  assert.equal(result.openPosition.quantity, 2);
}

function testLongAdverseExcursionDrawdown() {
  const localBars = [
    bar("2025-06-01T00:00:00Z", 100, 100, 100, 100),
    bar("2025-06-02T00:00:00Z", 100, 110, 80, 105),
  ];
  const strategy = {
    name: "Long Adverse Excursion Drawdown",
    onBar(ctx) {
      if (ctx.index === 0) ctx.orders.entry("L", "long", { qty: 1 });
    },
  };
  const result = runBacktest({ bars: localBars, strategy, config: { startingEquity: 1000, processOrdersOnClose: true, closeOpenAtEnd: true } });
  assertFiniteDrawdown(result);
  assert.equal(result.metrics.maxDrawdownAmount, 20);
  assert.equal(result.metrics.maxDrawdownPct, 2);
  assert.equal(result.trades.length, 1);
}

function testShortAdverseExcursionDrawdown() {
  const localBars = [
    bar("2025-06-03T00:00:00Z", 100, 100, 100, 100),
    bar("2025-06-04T00:00:00Z", 100, 120, 90, 98),
  ];
  const strategy = {
    name: "Short Adverse Excursion Drawdown",
    onBar(ctx) {
      if (ctx.index === 0) ctx.orders.entry("S", "short", { qty: 1 });
    },
  };
  const result = runBacktest({ bars: localBars, strategy, config: { startingEquity: 1000, processOrdersOnClose: true, closeOpenAtEnd: true } });
  assertFiniteDrawdown(result);
  assert.equal(result.metrics.maxDrawdownAmount, 20);
  assert.equal(result.metrics.maxDrawdownPct, 2);
  assert.equal(result.trades.length, 1);
}

function testGapAdverseMovementDrawdown() {
  const localBars = [
    bar("2025-06-05T00:00:00Z", 100, 100, 100, 100),
    bar("2025-06-06T00:00:00Z", 80, 85, 80, 84),
  ];
  const strategy = {
    name: "Gap Adverse Drawdown",
    onBar(ctx) {
      if (ctx.index === 0) ctx.orders.entry("L", "long", { qty: 1 });
    },
  };
  const result = runBacktest({ bars: localBars, strategy, config: { startingEquity: 1000, processOrdersOnClose: true, closeOpenAtEnd: true } });
  assertFiniteDrawdown(result);
  assert.equal(result.metrics.maxDrawdownAmount, 20);
  assert.equal(result.metrics.maxDrawdownPct, 2);
}

function testPartialExitDrawdownUsesRemainingSize() {
  const localBars = [
    bar("2025-06-07T00:00:00Z", 100, 100, 100, 100),
    bar("2025-06-08T00:00:00Z", 100, 100, 100, 100),
    bar("2025-06-09T00:00:00Z", 100, 105, 80, 100),
  ];
  const strategy = {
    name: "Partial Exit Drawdown",
    onBar(ctx) {
      if (ctx.index === 0) ctx.orders.entry("L", "long", { qty: 2 });
      if (ctx.index === 1 && ctx.position.size > 0) ctx.orders.close("L", { qtyPercent: 50, reason: "half" });
    },
  };
  const result = runBacktest({ bars: localBars, strategy, config: { startingEquity: 1000, processOrdersOnClose: true, closeOpenAtEnd: true } });
  assertFiniteDrawdown(result);
  assert.equal(result.metrics.maxDrawdownAmount, 20);
  assert.equal(result.metrics.maxDrawdownPct, 2);
  assert.equal(result.trades.length, 2);
  assert.deepEqual(result.trades.map((trade) => trade.quantity), [1, 1]);
}

function testPyramidingDrawdownUsesCombinedExposure() {
  const localBars = [
    bar("2025-06-10T00:00:00Z", 100, 100, 100, 100),
    bar("2025-06-11T00:00:00Z", 100, 100, 100, 100),
    bar("2025-06-12T00:00:00Z", 100, 105, 80, 100),
  ];
  const strategy = {
    name: "Pyramiding Drawdown",
    onBar(ctx) {
      if (ctx.index === 0) ctx.orders.entry("A", "long", { qty: 1 });
      if (ctx.index === 1) ctx.orders.entry("B", "long", { qty: 1 });
    },
  };
  const result = runBacktest({ bars: localBars, strategy, config: { startingEquity: 1000, processOrdersOnClose: true, closeOpenAtEnd: true, pyramiding: 1 } });
  assertFiniteDrawdown(result);
  assert.equal(result.metrics.maxDrawdownAmount, 40);
  assert.equal(result.metrics.maxDrawdownPct, 4);
  assert.equal(result.trades.length, 2);
}

function testOpenPositionDrawdownAndOpenPnlSeparation() {
  const localBars = [
    bar("2025-06-13T00:00:00Z", 100, 100, 100, 100),
    bar("2025-06-14T00:00:00Z", 100, 100, 80, 90),
  ];
  const strategy = {
    name: "Open Position Drawdown Separation",
    onBar(ctx) {
      if (ctx.index === 0) ctx.orders.entry("L", "long", { qty: 1 });
    },
  };
  const result = runBacktest({ bars: localBars, strategy, config: { startingEquity: 1000, processOrdersOnClose: true, closeOpenAtEnd: false } });
  assertFiniteDrawdown(result);
  assert.equal(result.trades.length, 0);
  assert.equal(result.metrics.netProfit, 0);
  assert.equal(result.metrics.openPnl, -10);
  assert.equal(result.metrics.endEquity, 1000);
  assert.equal(result.metrics.accountEquity, 990);
  assert.equal(result.metrics.maxDrawdownAmount, 10);
  assert.equal(result.metrics.maxDrawdownPct, 1);
}

function testNoTradeDrawdownIsNeutral() {
  const strategy = {
    name: "No Trade Drawdown",
    onBar() {},
  };
  const result = runBacktest({ bars, strategy, config: { startingEquity: 1000, processOrdersOnClose: true } });
  assertFiniteDrawdown(result);
  assert.equal(result.metrics.maxDrawdownAmount, 0);
  assert.equal(result.metrics.maxDrawdownPct, 0);
  assert.equal(result.metrics.tradeCount, 0);
}

function testBacktestWindowKeepsWarmupAndStopsAtExactEnd() {
  const localBars = Array.from({ length: 7 }, (_, index) =>
    bar(`2025-01-01T0${index}:00:00Z`, 100 + index, 102 + index, 99 + index, 101 + index),
  );
  const selected = selectBacktestBars(localBars, {
    from: "2025-01-01T02:00:00Z",
    to: "2025-01-01T05:00:00Z",
    warmupBars: 1,
  });
  assert.deepEqual(selected.map((item) => item.timestamp), [
    "2025-01-01T01:00:00Z",
    "2025-01-01T02:00:00Z",
    "2025-01-01T03:00:00Z",
    "2025-01-01T04:00:00Z",
  ]);
  const result = runBacktest({
    bars: selected,
    strategy: { name: "Windowed Equity", onBar() {} },
    config: {
      startingEquity: 1000,
      tradeStart: "2025-01-01T02:00:00Z",
      tradeEnd: "2025-01-01T05:00:00Z",
    },
  });
  assert.deepEqual(result.equityCurve.map((point) => point.timestamp), [
    "2025-01-01T02:00:00.000Z",
    "2025-01-01T03:00:00.000Z",
    "2025-01-01T04:00:00.000Z",
  ]);
}

function testInsufficientPineWarmupFailsClearly() {
  const localBars = [
    bar("2024-01-01T00:00:00Z", 100, 101, 99, 100),
    bar("2024-01-02T00:00:00Z", 100, 101, 99, 100),
    bar("2024-01-03T00:00:00Z", 100, 101, 99, 100),
  ];
  assert.throws(
    () => selectBacktestBars(localBars, {
      from: "2024-01-02",
      to: "2024-01-04",
      warmupBars: 10,
      requiredWarmupBars: 2,
      strictWarmupValidation: true,
    }),
    /requires at least 2 bars.*provides 1/u,
  );
}

function testPineWarmupEstimateUsesInputOverrides() {
  const pineSource = `//@version=6
strategy("Warmup")
slow = input.int(120, "Slow")
signal = close > close[slow] and close > high[2]`;
  assert.equal(estimatePineHistoryBars(pineSource), 120);
  assert.equal(estimatePineHistoryBars(pineSource, { slow: 90 }), 90);
  const context = buildRunContext({
    strategyName: "pine:auto",
    source: "dataset",
    symbol: "BTCUSDT",
    interval: "1d",
    from: "2018-01-01",
  }, { pineSource, params: { slow: 90 } });
  assert.equal(context.dataRequest.requiredWarmupBars, 90);
  assert.equal(context.dataRequest.strictWarmupValidation, true);
}

function testIndicatorWarmupEstimateUsesLengths() {
  const pineSource = `//@version=6
strategy("Indicator warmup")
slow = input.int(100, "Slow")
trend = ta.ema(close, slow)
breakout = ta.highest(high, 55)
volatility = ta.atr(20)`;
  assert.equal(estimatePineHistoryBars(pineSource), 175);
  assert.equal(estimatePineHistoryBars(pineSource, { slow: 80 }), 155);
}

function testExplicitTradeEndDoesNotAddOneDay() {
  const localBars = Array.from({ length: 5 }, (_, index) =>
    bar(`2025-01-01T0${index}:00:00Z`, 100, 102, 98, 100),
  );
  const strategy = {
    name: "Exact End Boundary",
    onBar(ctx) {
      if (ctx.index === 2) ctx.orders.entry("L", "long", { qty: 1 });
    },
  };
  const result = runBacktest({
    bars: localBars,
    strategy,
    config: { startingEquity: 1000, tradeEnd: "2025-01-01T01:30:00Z" },
  });
  assert.equal(result.openPosition, null);
  assert.equal(result.trades.length, 0);
}

function testDuplicateCandlesFailClearly() {
  const duplicate = bar("2025-01-01T00:00:00Z", 100, 101, 99, 100);
  assert.throws(() => runBacktest({
    bars: [duplicate, { ...duplicate, close: 100.5 }],
    strategy: { name: "Duplicate Guard", onBar() {} },
    config: { startingEquity: 1000 },
  }), /Duplicate candle timestamp/u);
}

function testTradingViewReconciliationFindsEarliestDivergence() {
  const engine = normalizeEngineTrades(parseCsvRows([
    "side,entry_time,exit_time,entry_price,exit_price,quantity,net_pnl",
    "long,2025-01-01T00:00:00Z,2025-01-02T00:00:00Z,100,110,1,10",
    "short,2025-01-03T00:00:00Z,2025-01-04T00:00:00Z,120,115,2,10",
  ].join("\n")));
  const tradingView = normalizeTradingViewTrades(parseCsvRows([
    "Trade #,Type,Date/Time,Price,Position size (qty),Net P&L",
    "1,Entry long,2025-01-01T00:00:00Z,100,1,",
    "1,Exit long,2025-01-02T00:00:00Z,110,1,10",
    "2,Entry short,2025-01-03T00:00:00Z,120,2,",
    "2,Exit short,2025-01-04T01:00:00Z,115,2,10",
  ].join("\n")));
  const trades = reconcileTrades(engine, tradingView, { timestampToleranceMs: 0 });
  assert.equal(trades.tradeCountMatchPct, 100);
  assert.equal(trades.tradeByTradeMatchPct, 50);
  assert.equal(trades.firstDivergence.tradeIndex, 2);
  assert.deepEqual(trades.firstDivergence.differences, ["exit_time"]);

  const signals = reconcileSignals(
    parseCsvRows("time,signal,ema\n2025-01-01T00:00:00Z,true,100\n2025-01-02T00:00:00Z,false,101"),
    parseCsvRows("time,signal,ema\n2025-01-01T00:00:00Z,true,100\n2025-01-02T00:00:00Z,true,101"),
  );
  assert.equal(signals.firstDivergence.time, "2025-01-02T00:00:00.000Z");
  assert.deepEqual(signals.firstDivergence.differences, ["signal"]);
}





function testCertifiedManifestMatchesRuntimeRegistry() {
  const manifest = JSON.parse(readFileSync("src/runtime/manifests/TV_PARITY_SAFE_V1.json", "utf8"));
  assert.equal((manifest.supportedInputs ?? []).includes("input.active"), false,
    "active is an input.* parameter in Pine v6, not an input.active() function");
  const certifiedNames = new Set([
    ...(manifest.supportedIndicators ?? []),
    ...(manifest.supportedMath ?? []),
    ...(manifest.supportedInputs ?? []),
    ...(manifest.supportedStrings ?? []),
    ...(manifest.supportedMTF ?? []),
    ...(manifest.supportedVariables ?? []),
  ]);
  for (const name of certifiedNames) {
    const registry = supportedPineHelpers[name];
    if (registry) assert.equal(registry.status, "supported", `${name} is certified but runtime registry marks it ${registry.status}`);
  }
  for (const [name, registry] of Object.entries(supportedPineHelpers)) {
    if (registry.status !== "supported") {
      assert.equal(certifiedNames.has(name), false, `${name} is ${registry.status} but appears in the certified manifest`);
    }
  }
}

function testRunConfigPreservesRerunDataPaths() {
  const dataset = buildRunContext({
    source: "dataset",
    datasetPath: "data/datasets/binance_spot/BTCUSDT/1h/fixed",
    symbol: "BINANCE:BTCUSDT",
    from: "2024-01-01",
    to: "2024-01-31",
  });
  assert.equal(dataset.runConfig.datasetPath, "data/datasets/binance_spot/BTCUSDT/1h/fixed");
  const csv = buildRunContext({ source: "csv", csvPath: "data/fixed.csv", symbol: "BTCUSDT" });
  assert.equal(csv.runConfig.csvPath, "data/fixed.csv");
}

function testPublicRunContextIgnoresPremiumBarMagnifier() {
  const context = buildRunContext({
    source: "sample",
    symbol: "BTCUSDT",
    interval: "1h",
    useBarMagnifier: true,
    barMagnifierLowerTimeframe: "5m",
  }, { pineSource: `strategy("No Premium", use_bar_magnifier=true)`, params: {} });
  assert.equal(context.backtestConfig.useBarMagnifier, false);
  assert.equal(context.runConfig.useBarMagnifier, false);
  assert.equal(context.runConfig.requestedBarMagnifier, true);
  assert.match(context.backtestConfig.tradingViewParityWarnings.join(" "), /premium feature/);
}

function testBarMagnifierOffPreservesOhlcHeuristic() {
  const { higherBars, strategy } = ambiguousBracketFixture();
  const result = runBacktest({ bars: higherBars, strategy, config: { startingEquity: 1000, processOrdersOnClose: true } });
  assert.equal(result.trades.length, 1);
  assert.equal(result.trades[0].exitReason, "stop_loss");
  assert.equal(result.trades[0].exitPrice, 95);
  assert.equal(result.barMagnifierMode, "off");
}

function testBarMagnifierTargetBeforeStop() {
  const { higherBars, strategy } = ambiguousBracketFixture();
  const lowerBars = [
    bar("2025-08-01T01:00:00Z", 100, 106, 100, 106),
    bar("2025-08-01T01:05:00Z", 106, 106, 94, 94),
  ];
  const result = runBacktest({
    bars: higherBars,
    strategy,
    config: { startingEquity: 1000, processOrdersOnClose: true, useBarMagnifier: true, timeframe: "1h", barMagnifierLowerTimeframe: "5m", barMagnifierLowerBars: lowerBars },
  });
  assert.equal(result.trades.length, 1);
  assert.equal(result.trades[0].exitReason, "take_profit");
  assert.equal(result.trades[0].exitPrice, 105);
  assert.equal(result.barMagnifierMode, "lower_tf");
  assert.equal(result.barMagnifierCoveragePct, 50);
  assert.equal(result.barMagnifierFallbackBars, 1);
}

function testBarMagnifierStopBeforeTarget() {
  const { higherBars, strategy } = ambiguousBracketFixture();
  const lowerBars = [
    bar("2025-08-01T01:00:00Z", 100, 100, 94, 94),
    bar("2025-08-01T01:05:00Z", 94, 106, 94, 106),
  ];
  const result = runBacktest({
    bars: higherBars,
    strategy,
    config: { startingEquity: 1000, processOrdersOnClose: true, useBarMagnifier: true, timeframe: "1h", barMagnifierLowerTimeframe: "5m", barMagnifierLowerBars: lowerBars },
  });
  assert.equal(result.trades.length, 1);
  assert.equal(result.trades[0].exitReason, "stop_loss");
  assert.equal(result.trades[0].exitPrice, 95);
}

function testBarMagnifierMissingLowerFallback() {
  const { higherBars, strategy } = ambiguousBracketFixture();
  const result = runBacktest({
    bars: higherBars,
    strategy,
    config: { startingEquity: 1000, processOrdersOnClose: true, useBarMagnifier: true, timeframe: "1h", barMagnifierLowerTimeframe: "5m", barMagnifierLowerBars: [] },
  });
  assert.equal(result.barMagnifierMode, "ohlc_fallback");
  assert.equal(result.barMagnifierFallbackBars, higherBars.length);
  assert.equal(result.trades[0].exitReason, "stop_loss");
}

function testBarMagnifierPartialCoverage() {
  const higherBars = [
    bar("2025-08-02T00:00:00Z", 100, 100, 100, 100),
    bar("2025-08-02T01:00:00Z", 100, 105, 95, 100),
    bar("2025-08-02T02:00:00Z", 100, 105, 95, 100),
  ];
  const result = runBacktest({
    bars: higherBars,
    strategy: { name: "No Orders", onBar() {} },
    config: { startingEquity: 1000, useBarMagnifier: true, timeframe: "1h", barMagnifierLowerTimeframe: "5m", barMagnifierLowerBars: [bar("2025-08-02T01:05:00Z", 100, 101, 99, 100)] },
  });
  assert.equal(result.barMagnifierBarsTotal, 3);
  assert.equal(result.barMagnifierBarsWithLowerTf, 1);
  assert.equal(result.barMagnifierFallbackBars, 2);
  assert.equal(result.barMagnifierCoveragePct, 33.33);
  assert.equal(result.barMagnifierWarnings.some((warning) => warning.includes("coverage is incomplete")), true);
}

function testBarMagnifierProcessOrdersOnCloseDoesNotReplayEarlierLowerCandles() {
  const higherBars = [
    bar("2025-08-03T00:00:00Z", 100, 100, 100, 100),
    bar("2025-08-03T01:00:00Z", 100, 110, 90, 100),
  ];
  const strategy = {
    name: "Close Fill No Replay",
    onBar(ctx) {
      if (ctx.index === 1) {
        ctx.orders.entry("L", "long", { qty: 1 });
        ctx.orders.exit("X", "L", { stopPrice: 95, limitPrice: 105 });
      }
    },
  };
  const result = runBacktest({
    bars: higherBars,
    strategy,
    config: {
      startingEquity: 1000,
      processOrdersOnClose: true,
      useBarMagnifier: true,
      timeframe: "1h",
      barMagnifierLowerTimeframe: "5m",
      barMagnifierLowerBars: [bar("2025-08-03T01:05:00Z", 100, 110, 90, 100)],
    },
  });
  assert.equal(result.trades.length, 0);
  assert.equal(result.openPosition.side, "long");
}

function testBarMagnifierCalcOnOrderFillsRemainsGuarded() {
  const { higherBars, strategy } = ambiguousBracketFixture();
  const result = runBacktest({
    bars: higherBars,
    strategy,
    config: {
      startingEquity: 1000,
      processOrdersOnClose: true,
      calcOnOrderFills: true,
      maxRecalculationsPerBar: 4,
      useBarMagnifier: true,
      timeframe: "1h",
      barMagnifierLowerTimeframe: "5m",
      barMagnifierLowerBars: [bar("2025-08-01T01:00:00Z", 100, 106, 100, 106)],
    },
  });
  assert.equal(result.trades.length, 1);
  assert.equal(Number.isFinite(result.metrics.netProfit), true);
}

function testBarMagnifierMarginCallUsesLowerCandle() {
  const higherBars = [
    bar("2025-08-04T00:00:00Z", 100, 100, 100, 100),
    bar("2025-08-04T01:00:00Z", 100, 100, 70, 100),
  ];
  const strategy = {
    name: "BM Margin Call",
    onBar(ctx) {
      if (ctx.index === 0) ctx.orders.entry("L", "long", { qty: 40 });
    },
  };
  const result = runBacktest({
    bars: higherBars,
    strategy,
    config: {
      startingEquity: 1000,
      processOrdersOnClose: true,
      marginSimulationEnabled: true,
      marginLongPct: 25,
      useBarMagnifier: true,
      timeframe: "1h",
      barMagnifierLowerTimeframe: "5m",
      barMagnifierLowerBars: [bar("2025-08-04T01:10:00Z", 100, 100, 70, 90)],
    },
  });
  assert.equal(result.marginCallCount, 1);
  assert.equal(result.trades[0].exitReason, "margin_call");
  assert.equal(Number.isFinite(result.metrics.maxDrawdownPct), true);
}

function testBarMagnifierMergeDedupesAndSortsLowerCandles() {
  const merged = mergeLowerTimeframeBars([
    [
      bar("2025-09-01T01:10:00Z", 100, 101, 99, 100),
      bar("2025-09-01T01:00:00Z", 100, 101, 99, 100),
    ],
    [
      bar("2025-09-01T01:05:00Z", 100, 101, 99, 100),
      bar("2025-09-01T01:00:00Z", 100, 102, 99, 101),
      { timestamp: "bad", open: 0, high: 0, low: 0, close: 0 },
    ],
  ]);
  assert.deepEqual(merged.map((item) => item.timestamp), [
    "2025-09-01T01:00:00.000Z",
    "2025-09-01T01:05:00.000Z",
    "2025-09-01T01:10:00.000Z",
  ]);
  assert.equal(merged[0].close, 100);
}

function testBarMagnifierLongRangeChunkPlan() {
  const chunks = buildLowerTimeframeChunks({ from: "2017-08-17", to: "2026-05-24", limit: 3203 }, "1d", "1h");
  assert.equal(chunks.length > 1, true);
  assert.equal(chunks[0].from, "2017-08-17");
  assert.equal(chunks.at(-1).to, "2026-05-24");
  assert.equal(chunks.every((chunk) => chunk.limit <= 20000), true);
}

function testBarMagnifierDiagnosticsLoadedRange() {
  const lowerBars = [
    bar("2025-09-01T00:00:00Z", 100, 101, 99, 100),
    bar("2025-09-01T01:00:00Z", 100, 101, 99, 100),
  ];
  const diagnostics = buildLowerTimeframeDiagnostics({
    dataRequest: { from: "2025-09-01", to: "2025-09-02" },
    higherTimeframe: "1d",
    lowerTimeframe: "1h",
    lowerBars,
    chunkCount: 1,
    cacheFilesUsed: ["data/tradingview/a.json", "data/tradingview/a.json"],
  });
  assert.equal(diagnostics.barMagnifierRequestedFrom, "2025-09-01");
  assert.equal(diagnostics.barMagnifierRequestedTo, "2025-09-02");
  assert.equal(diagnostics.barMagnifierLowerTfLoadedFrom, "2025-09-01T00:00:00Z");
  assert.equal(diagnostics.barMagnifierLowerTfLoadedTo, "2025-09-01T01:00:00Z");
  assert.equal(diagnostics.barMagnifierLowerTfCandlesLoaded, 2);
  assert.equal(diagnostics.barMagnifierExpectedLowerTfCandlesApprox, 48);
  assert.deepEqual(diagnostics.barMagnifierCacheFilesUsed, ["data/tradingview/a.json"]);
  assert.match(diagnostics.barMagnifierDataLimitWarning, /loaded 2\/48 expected 1h candles/);
}

function testBarMagnifierLowCoverageFiniteMetrics() {
  const higherBars = [
    bar("2025-09-02T00:00:00Z", 100, 101, 99, 100),
    bar("2025-09-03T00:00:00Z", 100, 101, 99, 100),
    bar("2025-09-04T00:00:00Z", 100, 101, 99, 100),
  ];
  const result = runBacktest({
    bars: higherBars,
    strategy: { name: "Low Coverage No Orders", onBar() {} },
    config: {
      startingEquity: 1000,
      useBarMagnifier: true,
      timeframe: "1d",
      barMagnifierLowerTimeframe: "1h",
      barMagnifierLowerBars: [bar("2025-09-03T04:00:00Z", 100, 101, 99, 100)],
      barMagnifierRequestedFrom: "2025-09-02",
      barMagnifierRequestedTo: "2025-09-04",
      barMagnifierLowerTfLoadedFrom: "2025-09-03T04:00:00Z",
      barMagnifierLowerTfLoadedTo: "2025-09-03T04:00:00Z",
      barMagnifierLowerTfCandlesLoaded: 1,
      barMagnifierExpectedLowerTfCandlesApprox: 72,
      barMagnifierChunkCount: 1,
    },
  });
  assert.equal(result.barMagnifierBarsTotal, 3);
  assert.equal(result.barMagnifierBarsWithLowerTf, 1);
  assert.equal(result.barMagnifierFallbackBars, 2);
  assert.equal(result.barMagnifierCoveragePct, 33.33);
  assert.match(result.barMagnifierWarnings.join(" "), /loaded 1 1h candles cover only 33.33%/);
  assert.equal(Number.isFinite(result.metrics.netProfit), true);
  assert.equal(Number.isFinite(result.metrics.maxDrawdownPct), true);
}

function testBarMagnifierCoverageUsesSelectedTradeWindow() {
  const higherBars = [
    bar("2025-09-01T00:00:00Z", 100, 101, 99, 100),
    bar("2025-09-02T00:00:00Z", 100, 101, 99, 100),
    bar("2025-09-03T00:00:00Z", 100, 101, 99, 100),
    bar("2025-09-04T00:00:00Z", 100, 101, 99, 100),
  ];
  const result = runBacktest({
    bars: higherBars,
    strategy: { name: "Warmup Coverage No Orders", onBar() {} },
    config: {
      startingEquity: 1000,
      useBarMagnifier: true,
      timeframe: "1d",
      tradeStart: "2025-09-03",
      tradeEnd: "2025-09-04",
      barMagnifierLowerTimeframe: "1h",
      barMagnifierLowerBars: [
        bar("2025-09-03T04:00:00Z", 100, 101, 99, 100),
        bar("2025-09-04T04:00:00Z", 100, 101, 99, 100),
      ],
    },
  });
  assert.equal(result.barMagnifierBarsTotal, 2);
  assert.equal(result.barMagnifierBarsWithLowerTf, 2);
  assert.equal(result.barMagnifierFallbackBars, 0);
  assert.equal(result.barMagnifierCoveragePct, 100);
}

function testBarMagnifierLowerTfRequestUsesSameFromTo() {
  const request = buildBarMagnifierLowerTimeframeRequest({
    source: "tradingview",
    symbol: "BINANCE:BTCUSDT",
    interval: "1d",
    from: "2017-11-14",
    to: "2026-05-25",
    warmupBars: 5000,
    limit: 3203,
    refreshTradingViewData: true,
  }, "1d", "1h");
  assert.equal(request.source, "tradingview");
  assert.equal(request.symbol, "BINANCE:BTCUSDT");
  assert.equal(request.interval, "1h");
  assert.equal(request.from, "2017-11-14");
  assert.equal(request.to, "2026-05-25");
  assert.equal(request.warmupBars, 0);
  assert.equal(request.purpose, "bar_magnifier");
}

function testBarMagnifierLowerTfLimitUsesFullRange() {
  const request = buildBarMagnifierLowerTimeframeRequest({
    source: "tradingview",
    symbol: "BINANCE:BTCUSDT",
    interval: "1d",
    from: "2017-11-14",
    to: "2026-05-25",
    limit: 3203,
  }, "1d", "1h");
  assert.equal(request.interval, "1h");
  assert.equal(request.limit > 70_000, true);
  assert.notEqual(request.limit, 20_000);
}

function testBarMagnifierPartialStartGapDiagnostics() {
  const diagnostics = buildLowerTimeframeDiagnostics({
    dataRequest: { source: "tradingview", from: "2017-11-14", to: "2026-05-25" },
    higherTimeframe: "1d",
    lowerTimeframe: "1h",
    lowerBars: [bar("2025-01-01T00:00:00Z", 100, 101, 99, 100)],
    chunkCount: 1,
    tradingViewBackfillMode: "provider_limited",
    tradingViewBackfillPages: 2,
    tradingViewBackfillReachedRequestedStart: false,
    tradingViewBackfillStoppedReason: "no_new_older_bars",
    tradingViewEarliestLowerTfReturned: "2025-01-01T00:00:00Z",
    tradingViewLatestLowerTfReturned: "2026-05-25T00:00:00Z",
    lowerTimeframeRequest: { limit: 74_760 },
    lowerTimeframeFreshness: {
      requestedLimit: 74_760,
      effectiveLimit: 74_760,
      maxBarsCap: 1_200_000,
      cacheFilePath: "data/tradingview/BINANCE_BTCUSDT_60_full_bar_magnifier.json",
      loaderPath: "tradingview_websocket_create_series_request_more_data_bar_magnifier",
      startMs: Date.parse("2017-11-14T00:00:00Z"),
      endMs: Date.parse("2026-05-26T00:00:00Z"),
    },
  });
  assert.equal(diagnostics.barMagnifierLowerTfRequestedLimit, 74_760);
  assert.equal(diagnostics.barMagnifierLowerTfEffectiveLimit, 74_760);
  assert.equal(diagnostics.barMagnifierLowerTfStartGapDays > 2600, true);
  assert.match(diagnostics.barMagnifierLowerTfStartGapReason, /no_new_older_bars/);
  assert.match(diagnostics.barMagnifierLowerTfLoaderPath, /request_more_data/);
}

function testBarMagnifierLowerTfOverrideIsRespected() {
  const context = buildRunContext({
    source: "tradingview",
    symbol: "BINANCE:BTCUSDT",
    interval: "1d",
    from: "2017-11-14",
    to: "2026-05-25",
    useBarMagnifier: true,
    barMagnifierLowerTimeframe: "15m",
  }, { pineSource: "", params: {} });
  assert.equal(context.runConfig.barMagnifierRequestedLowerTimeframe, "15m");
  const request = buildBarMagnifierLowerTimeframeRequest(context.dataRequest, context.runConfig.timeframe, context.runConfig.barMagnifierRequestedLowerTimeframe);
  assert.equal(request.interval, "15m");
  assert.equal(request.limit > 290_000, true);
}

function testBarMagnifierHugeLowerTfRequestHasExplicitCapWarning() {
  const meta = computeDataFreshnessMetadata({
    requestedInterval: "1m",
    actualInterval: "1m",
    requestedLimit: 4_400_000,
    requiredLimit: 4_400_000,
    effectiveLimit: 1_200_000,
    maxBarsCap: 1_200_000,
    capWarning: "TradingView lower-timeframe request needs approximately 4400000 candles, but this loader is capped at 1200000 candles.",
    actualLastCandleTimestamp: "2026-05-25T00:00:00.000Z",
    nowMs: Date.parse("2026-05-25T00:02:00Z"),
  });
  assert.match(meta.capWarning, /capped at 1200000/);
  const diagnostics = buildLowerTimeframeDiagnostics({
    dataRequest: { source: "tradingview", from: "2017-11-14", to: "2026-05-25" },
    higherTimeframe: "1d",
    lowerTimeframe: "1m",
    lowerBars: [bar("2025-01-01T00:00:00Z", 100, 101, 99, 100)],
    tradingViewBackfillMode: "provider_limited",
    tradingViewBackfillReachedRequestedStart: false,
    tradingViewBackfillStoppedReason: "max_pages_reached",
    lowerTimeframeFreshness: meta,
  });
  assert.match(diagnostics.barMagnifierLowerTfCapWarning, /capped at 1200000/);
  assert.match(diagnostics.barMagnifierLowerTfStartGapReason, /safety cap/);
}

function testTradingViewBackfillLatestNProviderLimited() {
  const metadata = summarizeTradingViewBackfill({
    bars: [
      bar("2025-01-01T00:00:00Z", 100, 101, 99, 100),
      bar("2025-01-01T01:00:00Z", 100, 101, 99, 100),
    ],
    requestedStartMs: Date.parse("2017-11-14T00:00:00Z"),
    pageCount: 1,
    stoppedReason: "provider_stopped_before_requested_start",
  });
  assert.equal(metadata.tradingViewBackfillMode, "provider_limited");
  assert.equal(metadata.tradingViewBackfillReachedRequestedStart, false);
  assert.equal(metadata.tradingViewEarliestLowerTfReturned, "2025-01-01T00:00:00.000Z");
}

function testTradingViewBackfillMergeDedupesAndSortsPages() {
  const merged = mergeTradingViewSeriesPages([
    [
      bar("2025-01-02T00:00:00Z", 100, 101, 99, 100),
      bar("2025-01-01T00:00:00Z", 100, 101, 99, 100),
    ],
    [
      bar("2025-01-01T00:00:00Z", 101, 102, 100, 101),
      bar("2024-12-31T23:00:00Z", 100, 101, 99, 100),
    ],
  ]);
  assert.deepEqual(merged.map((item) => item.timestamp), [
    "2024-12-31T23:00:00.000Z",
    "2025-01-01T00:00:00.000Z",
    "2025-01-02T00:00:00.000Z",
  ]);
  assert.equal(merged[1].close, 100);
}

function testTradingViewBackfillStopsWhenRequestedStartReached() {
  const metadata = summarizeTradingViewBackfill({
    bars: [
      bar("2017-11-14T00:00:00Z", 100, 101, 99, 100),
      bar("2026-05-25T00:00:00Z", 100, 101, 99, 100),
    ],
    requestedStartMs: Date.parse("2017-11-14T00:00:00Z"),
    pageCount: 4,
    stoppedReason: "requested_start_reached",
  });
  assert.equal(metadata.tradingViewBackfillMode, "paged_backfill");
  assert.equal(metadata.tradingViewBackfillPages, 4);
  assert.equal(metadata.tradingViewBackfillReachedRequestedStart, true);
}

function testTradingViewBackfillWarningIsCleanAndMetadataSafe() {
  const diagnostics = buildLowerTimeframeDiagnostics({
    dataRequest: { source: "tradingview", from: "2017-11-14", to: "2026-05-25" },
    higherTimeframe: "1d",
    lowerTimeframe: "1h",
    lowerBars: [bar("2025-01-01T00:00:00Z", 100, 101, 99, 100)],
    chunkCount: 1,
    loadWarnings: [
      "Bar Magnifier lower-timeframe chunk 2017-11-14 to 2020-02-25 failed: TradingView se candles nahi mili.",
      "Bar Magnifier lower-timeframe chunk 2020-02-25 to 2022-06-07 failed: TradingView se candles nahi mili.",
      "Bar Magnifier lower-timeframe chunk 2022-06-07 to 2024-09-17 failed: TradingView se candles nahi mili.",
    ],
    tradingViewBackfillMode: "provider_limited",
    tradingViewBackfillPages: 12,
    tradingViewBackfillReachedRequestedStart: false,
    tradingViewBackfillStoppedReason: "max_pages_reached",
    tradingViewEarliestLowerTfReturned: "2025-01-01T00:00:00Z",
    tradingViewLatestLowerTfReturned: "2026-05-25T00:00:00Z",
  });
  assert.equal(diagnostics.tradingViewBackfillMode, "provider_limited");
  assert.equal(diagnostics.tradingViewBackfillPages, 12);
  assert.equal(diagnostics.tradingViewBackfillReachedRequestedStart, false);
  assert.match(diagnostics.barMagnifierHistoricalBackfillWarning, /could not reach requested start/);
  assert.equal((diagnostics.barMagnifierDataLimitWarning.match(/lower-timeframe chunk/gu) ?? []).length, 0);

  const warning = buildBarMagnifierHistoricalBackfillWarning({
    dataRequest: { source: "tradingview", from: "2017-11-14" },
    lowerTimeframe: "1h",
    loaded: 10,
    expected: 100,
    fallbackBars: 90,
    coveragePct: 10,
    tradingViewBackfillMode: "provider_limited",
    tradingViewBackfillReachedRequestedStart: false,
    tradingViewBackfillStoppedReason: "max_pages_reached",
    tradingViewEarliestLowerTfReturned: "2025-01-01T00:00:00Z",
  });
  assert.match(warning, /Coverage 10%/);
  assert.match(warning, /90\/\?/);
}

function testTradingViewFreshnessConfirmedDaily() {
  const nowMs = Date.parse("2026-05-25T12:00:00Z");
  const meta = computeDataFreshnessMetadata({
    requestedInterval: "1d",
    actualInterval: "1d",
    includeRealtimeCandle: false,
    dataFreshnessMode: "latest_available",
    requestedToTimestamp: "2026-05-25T00:00:00.000Z",
    actualLastCandleTimestamp: "2026-05-24T00:00:00.000Z",
    nowMs,
  });
  assert.equal(meta.includesRealtimeCandle, false);
  assert.match(meta.realtimeCandleWarning, /Confirmed-only daily mode/);
  assert.equal(meta.dataStaleWarning, null);
}

function testTradingViewFreshnessRealtimeIncluded() {
  const meta = computeDataFreshnessMetadata({
    requestedInterval: "1d",
    actualInterval: "1d",
    includeRealtimeCandle: true,
    includesRealtimeCandle: true,
    dataFreshnessMode: "realtime_if_available",
    actualLastCandleTimestamp: "2026-05-25T00:00:00.000Z",
    nowMs: Date.parse("2026-05-25T12:00:00Z"),
  });
  assert.equal(meta.includesRealtimeCandle, true);
  assert.match(meta.realtimeCandleWarning, /in-progress TradingView candle/);
}

function testTradingViewFreshnessStaleCacheWarning() {
  const meta = computeDataFreshnessMetadata({
    requestedInterval: "1h",
    actualInterval: "1h",
    cacheUsed: true,
    actualLastCandleTimestamp: "2026-05-20T00:00:00.000Z",
    nowMs: Date.parse("2026-05-25T12:00:00Z"),
  });
  assert.match(meta.dataStaleWarning, /may be stale/);
  assert.match(meta.dataStaleWarning, /Cached TradingView data was used/);
}

function testOneSecondIntervalNormalization() {
  assert.equal(normalizeBinanceInterval("1 second"), "1s");
  assert.equal(intervalMs("1s"), 1000);
}

function testIntradayDateOnlyCurrentDayResolvesToNow() {
  const nowMs = Date.parse("2026-05-25T12:34:56Z");
  const resolved = resolveTradingViewEndTime({
    to: "2026-05-25",
    interval: "1h",
    refreshTradingViewData: true,
    includeRealtimeCandle: true,
    nowMs,
  });
  assert.equal(resolved.toWasDateOnly, true);
  assert.equal(resolved.toResolvedToNow, true);
  assert.equal(resolved.effectiveToTimestamp, "2026-05-25T12:34:56.000Z");
  assert.match(resolved.toResolutionReason, /Intraday TradingView request/);
}

function testIntradayPastDateDoesNotResolveToNow() {
  const resolved = resolveTradingViewEndTime({
    to: "2026-05-24",
    interval: "15m",
    refreshTradingViewData: true,
    includeRealtimeCandle: true,
    nowMs: Date.parse("2026-05-25T12:34:56Z"),
  });
  assert.equal(resolved.toWasDateOnly, true);
  assert.equal(resolved.toResolvedToNow, false);
  assert.equal(resolved.effectiveToTimestamp, "2026-05-25T00:00:00.000Z");
}

function testDailyDateOnlyDoesNotUseIntradayNowResolution() {
  const resolved = resolveTradingViewEndTime({
    to: "2026-05-25",
    interval: "1d",
    refreshTradingViewData: true,
    includeRealtimeCandle: true,
    nowMs: Date.parse("2026-05-25T12:34:56Z"),
  });
  assert.equal(resolved.toWasDateOnly, true);
  assert.equal(resolved.toResolvedToNow, false);
  assert.equal(resolved.effectiveToTimestamp, "2026-05-26T00:00:00.000Z");
}

function testRequestSecurityProviderAnchoredBars() {
  const start = Date.parse("2025-01-01T22:00:00Z");
  const baseBars = Array.from({ length: 48 }, (_, index) => {
    const close = 100 + index;
    return bar(new Date(start + index * 3_600_000).toISOString(), close - 1, close + 1, close - 2, close);
  });
  const dailyBars = [
    bar("2025-01-01T22:00:00Z", 100, 125, 95, 120),
    bar("2025-01-02T22:00:00Z", 120, 135, 115, 130),
  ];
  const debugRows = [];
  const pineSource = `//@version=6
strategy("Provider Anchored Security")
d = request.security(syminfo.tickerid, "1D", close, lookahead=barmerge.lookahead_off)
if close < 0
    strategy.entry("L", strategy.long)`;
  const strategy = createStrategy("pine:auto", { __debugRows: debugRows, __debugVariables: ["d"] }, pineSource);
  runBacktest({
    bars: baseBars,
    strategy,
    config: {
      symbol: "TEST",
      timeframe: "1h",
      requestSecurityData: { "TEST|1d": dailyBars, "1d": dailyBars },
    },
  });
  assert.equal(debugRows[22].d, null);
  assert.equal(debugRows[23].d, 120);
  assert.equal(debugRows[24].d, 120);
  assert.equal(debugRows[47].d, 130);
}

function testNestedTrueRangePreservesPineSeriesHistory() {
  const fixture = [
    bar("2025-01-01T00:00:00Z", 10, 12, 9, 11),
    bar("2025-01-02T00:00:00Z", 11, 16, 10, 15),
    bar("2025-01-03T00:00:00Z", 15, 17, 14, 16),
    bar("2025-01-04T00:00:00Z", 16, 24, 15, 23),
  ];
  const debugRows = [];
  const pineSource = `//@version=6
strategy("Nested TR series")
trValue = ta.tr(true)
assigned = ta.ema(trValue, 2)
nested = ta.ema(ta.tr(true), 2)
if close < 0
    strategy.entry("L", strategy.long)`;
  const strategy = createStrategy("pine:auto", {
    __debugRows: debugRows,
    __debugVariables: ["trValue", "assigned", "nested"],
  }, pineSource);
  runBacktest({ bars: fixture, strategy, config: { symbol: "TEST", timeframe: "1d" } });
  assert.deepEqual(debugRows.map((row) => row.nested), debugRows.map((row) => row.assigned));
  assert.notEqual(debugRows[3].nested, debugRows[3].trValue);
}

function testDirectTaHelperHistoryReference() {
  const debugRows = [];
  const pineSource = `//@version=6
strategy("Direct helper history")
entryHigh = ta.highest(high, 2)[1]
if close > entryHigh
    strategy.entry("L", strategy.long)`;
  const strategy = createStrategy("pine:auto", {
    __debugRows: debugRows,
    __debugVariables: ["entryHigh"],
  }, pineSource);
  runBacktest({ bars, strategy, config: { symbol: "TEST", timeframe: "1h" } });
  assert.deepEqual(debugRows.map((row) => row.entryHigh), [null, 105, 112, 121, 121]);
}

function testGaussianWordDoesNotReplaceGenericStrategy() {
  const generic = `//@version=6
strategy("Gaussian experiment")
if close > open
    strategy.entry("L", strategy.long)`;
  assert.equal(analyzePine(generic).detectedKind, "generic_pine");

  const structural = `//@version=6
strategy("Custom channel")
poles = input.int(4)
samplingPeriod = input.int(144)
trMult = input.float(1.4)`;
  assert.equal(analyzePine(structural).detectedKind, "gaussian_channel");
}

function testPineEmaUsesTradingViewWarmupSeed() {
  const fixture = [1, 2, 3, 4, 5].map((close, index) =>
    bar(new Date(Date.parse("2025-01-01T00:00:00Z") + index * 86_400_000).toISOString(), close, close, close, close));
  const debugRows = [];
  const pineSource = `//@version=6
strategy("Pine EMA warmup")
first = ta.ema(close, 3)
second = ta.ema(first, 3)
if close < 0
    strategy.entry("L", strategy.long)`;
  const strategy = createStrategy("pine:auto", {
    __debugRows: debugRows,
    __debugVariables: ["first", "second"],
  }, pineSource);
  runBacktest({ bars: fixture, strategy, config: { symbol: "TEST", timeframe: "1d" } });
  assert.deepEqual(debugRows.map((row) => row.first), [null, null, 2, 3, 4]);
  assert.deepEqual(debugRows.map((row) => row.second), [null, null, null, null, 3]);
}

function testPineV6LazyAndPreservesConditionalTaCallHistory() {
  const fixture = [
    bar("2025-01-01T00:00:00Z", 2, 2, 2, 2),
    bar("2025-01-02T00:00:00Z", 5, 5, 5, 5),
    bar("2025-01-03T00:00:00Z", 2, 2, 2, 2),
    bar("2025-01-04T00:00:00Z", 6, 6, 6, 6),
  ];
  const debugRows = [];
  const pineSource = `//@version=6
strategy("Lazy historical call")
gate = bar_index == 1 or bar_index == 3
conditionalCross = gate and ta.crossover(close, 4)
if conditionalCross
    strategy.entry("L", strategy.long)`;
  const strategy = createStrategy("pine:auto", {
    __debugRows: debugRows,
    __debugVariables: ["gate", "conditionalCross"],
  }, pineSource);
  const result = runBacktest({ bars: fixture, strategy, config: { symbol: "TEST", timeframe: "1d" } });
  assert.deepEqual(debugRows.map((row) => row.conditionalCross), [false, false, false, false]);
  assert.equal(result.trades.length, 0);
  assert.equal(result.openPosition, null);
}

function testPineMathRoundingMatchesTradingView() {
  const fixture = [
    bar("2025-01-01T00:00:00Z", 1, 1, 1, 1),
    bar("2025-01-02T00:00:00Z", 1, 1, 1, 1),
  ];
  const debugRows = [];
  const pineSource = `//@version=6
strategy("Pine rounding semantics")
decimalRounded = math.round(1.234, 2)
tickRounded = math.round_to_mintick(1.235)
if close < 0
    strategy.entry("L", strategy.long)`;
  const strategy = createStrategy("pine:auto", {
    __debugRows: debugRows,
    __debugVariables: ["decimalRounded", "tickRounded"],
  }, pineSource);
  runBacktest({ bars: fixture, strategy, config: { symbol: "TEST", timeframe: "1d", tickSize: 0.01 } });
  assert.equal(debugRows[0].decimalRounded, 1.23);
  assert.equal(debugRows[0].tickRounded, 1.24);
}

function testPinePercentSizingLocksAtSignalClose() {
  const fixture = [
    bar("2025-01-01T00:00:00Z", 100, 100, 100, 100),
    bar("2025-01-02T00:00:00Z", 200, 200, 200, 200),
  ];
  const pineSource = `//@version=6
strategy("Signal-close sizing", initial_capital=10000, default_qty_type=strategy.percent_of_equity, default_qty_value=100)
if bar_index == 0
    strategy.entry("L", strategy.long)`;
  const strategy = createStrategy("pine:auto", {}, pineSource);
  const result = runBacktest({
    bars: fixture,
    strategy,
    config: {
      symbol: "TEST",
      timeframe: "1d",
      startingEquity: 10000,
      commissionRate: 0,
      defaultQtyType: "percent_of_equity",
      defaultQtyValue: 100,
      closeOpenAtEnd: false,
    },
  });
  assert.equal(result.openPosition?.quantity, 100);
  assert.equal(result.openPosition?.entryPrice, 200);
}

function testToNowAndLatestResolveToNow() {
  const nowMs = Date.parse("2026-05-25T12:34:56Z");
  for (const value of ["now", "latest"]) {
    const resolved = resolveTradingViewEndTime({ to: value, interval: "1h", nowMs });
    assert.equal(resolved.toResolvedToNow, true);
    assert.equal(resolved.effectiveToTimestamp, "2026-05-25T12:34:56.000Z");
    assert.match(resolved.toResolutionReason, /resolved effective end time to current time/);
  }
}

function ambiguousBracketFixture() {
  const higherBars = [
    bar("2025-08-01T00:00:00Z", 100, 100, 100, 100),
    bar("2025-08-01T01:00:00Z", 100, 110, 90, 100),
  ];
  const strategy = {
    name: "Ambiguous Bracket",
    onBar(ctx) {
      if (ctx.index === 0) {
        ctx.orders.entry("L", "long", { qty: 1 });
        ctx.orders.exit("X", "L", { stopPrice: 95, limitPrice: 105 });
      }
    },
  };
  return { higherBars, strategy };
}

function testDefaultMarginPreservesSimpleLongBehavior() {
  const localBars = [
    bar("2025-07-01T00:00:00Z", 100, 100, 100, 100),
    bar("2025-07-02T00:00:00Z", 110, 110, 110, 110),
  ];
  const strategy = {
    name: "Default Margin Long",
    onBar(ctx) {
      if (ctx.index === 0) ctx.orders.entry("L", "long", { qty: 10 });
      if (ctx.index === 1 && ctx.position.size > 0) ctx.orders.close("L", { reason: "done" });
    },
  };
  const result = runBacktest({ bars: localBars, strategy, config: { startingEquity: 1000, processOrdersOnClose: true, marginLongPct: 100 } });
  assert.equal(result.trades.length, 1);
  assert.equal(result.trades[0].netPnl, 100);
  assert.equal(result.marginCallCount, 0);
  assert.equal(result.metrics.marginCallCount, 0);
  assert.equal(result.marginMode, "off");
  assert.equal(result.config.marginSimulationEnabled, false);
}

function testExplicitZeroMarginIsPreserved() {
  const result = runBacktest({
    bars: [bar("2025-07-01T00:00:00Z", 100, 100, 100, 100)],
    strategy: { name: "Zero margin config", onBar() {} },
    config: { marginLongPct: 0, marginShortPct: 0, marginSimulationEnabled: false },
  });
  assert.equal(result.config.marginLongPct, 0);
  assert.equal(result.config.marginShortPct, 0);
  assert.equal(result.marginMode, "off");
}

function testLowerMarginAllowsLargerNotional() {
  const localBars = [
    bar("2025-07-03T00:00:00Z", 100, 100, 100, 100),
    bar("2025-07-04T00:00:00Z", 100, 100, 100, 100),
  ];
  const strategy = {
    name: "Margin Buying Power",
    onBar(ctx) {
      if (ctx.index === 0) ctx.orders.entry("L", "long", { qty: 15 });
    },
  };
  const disabled = runBacktest({ bars: localBars, strategy, config: { startingEquity: 1000, processOrdersOnClose: true, marginLongPct: 100 } });
  assert.equal(disabled.openPosition.side, "long");
  assert.equal(disabled.openPosition.quantity, 15);
  assert.equal(disabled.marginMode, "off");
  assert.doesNotMatch(disabled.config.tradingViewParityWarnings.join(" "), /Margin blocked long entry/);

  const fullMargin = runBacktest({ bars: localBars, strategy, config: { startingEquity: 1000, processOrdersOnClose: true, marginSimulationEnabled: true, marginLongPct: 100 } });
  assert.equal(fullMargin.openPosition, null);
  assert.equal(fullMargin.metrics.tradeCount, 0);
  assert.match(fullMargin.config.tradingViewParityWarnings.join(" "), /Margin blocked long entry/);

  const halfMargin = runBacktest({ bars: localBars, strategy, config: { startingEquity: 1000, processOrdersOnClose: true, marginSimulationEnabled: true, marginLongPct: 50 } });
  assert.equal(halfMargin.openPosition.side, "long");
  assert.equal(halfMargin.openPosition.quantity, 15);
  assert.equal(halfMargin.marginCallCount, 0);
  assert.equal(halfMargin.marginMode, "basic");
}

function testLongMarginCallLiquidates() {
  const localBars = [
    bar("2025-07-05T00:00:00Z", 100, 100, 100, 100),
    bar("2025-07-06T00:00:00Z", 100, 100, 70, 100),
  ];
  const strategy = {
    name: "Long Margin Call",
    onBar(ctx) {
      if (ctx.index === 0) ctx.orders.entry("L", "long", { qty: 40 });
    },
  };
  const disabled = runBacktest({ bars: localBars, strategy, config: { startingEquity: 1000, processOrdersOnClose: true, marginLongPct: 25 } });
  assert.equal(disabled.marginCallCount, 0);
  assert.equal(disabled.marginCalls.length, 0);
  assert.equal(disabled.openPosition.side, "long");
  assert.equal(disabled.marginMode, "off");

  const result = runBacktest({ bars: localBars, strategy, config: { startingEquity: 1000, processOrdersOnClose: true, marginSimulationEnabled: true, marginLongPct: 25 } });
  assert.equal(result.marginCallCount, 1);
  assert.equal(result.marginCalls[0].reason, "margin_call");
  assert.equal(result.trades.length, 1);
  assert.equal(result.trades[0].exitReason, "margin_call");
  assert.equal(result.openPosition, null);
  assert.equal(Number.isFinite(result.metrics.netProfit), true);
  assert.equal(Number.isFinite(result.metrics.maxDrawdownPct), true);
}

function testShortMarginCallLiquidates() {
  const localBars = [
    bar("2025-07-07T00:00:00Z", 100, 100, 100, 100),
    bar("2025-07-08T00:00:00Z", 100, 130, 100, 100),
  ];
  const strategy = {
    name: "Short Margin Call",
    onBar(ctx) {
      if (ctx.index === 0) ctx.orders.entry("S", "short", { qty: 40 });
    },
  };
  const result = runBacktest({ bars: localBars, strategy, config: { startingEquity: 1000, processOrdersOnClose: true, marginSimulationEnabled: true, marginShortPct: 25 } });
  assert.equal(result.marginCallCount, 1);
  assert.equal(result.marginCalls[0].side, "short");
  assert.equal(result.trades.length, 1);
  assert.equal(result.trades[0].exitReason, "margin_call");
  assert.equal(result.openPosition, null);
  assert.equal(Number.isFinite(result.metrics.netProfit), true);
  assert.equal(Number.isFinite(result.metrics.maxDrawdownPct), true);
}

function testNoMarginCallForNormalUnleveragedMove() {
  const localBars = [
    bar("2025-07-09T00:00:00Z", 100, 100, 100, 100),
    bar("2025-07-10T00:00:00Z", 100, 104, 95, 102),
  ];
  const strategy = {
    name: "No Normal Margin Call",
    onBar(ctx) {
      if (ctx.index === 0) ctx.orders.entry("L", "long", { qty: 5 });
      if (ctx.index === 1 && ctx.position.size > 0) ctx.orders.close("L", { reason: "done" });
    },
  };
  const result = runBacktest({ bars: localBars, strategy, config: { startingEquity: 1000, processOrdersOnClose: true, marginSimulationEnabled: true, marginLongPct: 100 } });
  assert.equal(result.marginCallCount, 0);
  assert.equal(result.trades.length, 1);
  assert.equal(result.trades[0].exitReason, "done");
}

function testCloseAllClosesFullPosition() {
  const strategy = {
    name: "Close All",
    onBar(ctx) {
      if (ctx.index === 0) {
        ctx.orders.entry("A", "long", { qty: 1 });
        ctx.orders.entry("B", "long", { qty: 1 });
      }
      if (ctx.index === 1 && ctx.position.size > 0) ctx.orders.closeAll({ reason: "all_done" });
    },
  };
  const result = runBacktest({ bars, strategy, config: { startingEquity: 1000, processOrdersOnClose: true, pyramiding: 1 } });
  assert.equal(result.trades.length, 2);
  assert.equal(result.openPosition, null);
  assert.ok(result.trades.every((trade) => trade.exitReason === "all_done"));
}

function testCancelCancelsPendingExit() {
  const localBars = [
    bar("2025-05-04T00:00:00Z", 100, 101, 99, 100),
    bar("2025-05-04T01:00:00Z", 100, 101, 99, 100),
    bar("2025-05-04T02:00:00Z", 100, 106, 94, 100),
    bar("2025-05-04T03:00:00Z", 100, 101, 99, 100),
  ];
  const strategy = {
    name: "Cancel Pending Exit",
    onBar(ctx) {
      if (ctx.index === 0) ctx.orders.entry("L", "long", { qty: 1 });
      if (ctx.index === 1 && ctx.position.size > 0) {
        ctx.orders.exit("X", "L", { stopPrice: 95, limitPrice: 105 });
        ctx.orders.cancel("X");
      }
    },
  };
  const result = runBacktest({ bars: localBars, strategy, config: { startingEquity: 1000, processOrdersOnClose: true } });
  assert.equal(result.trades.length, 0);
  assert.equal(result.openPosition.quantity, 1);
}

function testDefaultQtyFixedAndCashSizing() {
  const strategy = {
    name: "Default Qty Types",
    onBar(ctx) {
      if (ctx.index === 0) ctx.orders.entry("L", "long");
    },
  };
  const fixed = runBacktest({ bars, strategy, config: { startingEquity: 1000, defaultQtyType: "fixed", defaultQtyValue: 3 } });
  assert.equal(fixed.openPosition.quantity, 3);
  const cash = runBacktest({ bars, strategy, config: { startingEquity: 1000, defaultQtyType: "cash", defaultQtyValue: 550 } });
  assert.equal(round(cash.openPosition.quantity, 8), round(550 / bars[1].open, 8));
}

function testDatasetSymbolVerificationAndMismatchWarning() {
  const plan = buildDownloadPlan({
    tradingViewSymbol: "DELTAIN:BTCUSD.P",
    tradingViewExchange: "DELTAIN",
    tradingViewExchangeName: "Delta Exchange India",
    source: "binance_spot",
    symbol: "BTCUSDT",
    tf: "1h",
    from: "2025-01-01",
    to: "2025-01-03",
    screenshotNotes: "manual screenshot evidence",
  });
  assert.equal(plan.symbolVerification.tradingViewSymbol, "DELTAIN:BTCUSD.P");
  assert.equal(plan.symbolVerification.screenshotProvided, true);
  assert.match(plan.sourceMismatchWarning, /Source mismatch/u);
  assert.match(sourceMismatchWarningFor({
    source: "binance_spot",
    resolvedDownloadSymbol: "BTCUSDT",
    symbolVerification: plan.symbolVerification,
  }), /not TradingView parity/u);
}

function testDatasetPathAndBinanceMapping() {
  const plan = buildDownloadPlan({
    source: "binance_spot",
    symbol: "BINANCE:BTCUSDT",
    tf: "1h",
    from: "2017-11-14",
    to: "2026-05-25",
  });
  assert.equal(plan.resolvedDownloadSymbol, "BTCUSDT");
  assert.equal(plan.expectedCandlesApprox > 74000, true);
  assert.match(datasetFolderForPlan(plan), /all charts data[\\/]binance_spot[\\/]BTCUSDT[\\/]1h$/u);
}

function testDatasetCleansDuplicatesInvalidAndGaps() {
  const cleaned = cleanDatasetBars([
    { timestamp: "2025-01-01T02:00:00Z", open: 102, high: 103, low: 101, close: 102 },
    { timestamp: "2025-01-01T00:00:00Z", open: 100, high: 101, low: 99, close: 100 },
    { timestamp: "2025-01-01T00:00:00Z", open: 100, high: 101, low: 99, close: 100 },
    { timestamp: "bad", open: 1, high: 1, low: 1, close: 1 },
    { timestamp: "2025-01-01T03:00:00Z", open: 0, high: 1, low: 1, close: 1 },
  ]);
  assert.equal(cleaned.bars.length, 2);
  assert.equal(cleaned.duplicatesRemoved, 1);
  assert.equal(cleaned.invalidCandlesRemoved, 2);
  assert.equal(cleaned.bars[0].timestamp, "2025-01-01T00:00:00.000Z");
  const gaps = detectGaps(cleaned.bars, "1h");
  assert.equal(gaps.gapCount, 1);
  assert.equal(gaps.gapExamples[0].missingApprox, 1);
}

function testDatasetThreeHourAggregation() {
  const oneHour = [
    bar("2025-01-01T00:00:00Z", 100, 102, 99, 101),
    bar("2025-01-01T01:00:00Z", 101, 104, 100, 103),
    bar("2025-01-01T02:00:00Z", 103, 105, 98, 104),
  ];
  const aggregated = aggregateBars(oneHour, "3h");
  assert.equal(aggregated.length, 1);
  assert.equal(aggregated[0].open, 100);
  assert.equal(aggregated[0].high, 105);
  assert.equal(aggregated[0].low, 98);
  assert.equal(aggregated[0].close, 104);
}

function testDatasetCsvWorksAsBacktestSource() {
  const localBars = cleanDatasetBars([
    bar("2025-01-01T00:00:00Z", 100, 101, 99, 100),
    bar("2025-01-01T01:00:00Z", 100, 105, 100, 104),
    bar("2025-01-01T02:00:00Z", 104, 106, 103, 105),
  ]).bars;
  const strategy = {
    name: "Dataset Source Smoke",
    onBar(ctx) {
      if (ctx.index === 0) ctx.orders.entry("L", "long", { qty: 1 });
      if (ctx.index === 1 && ctx.position.size > 0) ctx.orders.close("L", { reason: "done" });
    },
  };
  const result = runBacktest({ bars: localBars, strategy, config: { startingEquity: 1000, processOrdersOnClose: true } });
  assert.equal(result.trades.length, 1);
}

function testDatasetCsvWorksAsBarMagnifierLowerSource() {
  const context = buildRunContext({
    source: "tradingview",
    symbol: "BINANCE:BTCUSDT",
    interval: "1d",
    from: "2025-01-01",
    to: "2025-01-03",
    useBarMagnifier: true,
    barMagnifierLowerTimeframe: "1h",
    barMagnifierDataSource: "csv",
    barMagnifierCsv: "../all charts data\\binance_spot\\BTCUSDT\\1h\\candles.csv",
  });
  assert.equal(context.dataRequest.barMagnifierDataSource, "csv");
  assert.match(context.dataRequest.barMagnifierCsv, /candles\.csv/u);
}

function testDataCandidatesDeltaDoesNotReturnBinanceExact() {
  const delta = resolveDataCandidates({
    symbol: "BTCUSDP",
    exchange: "Delta Exchange India",
    source: "delta_exchange_india",
    marketType: "perpetual/futures",
    timeframe: "5m",
    from: "2021-05-25",
    to: "2026-05-25",
  });
  assert.equal(delta.some((candidate) => candidate.matchType === "exact" && candidate.source === "binance_spot"), false);
  assert.equal(delta[0].sourceId, "delta_exchange_india");
  assert.match(delta[0].warning, /not implemented/u);
  const changedSymbol = resolveDataCandidates({ symbol: "BTCUSDP", source: "delta_exchange_india", exchange: "DELTAIN", timeframe: "5m", from: "2021-05-25", to: "2026-05-25" });
  assert.equal(changedSymbol[0].symbol, "BTCUSDP");
  const changedExchange = resolveDataCandidates({ symbol: "BTCUSDP", source: "delta_exchange_india", exchange: "DELTAIN", timeframe: "5m", from: "2021-05-25", to: "2026-05-25" });
  assert.equal(changedExchange.some((candidate) => candidate.matchType === "exact" && candidate.source === "binance_spot"), false);
  assert.equal(changedExchange.some((candidate) => candidate.source === "binance_spot"), false);
}

function testScreenshotDetectionHighConfidenceAndLowConfidence() {
  const high = parseScreenshotEvidence({
    text: "Symbol: DELTAIN:BTCUSD.P\nExchange: Delta Exchange India\nType: Swap crypto defi\nCurrency: USD\nTimeframe 5m",
  });
  assert.equal(high.status, "detected");
  assert.equal(high.detected.exchange, "DELTAIN");
  assert.equal(high.detected.source, "delta_india");
  assert.equal(high.detected.symbol, "BTCUSD.P");
  assert.equal(high.fieldsAutoFilled.includes("symbol"), true);

  const low = parseScreenshotEvidence({ text: "chart screenshot maybe btc" });
  assert.notEqual(low.status, "detected");
  assert.equal(low.fieldsAutoFilled.length, 0);

  const none = parseScreenshotEvidence({});
  assert.equal(none.status, "not_detected");
  assert.equal(none.fieldsAutoFilled.length, 0);
}

function testResolveChartDataRequestDeltaUnsupportedNoBinanceExact() {
  const resolved = resolveChartDataRequest({
    source: "delta_exchange_india",
    symbol: "BTCUSDP",
    exchange: "Delta Exchange India",
    marketType: "perpetual/futures",
    timeframe: "5m",
    from: "2021-05-25",
    to: "2026-05-25",
  });
  assert.equal(resolved.requested.sourceId, "delta_exchange_india");
  assert.equal(resolved.exactCandidates.some((candidate) => candidate.source === "binance_spot"), false);
  assert.equal(resolved.closestCandidates.some((candidate) => candidate.source === "binance_spot"), false);
  assert.equal(resolved.downloadableStatus.status, "unsupported_source");
  assert.match(resolved.downloadableStatus.message, /No data was downloaded/u);
  assert.match(resolved.savePath, /all charts data[\\/]delta_exchange_india[\\/]BTCUSDP[\\/]5m$/u);
}

function testResolveChartDataRequestPathsAndAiRequest() {
  const resolved = resolveChartDataRequest({
    source: "binance_spot",
    symbol: "BINANCE:BTCUSDT",
    exchange: "BINANCE",
    timeframe: "1h",
    from: "2017-11-14",
    to: "2026-05-25",
  });
  assert.equal(resolved.requested.normalizedSymbol, "BTCUSDT");
  assert.equal(resolved.downloadableStatus.downloadable, true);
  assert.equal(resolved.localDataStatus.csvPath.startsWith(ALL_CHARTS_DATA_DIR), true);
  assert.equal(resolved.chartDataRequest.saveDirectory, ALL_CHARTS_DATA_DIR);
  assert.equal(resolved.chartDataRequest.requirements.includes("do not substitute exchange without warning"), true);

  const aiRequest = generateChartDataRequest({
    source: "delta_exchange_india",
    symbol: "BTCUSDP",
    exchange: "DELTAIN",
    timeframe: "5m",
    from: "2021-05-25",
    to: "2026-05-25",
  });
  assert.equal(aiRequest.saveDirectory, ALL_CHARTS_DATA_DIR);
  assert.equal(aiRequest.sourceId, "delta_exchange_india");
}

function testManualImportCsvValidation() {
  assert.throws(() => validateManualCsv("time,open,high,low\n2025-01-01,1,1,1", "1h"), /missing required columns: close, volume/u);
  assert.throws(() => validateManualCsv([
    "time,open,high,low,close,volume",
    "2025-01-01T00:00:00Z,1,2,1,1.5,10",
    "2025-01-01T00:00:00Z,1,2,1,1.5,10",
  ].join("\n"), "1h"), /duplicate timestamps/u);
  const valid = validateManualCsv([
    "time,open,high,low,close,volume",
    "2025-01-01T00:00:00Z,1,2,1,1.5,10",
    "2025-01-01T01:00:00Z,1.5,2,1.4,1.8,11",
  ].join("\n"), "1h");
  assert.equal(valid.bars.length, 2);
}

function testStrictCandlesCsvValidation() {
  const valid = validateCandlesCsvText([
    "time,open,high,low,close,volume",
    "2025-01-01T00:00:00Z,1,2,1,1.5,10",
    "2025-01-01T03:00:00Z,1.5,2,1.4,1.8,11",
  ].join("\n"), "1h");
  assert.equal(valid.bars.length, 2);
  assert.equal(valid.warnings.length, 1);
  assert.throws(() => validateCandlesCsvText("time,open,high,low,close\n2025-01-01,1,2,1,1.5", "1h"), /missing required columns: volume/u);
  assert.throws(() => validateCandlesCsvText([
    "time,open,high,low,close,volume",
    "2025-01-01T00:00:00Z,1,2,1,1.5,10",
    "2025-01-01T00:00:00Z,1,2,1,1.5,10",
  ].join("\n"), "1h"), /duplicate timestamp/u);
  assert.throws(() => validateCandlesCsvText([
    "time,open,high,low,close,volume",
    "2025-01-01T00:00:00Z,5,4,1,3,10",
  ].join("\n"), "1h"), /high < open/u);
}

function testRunConfigIncludesSelectedChartDataMetadata() {
  const context = buildRunContext({
    source: "csv",
    symbol: "BTCUSDP",
    interval: "5m",
    chartDataSourceMode: "local",
    chartDataPath: "../all charts data\\delta_india\\BTCUSDP\\5m\\candles.csv",
    chartDataMetadataPath: "../all charts data\\delta_india\\BTCUSDP\\5m\\metadata.json",
    chartDataFingerprintPath: "../all charts data\\delta_india\\BTCUSDP\\5m\\candle_fingerprint.json",
    chartDataSourceId: "delta_exchange_india",
    chartDataExchange: "Delta Exchange India",
    chartDataSymbol: "BTCUSDP",
    chartDataTimeframe: "5m",
    chartDataRequestedFrom: "2024-01-01",
    chartDataRequestedTo: "2024-01-02",
    chartDataActualFrom: "2024-01-01T00:00:00.000Z",
    chartDataActualTo: "2024-01-01T00:05:00.000Z",
    chartDataCandleCount: 2,
    chartDataMismatchWarnings: ["test warning"],
  });
  assert.equal(context.dataRequest.csvPath.endsWith("candles.csv"), true);
  assert.equal(context.runConfig.chartDataSourceMode, "local");
  assert.equal(context.runConfig.chartDataSourceId, "delta_exchange_india");
  assert.equal(context.runConfig.chartDataPath.endsWith("candles.csv"), true);
  assert.equal(context.runConfig.chartDataMetadataPath.endsWith("metadata.json"), true);
  assert.equal(context.runConfig.chartDataFingerprintPath.endsWith("candle_fingerprint.json"), true);
  assert.equal(context.runConfig.chartDataSymbol, "BTCUSDP");
  assert.equal(context.runConfig.chartDataTimeframe, "5m");
  assert.equal(context.runConfig.chartDataRequestedFrom, "2024-01-01");
  assert.equal(context.runConfig.chartDataRequestedTo, "2024-01-02");
  assert.equal(context.runConfig.chartDataActualFrom, "2024-01-01T00:00:00.000Z");
  assert.equal(context.runConfig.chartDataActualTo, "2024-01-01T00:05:00.000Z");
  assert.equal(context.runConfig.chartDataCandleCount, 2);
  assert.equal(context.runConfig.chartDataMismatchWarnings[0], "test warning");
}

function testIntradayCryptoTrendRunnerSmoke() {
  const localBars = syntheticIntradayCryptoBars(420);
  const strategy = createStrategy("preset:intraday-crypto-trend-runner-v1", {
    fastEmaLen: 8,
    slowEmaLen: 21,
    hmaLen: 21,
    zLen: 34,
    breakoutLookback: 6,
    minAdx: 6,
    minAtrPct: 0.05,
    stopAtr: 1.1,
    trailAtr: 1.6,
    triggerMode: "either",
    maxHoldBars: 24,
    useHtfFilter: false,
    useDailyRegime: false,
  });
  const result = runBacktest({
    bars: localBars,
    strategy,
    config: {
      symbol: "BTCUSDT",
      timeframe: "1h",
      startingEquity: 1000,
      defaultQtyPct: 100,
      commissionRate: 0.001,
      processOrdersOnClose: true,
      closeOpenAtEnd: true,
    },
  });
  assert.equal(Number.isFinite(result.metrics.netProfit), true);
  assert.equal(Number.isFinite(result.metrics.totalReturnPct), true);
  assert.equal(Number.isFinite(result.metrics.maxDrawdownPct), true);
  assert.equal(Number.isFinite(result.metrics.profitFactor), true);
  assert.ok(result.metrics.tradeCount > 0);
  assert.ok(result.trades.some((trade) => trade.side === "long"));
  assert.ok(result.trades.some((trade) => trade.side === "short"));
  assert.doesNotMatch(JSON.stringify(result.metrics), /NaN|Infinity/u);
}

function testGaussianChannel1hLongShortSmoke() {
  const localBars = syntheticIntradayCryptoBars(520);
  const strategy = createStrategy("preset:gaussian-channel-1h-ls-v1", {
    poles: 3,
    samplingPeriod: 18,
    trMult: 0.7,
    modeLag: true,
    modeFast: true,
    breakoutLookback: 5,
    triggerMode: "band_or_breakout",
    useAdxFilter: false,
    minAtrPct: 0.05,
    stopAtr: 1.0,
    trailAtr: 1.4,
    maxHoldBars: 20,
    useHtfFilter: false,
  });
  const result = runBacktest({
    bars: localBars,
    strategy,
    config: {
      symbol: "BTCUSDT",
      timeframe: "1h",
      startingEquity: 1000,
      defaultQtyPct: 100,
      commissionRate: 0.001,
      processOrdersOnClose: true,
      closeOpenAtEnd: true,
    },
  });
  assert.equal(Number.isFinite(result.metrics.netProfit), true);
  assert.equal(Number.isFinite(result.metrics.maxDrawdownPct), true);
  assert.equal(Number.isFinite(result.metrics.profitFactor), true);
  assert.ok(result.metrics.tradeCount > 0);
  assert.ok(result.trades.some((trade) => trade.side === "long"));
  assert.ok(result.trades.some((trade) => trade.side === "short"));
  assert.doesNotMatch(JSON.stringify(result.metrics), /NaN|Infinity/u);
}

function syntheticIntradayCryptoBars(count) {
  const rows = [];
  let close = 100;
  const start = Date.UTC(2025, 0, 1);
  for (let i = 0; i < count; i += 1) {
    const wave = Math.sin(i / 7) * 1.4 + Math.sin(i / 23) * 0.7;
    const drift = i < count / 2 ? 0.18 : -0.18;
    const open = close;
    close = Math.max(5, close + wave + drift);
    const high = Math.max(open, close) + 1.2 + Math.abs(Math.sin(i / 5));
    const low = Math.min(open, close) - 1.2 - Math.abs(Math.cos(i / 5));
    rows.push({
      timestamp: new Date(start + i * 3_600_000).toISOString(),
      open: round(open, 6),
      high: round(high, 6),
      low: round(low, 6),
      close: round(close, 6),
      volume: 1000 + i,
    });
  }
  return rows;
}

function bar(timestamp, open, high, low, close) {
  return { timestamp, open, high, low, close, volume: 0 };
}

function iso(timestamp) {
  return new Date(timestamp).toISOString();
}

function round(value, digits) {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function assertFiniteDrawdown(result) {
  assert.equal(Number.isFinite(result.metrics.maxDrawdownAmount), true);
  assert.equal(Number.isFinite(result.metrics.maxDrawdownPct), true);
}

function assertFiniteRiskMetrics(metrics) {
  assert.equal(Number.isFinite(metrics.sharpeRatio), true);
  assert.equal(Number.isFinite(metrics.sortinoRatio), true);
  assert.equal(Number.isFinite(metrics.barSharpeRatio), true);
}
