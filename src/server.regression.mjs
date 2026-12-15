import assert from "node:assert/strict";
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { tradingViewSymbolCandidates } from "./runtime/data.mjs";
import { buildRunContext } from "./runtime/runContext.mjs";
import { analyzePine } from "./runtime/strategies.mjs";
import { buildLoadBarsOptions, startServer } from "./server.mjs";

const server = await startServer({ port: 0 });
const address = server.address();
const port = typeof address === "object" && address ? address.port : 0;
const baseUrl = `http://127.0.0.1:${port}`;

try {
  await testHealth();
  await testContractMultiplierApi();
  await testStaticServing();
  await testLatestFileConflictFallback();
  await testLatestWriteLockFallback();
  await testValidation();
  await testTradingViewSymbolCandidates();
  await testTimeframeAliases();
  await testCsvSourceCaseInsensitive();
  await testCsvDateWindowIsApplied();
  await testDatasetSourceIsReachable();
  await testPineAutoSettings();
  await testBlockedOptimizationPreventsDataLoad();
  await testPineVersionWarnings();


  await testPineStrategyPropertyParsing();

  await testGenericPastedPineStrategy();
  await testGenericPastedPineCustomFunction();
  await testGenericPastedPineTrueRangeStoch();
  await testGenericPineTaHelperExpansion();
  await testGenericPineMathHelpers();
  await testGenericPineNzNaHelpers();
  await testGenericPineManualBarstateVariables();
  await testGenericPineStrategyStateVariables();
  await testGenericPineSyminfoTimeframeVariables();
  await testGenericPineReleaseNoteBuiltins();
  await testGenericPineManualNaNzHistoryReference();
  await testGenericPineChartOnlyVisualsIgnored();
  await testGenericPineCloseAllCancelAndExitArgs();
  await testGenericPineSizingAndPyramidingSettings();
  await testGenericPineImmediateClose();
  await testPineAllowEntryInRestrictions();
  await testPineInputVariableParamOverride();
  await testUnsupportedPastedPineFailsClearly();
  await testUnsupportedPineMissingHelperCandidateFailsClearly();
  await testUnsupportedPremiumFootprintFailsClearly();
  await testUnsupportedTimeSessionLookupFailsClearly();
  await testRequestSecurityHigherTimeframeMapping();
  await testRequestSecurityInputTimeframeAndIndicator();
  await testTvParitySafeV1BlocksExecution();
  await testTvParitySafeV1NoWarningsIsSafeNotVerified();
  await testRequestSecurityCrossSymbolFailsClearly();
  await testUnsupportedPineMarginLiquidationVariableFailsClearly();
  await testUnsupportedPineLoopsFailClearly();
  await testUnsupportedPineObjectsFailClearly();
  await testChartDataEndpoint();
  await testComplexChartDataEndpointsRemoved();
  await testParityDiagnostics();
  await testBarMagnifierMetadata();
  await testBarMagnifierLongRangeDiagnostics();
  await testMarginSimulationDefaultOff();
  await testMarginSimulationEnabledWarning();
  await testTradingViewAliasParityDiagnostics();
  await testEffectiveProcessOrdersOnCloseRejection();
  await testEffectivePyramidingRejection();
  await testEffectiveCommissionConflictRejection();
  await testEffectiveBarMagnifierRejection();
  await testMissingQuantityStepRejection();
  await testAmbiguousTradingViewSymbolRejection();
  await testRequestSecurityAggregationWarningSafeStatus();
  await testAiSafeModeCannotBeDisabled();
  await testLegacyModeRemainsUnverified();
  await testSyntheticCertifiedConfigurationPasses();

  await testBuildRunContextCertificationProfileResolution();
  await testBuildLoadBarsOptionsCertificationProfile();
  await testCertifiedBacktestFingerprintIsConfirmedOnly();
  await testLegacyBacktestFingerprintIsNotCertified();
  await testCertifiedOptimizeFingerprintIsConfirmedOnly();
  await testChartDataInvalidSourceWithCsvRejection();
  console.log("server.regression: ok");
} finally {
  await new Promise((resolve) => server.close(resolve));
}

async function testContractMultiplierApi() {
  const pineSource = `//@version=6
strategy("Contract API", initial_capital=10000, commission_type=strategy.commission.percent, commission_value=0.1, margin_long=0, margin_short=0)
if bar_index == 0
    strategy.entry("L", strategy.long, qty=1)
if bar_index == 2
    strategy.close("L")`;
  const body = {
    source: "csv", strategyName: "pine:auto", aiSafeMode: true, pineSource,
    symbol: "CME_MINI:ES1!", interval: "1D", tickSize: 0.25, quantityStep: 1, pointValue: 50,
    csvText: "time,open,high,low,close,volume\n" + [100, 110, 120, 130, 140].map((p, i) =>
      `2025-01-0${i + 1},${p},${p + 2},${p - 2},${p},10`).join("\n"),
  };
  const result = await postJson("/api/backtest", body);
  assert.equal(result.metrics.netProfit, 988);
  assert.equal(result.runFingerprint.pointValue, 50);
  assert.equal(result.runFingerprint.certificationStatus, "TV_PARITY_SAFE");
  const response = await fetch(`${baseUrl}/api/backtest`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...body, pointValue: 0 }),
  });
  assert.equal(response.status, 400);
  assert.match((await response.json()).error, /pointValue/u);
}

async function testHealth() {
  const ok = await getJson("/api/health");
  assert.deepEqual(ok, { ok: true });

  const prefix = await fetch(`${baseUrl}/api/health-check`);
  assert.equal(prefix.status, 404);
}

async function testStaticServing() {
  const home = await fetch(`${baseUrl}/`);
  assert.equal(home.status, 200);
  const homeText = await home.text();
  assert.match(homeText, /BACKTEST ENGINE/);
  assert.match(homeText, /id="quantityStep"/,
    "AI-safe UI must collect the exchange quantity step instead of silently guessing it");
  assert.match(home.headers.get("cache-control") ?? "", /no-store/);
  assert.equal(home.headers.get("pragma"), "no-cache");
  assert.equal(home.headers.get("expires"), "0");

  const traversal = await fetch(`${baseUrl}/..%2fpackage.json`);
  assert.equal(traversal.status, 403);

  const app = await fetch(`${baseUrl}/app.js`);
  assert.equal(app.status, 200);
  const appText = await app.text();
  assert.match(appText, /strategyOrigin:\s*selectedStrategyName === "pine:auto" \? "ai" : "manual"/,
    "Pine-auto UI requests must declare AI provenance");
  assert.match(appText, /aiSafeMode:\s*selectedStrategyName === "pine:auto"/,
    "Pine-auto UI requests must enter fail-closed certification mode");
}

async function testLatestFileConflictFallback() {
  const latestPath = "results/latest";
  const backupPath = `results/latest.regression-backup-${Date.now()}`;
  let hadLatest = false;
  try {
    await mkdir("results", { recursive: true });
    hadLatest = await exists(latestPath);
    if (hadLatest) await rename(latestPath, backupPath);
    await writeFile(latestPath, "malformed latest file", "utf8");
    const result = await postJson("/api/backtest", {
      source: "sample",
      strategyName: "preset:hull-suite",
      limit: 80,
      capital: 1000,
    });
    assert.match(result.resultOutput?.canonicalDir ?? "", /results[\\/]runs[\\/]\d{8}-\d{6}-[a-f0-9]{8}/);
    assert.equal(result.resultOutput?.latestUpdated, true);
    assert.match(JSON.stringify(result.resultOutput?.warnings ?? []), /LATEST_MALFORMED/);
    assert.ok(await exists(result.resultOutput.canonicalDir));
  } finally {
    await rm(latestPath, { recursive: true, force: true }).catch(() => {});
    if (hadLatest && await exists(backupPath)) await rename(backupPath, latestPath);
  }
}

async function testLatestWriteLockFallback() {
  try {
    process.env.BACKTEST_SIMULATE_LATEST_WRITE_FAILURE = "1";
    const result = await postJson("/api/backtest", {
      source: "sample",
      strategyName: "preset:hull-suite",
      limit: 80,
      capital: 1000,
    });
    assert.match(result.resultOutput?.canonicalDir ?? "", /results[\\/]runs[\\/]\d{8}-\d{6}-[a-f0-9]{8}/);
    assert.equal(result.resultOutput?.latestUpdated, false);
    assert.equal(result.resultOutput?.latestWarning?.code, "EPERM");
    assert.match(result.resultOutput?.latestWarning?.filePath ?? "", /results[\\/]latest[\\/]run_config\.json/);
    assert.ok(await exists(result.resultOutput.canonicalDir));
  } finally {
    delete process.env.BACKTEST_SIMULATE_LATEST_WRITE_FAILURE;
  }
}

async function testValidation() {
  await expectBacktestError({ source: "tradingvew", strategyName: "preset:hull-suite" }, /Data source invalid/);
  await expectBacktestError({ source: "sample", strategyName: "preset:hull-suite", capital: 0 }, /Capital positive/);
  await expectBacktestError({ source: "sample", strategyName: "preset:hull-suite", marketOrderFill: "bad" }, /Market order fill invalid/);
  await expectBacktestError({ source: "sample", strategyName: "preset:hull-suite", limit: 1.5 }, /Bars integer/);
}

async function testTradingViewSymbolCandidates() {
  assert.deepEqual(tradingViewSymbolCandidates("TVC:SILVER"), ["TVC:SILVER"]);
  assert.deepEqual(tradingViewSymbolCandidates("SILVER"), ["TVC:SILVER", "OANDA:XAGUSD"]);
}

async function testCsvSourceCaseInsensitive() {
  const result = await postJson("/api/backtest", {
    source: "CSV",
    strategyName: "preset:hull-suite",
    capital: 1000,
    csvText: [
      "time,open,high,low,close,volume",
      "2025-01-01,1,2,1,2,0",
      "2025-01-02,2,3,2,3,0",
      "2025-01-03,3,4,3,4,0",
    ].join("\n"),
  });
  assert.equal(result.strategyName, "Hull Suite Strategy");
  assert.equal(result.config.startingEquity, 1000);
}

async function testCsvDateWindowIsApplied() {
  const result = await postJson("/api/backtest", {
    source: "csv",
    strategyName: "preset:hull-suite",
    interval: "1d",
    from: "2025-01-02",
    to: "2025-01-02",
    warmupBars: 0,
    capital: 1000,
    csvText: [
      "time,open,high,low,close,volume",
      "2025-01-01,1,2,1,1.5,0",
      "2025-01-02,1.5,2.5,1.4,2,0",
      "2025-01-03,2,3,1.8,2.5,0",
    ].join("\n"),
  });
  assert.equal(result.dataInfo.bars, 1);
  assert.equal(result.dataInfo.first, "2025-01-02T00:00:00.000Z");
  assert.equal(result.dataInfo.last, "2025-01-02T00:00:00.000Z");
  assert.equal(result.equityCurve.length, 1);
}

async function testDatasetSourceIsReachable() {
  await expectBacktestError({ source: "dataset", strategyName: "preset:hull-suite" }, /Dataset source needs --datasetPath/u);
}

async function testTimeframeAliases() {
  const result = await postJson("/api/backtest", {
    source: "sample",
    strategyName: "preset:hull-suite",
    interval: "1hr",
    limit: 50,
    capital: 1000,
  });
  assert.equal(result.config.startingEquity, 1000);
  assert.equal(result.dataInfo.resolvedSource, "sample");
}

async function testPineAutoSettings() {
  const pineSource = `
strategy(
  title = "Metal Trend Flow Daily",
  initial_capital = 1000,
  default_qty_type = strategy.percent_of_equity,
  default_qty_value = 100,
  commission_value = 0.1,
  process_orders_on_close = true
)
hmaLen = input.int(72, "HMA Length")
zLen = input.int(50, "Z-Score Length")
maxAbsZ = input.float(2.2, "Max Absolute Z-Score")
offsetMult = input.float(1.0, "Pullback Ribbon ATR")
signalGap = input.int(5, "Signal Cooldown Bars")
dmiLength = input.int(10, "DMI Length")
dmiSmoothing = input.int(14, "DMI / ADX Smoothing")
minAdx = input.float(8.0, "Minimum ADX")
entryRisk = 1.0
ta.hma(close, hmaLen)
ta.dmi(dmiLength, dmiSmoothing)
strategy.entry("MTF Long", strategy.long)
strategy.exit("MTF Risk", "MTF Long")
`;
  const result = await postJson("/api/backtest", {
    source: "sample",
    strategyName: "pine:auto",
    pineSource,
    limit: 600,
  });
  assert.equal(result.strategyName, "Metal Trend Flow Daily");
  assert.equal(result.config.startingEquity, 1000);
  assert.equal(result.config.commissionRate, 0.001);
  assert.equal(result.config.defaultQtyPct, 100);
  assert.equal(result.config.processOrdersOnClose, true);
}

async function testBlockedOptimizationPreventsDataLoad() {
  const pineSource = `
//@version=6
strategy("Fail Strat", calc_on_every_tick=true)
ta.sma(close, 14)
`;
  try {
    await postJson("/api/optimize", {
      source: "sample",
      strategyName: "pine:auto",
      aiSafeMode: true,
      pineSource,
      limit: 10,
      tickSize: 0.01,
      quantityStep: 0.001,
    });
    assert.fail("Optimization should have been blocked");
  } catch (err) {
    if (err.message === "Optimization should have been blocked") throw err;
    assert.ok(err.message.includes("[BLOCKED_CONFIGURATION] TV_PARITY_SAFE_V1 blocks calc_on_every_tick"), "Blocked incorrectly or loaded data anyway: " + err.message);
  }
}

async function testPineVersionWarnings() {
  const oldVersionSource = `//@version=5
strategy("Old Pine Version", initial_capital=1000)
strategy.entry("L", strategy.long)`;
  const oldAnalysis = analyzePine(oldVersionSource);
  assert.equal(oldAnalysis.pineVersion, 5);
  assert.equal(oldAnalysis.latestSupportedPineVersion, 6);
  assert.match(oldAnalysis.pineVersionWarning ?? "", /Upgrade the first line to \/\/@version=6/u);

  const missingVersionSource = `strategy("Missing Pine Version", initial_capital=1000)
strategy.entry("L", strategy.long)`;
  const missingAnalysis = analyzePine(missingVersionSource);
  assert.equal(missingAnalysis.pineVersion, null);
  assert.match(missingAnalysis.pineVersionWarning ?? "", /header missing/u);

  const result = await postJson("/api/backtest", {
    source: "sample",
    strategyName: "pine:auto",
    pineSource: oldVersionSource,
    interval: "1d",
    limit: 60,
    capital: 1000,
    processOrdersOnClose: true,
    closeOpenAtEnd: true,
  });
  assert.equal(result.runConfig.pineVersion, 5);
  assert.match(result.tradingViewParity.warnings.join(" "), /Upgrade the first line to \/\/@version=6/u);
}





async function testPineStrategyPropertyParsing() {
  const settings = analyzePine(`//@version=6
strategy("Settings",
  initial_capital=1234,
  default_qty_value=50,
  commission_value=0.2,
  slippage=2,
  process_orders_on_close=true,
  calc_on_order_fills=true,
  backtest_fill_limits_assumption=3,
  margin_long=25,
  margin_short=50,
  use_bar_magnifier=true)
if close > open
    strategy.entry("Long", strategy.long)`);
  assert.equal(settings.initialCapital, 1234);
  assert.equal(settings.defaultQtyValue, 50);
  assert.equal(settings.commissionRate, 0.002);
  assert.equal(settings.slippageTicks, 2);
  assert.equal(settings.processOrdersOnClose, true);
  assert.equal(settings.calcOnOrderFills, true);
  assert.equal(settings.backtestFillLimitsAssumptionTicks, 3);
  assert.equal(settings.marginLongPct, 25);
  assert.equal(settings.marginShortPct, 50);
  assert.equal(settings.useBarMagnifier, true);
}



async function testChartDataEndpoint() {
  const result = await postJson("/api/chart-data", {
    source: "sample",
    symbol: "BTCUSDT",
    interval: "1d",
    from: "2026-01-01",
    to: "2026-01-05",
    limit: 5,
  });
  assert.equal(result.dataInfo.marketType, "Sample");
  assert.equal(result.dataInfo.interval, "1d");
  assert.equal(result.dataInfo.bars, 5);
  assert.equal(result.bars.length, 5);
  assert.deepEqual(Object.keys(result.bars[0]), ["timestamp", "open", "high", "low", "close", "volume", "synthetic"]);
}

async function testComplexChartDataEndpointsRemoved() {
  for (const path of ["/api/plan-download", "/api/download-data", "/api/resolve-chart-data-request"]) {
    const response = await fetch(`${baseUrl}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ source: "binance_spot", symbol: "BTCUSDT", interval: "1h" }),
    });
    assert.equal(response.status, 404);
  }
}

async function testParityDiagnostics() {
  const result = await postJson("/api/backtest", {
    source: "sample",
    strategyName: "preset:hull-suite",
    symbol: "SILVER",
    interval: "1d",
    limit: 50,
    capital: 1000,
    slippageTicks: 2,
    tickSize: 0.25,
    backtestFillLimitsAssumptionTicks: 1,
    useBarMagnifier: true,
    calcOnOrderFills: true,
    marginLongPct: 25,
  });
  assert.equal(result.tradingViewParity.slippageTicks, 2);
  assert.equal(result.tradingViewParity.tickSize, 0.25);
  assert.equal(result.tradingViewParity.backtestFillLimitsAssumptionTicks, 1);
  assert.equal(result.tradingViewParity.useBarMagnifier, false);
  assert.match(result.tradingViewParity.warnings.join(" "), /premium feature/);
  assert.match(result.tradingViewParity.warnings.join(" "), /calc_on_order_fills/);
  assert.doesNotMatch(result.tradingViewParity.warnings.join(" "), /Margin simulation uses basic full-position liquidation approximation/);
  assert.equal(result.tradingViewParity.marginLongPct, 25);
  assert.equal(result.tradingViewParity.marginSimulationEnabled, false);
  assert.equal(result.tradingViewParity.marginMode, "off");
}

async function testBarMagnifierMetadata() {
  const result = await postJson("/api/backtest", {
    source: "sample",
    strategyName: "pine:auto",
    symbol: "BTCUSDT",
    interval: "1h",
    limit: 80,
    capital: 1000,
    pineSource: `//@version=6
strategy("BM Metadata", use_bar_magnifier=true, initial_capital=1000)
if bar_index == 1
    strategy.entry("L", strategy.long)
if bar_index == 5
    strategy.close("L")`,
  });
  assert.equal(result.config.useBarMagnifier, false);
  assert.equal(result.config.requestedBarMagnifier, true);
  assert.equal(result.tradingViewParity.useBarMagnifier, false);
  assert.equal(result.tradingViewParity.barMagnifierMode, "off");
  assert.match(result.tradingViewParity.warnings.join(" "), /premium feature/);
  assert.equal(typeof result.tradingViewParity.barMagnifierBarsTotal, "number");
  assert.equal(Number.isFinite(result.metrics.endEquity), true);
}

async function testBarMagnifierLongRangeDiagnostics() {
  const result = await postJson("/api/backtest", {
    source: "sample",
    strategyName: "preset:hull-suite",
    symbol: "BTCUSDT",
    interval: "1d",
    from: "2024-01-01",
    to: "2026-05-24",
    limit: 80,
    capital: 1000,
    useBarMagnifier: true,
  });
  assert.equal(result.config.useBarMagnifier, false);
  assert.equal(result.config.requestedBarMagnifier, true);
  assert.equal(result.tradingViewParity.barMagnifierMode, "off");
  assert.match(result.tradingViewParity.warnings.join(" "), /premium feature/);
  assert.equal(Number.isFinite(result.metrics.endEquity), true);
}

async function testMarginSimulationDefaultOff() {
  const result = await postJson("/api/backtest", {
    source: "sample",
    strategyName: "preset:hull-suite",
    symbol: "SILVER",
    interval: "1d",
    limit: 50,
    capital: 1000,
    marginLongPct: 25,
  });
  assert.equal(result.config.marginSimulationEnabled, false);
  assert.equal(result.tradingViewParity.marginSimulationEnabled, false);
  assert.equal(result.tradingViewParity.marginMode, "off");
  assert.equal(result.metrics.marginCallCount, 0);
  assert.deepEqual(result.marginCalls, []);
  assert.doesNotMatch(result.tradingViewParity.warnings.join(" "), /Margin simulation uses basic full-position liquidation approximation/);
}

async function testMarginSimulationEnabledWarning() {
  const result = await postJson("/api/backtest", {
    source: "sample",
    strategyName: "preset:hull-suite",
    symbol: "SILVER",
    interval: "1d",
    limit: 50,
    capital: 1000,
    marginSimulationEnabled: true,
    marginLongPct: 25,
  });
  assert.equal(result.config.marginSimulationEnabled, true);
  assert.equal(result.tradingViewParity.marginSimulationEnabled, true);
  assert.equal(result.tradingViewParity.marginMode, "basic");
  assert.match(result.tradingViewParity.warnings.join(" "), /Margin simulation uses basic full-position liquidation approximation/);
}

async function testTradingViewAliasParityDiagnostics() {
  const result = await postJson("/api/backtest", {
    source: "tradingview",
    strategyName: "preset:hull-suite",
    symbol: "silver",
    interval: "1d",
    from: "2017-11-14",
    to: "2026-05-24",
    limit: 700,
    capital: 1000,
    refreshTradingViewData: true,
  });
  assert.ok(["TVC:SILVER", "OANDA:XAGUSD"].includes(result.dataInfo.resolvedSymbol));
  assert.equal(result.tradingViewParity.requestedSymbol, "silver");
  assert.equal(result.tradingViewParity.resolvedSymbol, result.dataInfo.resolvedSymbol);
  assert.equal(result.tradingViewParity.sourceSymbol, result.dataInfo.resolvedSymbol);
  assert.equal(result.tradingViewParity.marketOrderFill, "next_open");
  assert.notEqual(result.tradingViewParity.marketOrderFill, undefined);
  assert.equal(result.tradingViewParity.refreshTradingViewData, true);
  assert.equal(typeof result.tradingViewParity.actualLastCandleTimestamp, "string");
  assert.equal(typeof result.tradingViewParity.cacheRefreshed, "boolean");
  assert.equal(Number.isFinite(result.metrics.endEquity), true);
  assert.match(result.tradingViewParity.warnings.join(" "), /TradingView alias used: requested "silver" resolved to "(TVC:SILVER|OANDA:XAGUSD)"/);
}

async function testGenericPastedPineStrategy() {
  const pineSource = `//@version=6
strategy("Simple Paste Test", initial_capital=1000, default_qty_type=strategy.percent_of_equity, default_qty_value=100)
len = input.int(20, "Len")
ma = ta.sma(close, len)
longCondition = close > ma
exitCondition = close < ma
if longCondition
    strategy.entry("Long", strategy.long)
if exitCondition
    strategy.close("Long")`;
  const result = await postJson("/api/backtest", {
    source: "sample",
    strategyName: "pine:auto",
    pineSource,
    interval: "1d",
    limit: 300,
    capital: 1000,
    qtyPct: 100,
    processOrdersOnClose: true,
    closeOpenAtEnd: true,
  });
  assert.equal(result.strategyName, "Simple Paste Test / Pine adapter");
  assert.ok(result.metrics.tradeCount > 0);
  assert.ok(Number.isFinite(result.metrics.endEquity));
}

async function testGenericPastedPineCustomFunction() {
  const pineSource = `//@version=6
strategy(
  title = "Function Paste Test",
  initial_capital = 1000,
  default_qty_type = strategy.percent_of_equity,
  default_qty_value = 100
)
isBull(float a, float b) =>
    ok = a > b
    ok
if isBull(close, open)
    strategy.entry("Long", strategy.long)
if not isBull(close, open)
    strategy.close("Long")`;
  const result = await postJson("/api/backtest", {
    source: "sample",
    strategyName: "pine:auto",
    pineSource,
    interval: "1d",
    limit: 300,
    capital: 1000,
    qtyPct: 100,
    processOrdersOnClose: true,
    closeOpenAtEnd: true,
  });
  assert.equal(result.strategyName, "Function Paste Test / Pine adapter");
  assert.ok(result.metrics.tradeCount > 0);
  assert.ok(Number.isFinite(result.metrics.endEquity));
}

async function testGenericPastedPineTrueRangeStoch() {
  const pineSource = `//@version=6
strategy("TR Stoch Paste Test", initial_capital=1000, default_qty_type=strategy.percent_of_equity, default_qty_value=100)
trValue = ta.tr(true)
rsiValue = ta.rsi(close, 14)
stochRaw = ta.stoch(rsiValue, rsiValue, rsiValue, 14)
longOk = trValue > 0 and stochRaw > 50
if longOk
    strategy.entry("Long", strategy.long)
if stochRaw < 40
    strategy.close("Long")`;
  const result = await postJson("/api/backtest", {
    source: "sample",
    strategyName: "pine:auto",
    pineSource,
    interval: "1d",
    limit: 300,
    capital: 1000,
    qtyPct: 100,
    processOrdersOnClose: true,
    closeOpenAtEnd: true,
  });
  assert.equal(result.strategyName, "TR Stoch Paste Test / Pine adapter");
  assert.ok(result.metrics.tradeCount > 0);
  assert.ok(Number.isFinite(result.metrics.endEquity));
}

async function testGenericPineTaHelperExpansion() {
  const pineSource = `//@version=6
strategy("TA Helper Expansion", initial_capital=1000, default_qty_type=strategy.percent_of_equity, default_qty_value=100)
[basis, upper, lower] = ta.bb(close, 10, 2)
momentum = ta.mom(close, 2)
rocValue = ta.roc(close, 2)
devValue = ta.dev(close, 10)
varianceValue = ta.variance(close, 10)
linregValue = ta.linreg(close, 10, 0)
green = close > open
barsAgo = ta.barssince(green)
lastGreenClose = ta.valuewhen(green, close, 0)
helperReady = not na(basis) and not na(momentum) and not na(rocValue) and not na(devValue) and not na(varianceValue) and not na(linregValue) and not na(barsAgo) and not na(lastGreenClose)
if helperReady and close > basis
    strategy.entry("Long", strategy.long)
if helperReady and close < basis
    strategy.close("Long")`;
  const result = await postJson("/api/backtest", {
    source: "sample",
    strategyName: "pine:auto",
    pineSource,
    interval: "1d",
    limit: 180,
    capital: 1000,
    qtyPct: 100,
    processOrdersOnClose: true,
    closeOpenAtEnd: true,
  });
  assert.equal(result.strategyName, "TA Helper Expansion / Pine adapter");
  assert.equal(result.runConfig.executionRoute, "generic-pine");
  assert.ok(Number.isFinite(result.metrics.endEquity));
  assert.doesNotMatch(result.tradingViewParity.warnings.join(" "), /Unsupported Pine/u);
}

async function testGenericPineMathHelpers() {
  const pineSource = `//@version=6
strategy("Math Helper Expansion", initial_capital=1000, default_qty_type=strategy.percent_of_equity, default_qty_value=100)
spread = math.abs(close - open)
root = math.sqrt(16)
powered = math.pow(2, 3)
rounded = math.round(spread)
bounded = math.max(math.min(powered, 8), math.floor(root))
wave = math.sin(0) + math.cos(0) + math.tan(0)
growth = math.log(math.exp(1))
if rounded >= 0 and bounded >= 4 and wave >= 1 and growth > 0
    strategy.entry("Long", strategy.long)
if close < open
    strategy.close("Long")`;
  const result = await postJson("/api/backtest", {
    source: "sample",
    strategyName: "pine:auto",
    pineSource,
    interval: "1d",
    limit: 80,
    capital: 1000,
    processOrdersOnClose: true,
    closeOpenAtEnd: true,
  });
  assert.equal(result.strategyName, "Math Helper Expansion / Pine adapter");
  assert.equal(result.runConfig.executionRoute, "generic-pine");
  assert.ok(Number.isFinite(result.metrics.endEquity));
}

async function testGenericPineNzNaHelpers() {
  const pineSource = `//@version=6
strategy("NZ NA Helper Expansion", initial_capital=1000, default_qty_type=strategy.percent_of_equity, default_qty_value=100)
missing = close[999]
safeClose = nz(missing, close)
if na(missing) and safeClose > 0
    strategy.entry("Long", strategy.long)
if bar_index > 5
    strategy.close("Long")`;
  const result = await postJson("/api/backtest", {
    source: "sample",
    strategyName: "pine:auto",
    pineSource,
    interval: "1d",
    limit: 30,
    capital: 1000,
    processOrdersOnClose: true,
    closeOpenAtEnd: true,
  });
  assert.equal(result.strategyName, "NZ NA Helper Expansion / Pine adapter");
  assert.ok(Number.isFinite(result.metrics.endEquity));
  assert.ok(result.metrics.tradeCount > 0);
}

async function testGenericPineManualBarstateVariables() {
  const pineSource = `//@version=6
strategy("Manual Barstate Variables", initial_capital=1000, default_qty_type=strategy.fixed, default_qty_value=1, process_orders_on_close=true)
if barstate.isfirst and barstate.isconfirmed and barstate.ishistory and barstate.isnew and not barstate.isrealtime
    strategy.entry("L", strategy.long)
if barstate.islastconfirmedhistory and strategy.position_size > 0
    strategy.close("L")`;
  const result = await postJson("/api/backtest", {
    source: "csv",
    strategyName: "pine:auto",
    pineSource,
    csvText: smallCsv(),
    capital: 1000,
    processOrdersOnClose: true,
  });
  assert.equal(result.strategyName, "Manual Barstate Variables / Pine adapter");
  assert.equal(result.runConfig.executionRoute, "generic-pine");
  assert.ok(Number.isFinite(result.metrics.endEquity));
  assert.ok(result.metrics.tradeCount > 0);
}

async function testGenericPineStrategyStateVariables() {
  const pineSource = `//@version=6
strategy("Manual Strategy State Variables", initial_capital=1000, default_qty_type=strategy.fixed, default_qty_value=1, process_orders_on_close=true)
if bar_index == 0 and strategy.equity == strategy.initial_capital and strategy.closedtrades == 0 and strategy.opentrades == 0
    strategy.entry("L", strategy.long, qty=1)
stateReady = bar_index > 0 and strategy.position_size > 0 and not na(strategy.position_avg_price) and strategy.position_entry_name == "L" and strategy.equity > 0 and strategy.openprofit >= 0 and strategy.netprofit == 0 and strategy.opentrades > 0
if stateReady
    strategy.close("L")`;
  const result = await postJson("/api/backtest", {
    source: "csv",
    strategyName: "pine:auto",
    pineSource,
    csvText: smallCsv(),
    capital: 1000,
    processOrdersOnClose: true,
  });
  assert.equal(result.strategyName, "Manual Strategy State Variables / Pine adapter");
  assert.equal(result.runConfig.executionRoute, "generic-pine");
  assert.equal(result.metrics.tradeCount, 1);
  assert.ok(Number.isFinite(result.metrics.endEquity));
}

async function testGenericPineSyminfoTimeframeVariables() {
  const pineSource = `//@version=6
strategy("Manual Syminfo Timeframe Variables", initial_capital=1000, default_qty_type=strategy.fixed, default_qty_value=1)
symbolReady = syminfo.mintick == 0.1 and syminfo.pointvalue == 1 and syminfo.ticker == "BTCUSDT" and syminfo.tickerid == "BINANCE:BTCUSDT" and syminfo.prefix == "BINANCE" and syminfo.currency == "USDT" and syminfo.basecurrency == "BTC"
timeReady = timeframe.period == "1h" and timeframe.multiplier == 1 and timeframe.isintraday and not timeframe.isdaily and not timeframe.isweekly
if symbolReady and timeReady
    strategy.entry("L", strategy.long)
if bar_index > 1
    strategy.close("L")`;
  const result = await postJson("/api/backtest", {
    source: "csv",
    strategyName: "pine:auto",
    pineSource,
    csvText: smallCsv(),
    symbol: "BINANCE:BTCUSDT",
    interval: "1h",
    tickSize: 0.1,
    capital: 1000,
    processOrdersOnClose: true,
  });
  assert.equal(result.strategyName, "Manual Syminfo Timeframe Variables / Pine adapter");
  assert.equal(result.runConfig.executionRoute, "generic-pine");
  assert.ok(result.metrics.tradeCount > 0);
  assert.ok(Number.isFinite(result.metrics.endEquity));
}

async function testGenericPineReleaseNoteBuiltins() {
  const pineSource = `//@version=6
strategy("Release Note Builtins", initial_capital=1000, default_qty_type=strategy.fixed, default_qty_value=1, process_orders_on_close=true)
activeFlag = input.bool(true, "Enable entry", active=true)
readySymbol = syminfo.current_contract == "BINANCE:BTCUSDT" and syminfo.main_tickerid == syminfo.tickerid and syminfo.isin == "" and syminfo.mincontract == 0
readyTimeframe = timeframe.main_period == timeframe.period
if activeFlag and readySymbol and readyTimeframe and bar_index == 0
    strategy.entry("L", strategy.long, qty=1)
if bar_index == 1
    strategy.close("L")
avgReady = strategy.closedtrades > 0 and strategy.avg_trade != 0 and strategy.avg_winning_trade >= 0 and strategy.avg_losing_trade <= 0
if avgReady and close < 0
    strategy.entry("Never", strategy.long)`;
  const result = await postJson("/api/backtest", {
    source: "csv",
    strategyName: "pine:auto",
    pineSource,
    csvText: smallCsv(),
    symbol: "BINANCE:BTCUSDT",
    interval: "1h",
    capital: 1000,
    processOrdersOnClose: true,
    closeOpenAtEnd: true,
  });
  assert.equal(result.strategyName, "Release Note Builtins / Pine adapter");
  assert.equal(result.runConfig.executionRoute, "generic-pine");
  assert.equal(result.metrics.tradeCount, 1);
  assert.ok(Number.isFinite(result.metrics.endEquity));
}

async function testGenericPineManualNaNzHistoryReference() {
  const pineSource = `//@version=6
strategy("Manual NA NZ History", initial_capital=1000, default_qty_type=strategy.fixed, default_qty_value=1, process_orders_on_close=true)
prior = close[1]
safePrior = nz(prior, close)
if bar_index == 0 and na(prior) and safePrior > 0
    strategy.entry("L", strategy.long)
if bar_index == 1 and not na(prior) and nz(prior) > 0 and strategy.position_size > 0
    strategy.close("L")`;
  const result = await postJson("/api/backtest", {
    source: "csv",
    strategyName: "pine:auto",
    pineSource,
    csvText: smallCsv(),
    capital: 1000,
    processOrdersOnClose: true,
  });
  assert.equal(result.strategyName, "Manual NA NZ History / Pine adapter");
  assert.equal(result.runConfig.executionRoute, "generic-pine");
  assert.equal(result.metrics.tradeCount, 1);
  assert.ok(Number.isFinite(result.metrics.endEquity));
}

async function testGenericPineChartOnlyVisualsIgnored() {
  const pineSource = `//@version=6
strategy("Visual Calls Ignored", initial_capital=1000, default_qty_type=strategy.percent_of_equity, default_qty_value=100)
p1 = plot(close)
p2 = plot(open)
plotshape(close > open)
hline(100)
fill(p1, p2)
barcolor(close > open ? color.green : color.red)
bgcolor(close > open ? color.green : color.red)
alertcondition(close > open, "Green", "Green candle")
if close > open
    strategy.entry("Long", strategy.long)
if close < open
    strategy.close("Long")`;
  const result = await postJson("/api/backtest", {
    source: "sample",
    strategyName: "pine:auto",
    pineSource,
    interval: "1d",
    limit: 80,
    capital: 1000,
    processOrdersOnClose: true,
    closeOpenAtEnd: true,
  });
  assert.equal(result.strategyName, "Visual Calls Ignored / Pine adapter");
  assert.equal(result.runConfig.executionRoute, "generic-pine");
  assert.ok(Number.isFinite(result.metrics.endEquity));
}

async function testGenericPineCloseAllCancelAndExitArgs() {
  const closeAllSource = `//@version=6
strategy("Generic Close All", initial_capital=1000, default_qty_type=strategy.fixed, default_qty_value=1, process_orders_on_close=true, pyramiding=1)
if bar_index == 0
    strategy.entry("A", strategy.long, qty=1)
    strategy.entry("B", strategy.long, qty=1)
if bar_index == 1 and strategy.position_size > 0
    strategy.close_all()`;
  const closeAll = await postJson("/api/backtest", {
    source: "csv",
    strategyName: "pine:auto",
    pineSource: closeAllSource,
    csvText: smallCsv(),
    capital: 1000,
  });
  assert.equal(closeAll.metrics.tradeCount, 2);
  assert.equal(closeAll.openPosition, null);

  const cancelSource = `//@version=6
strategy("Generic Cancel Exit", initial_capital=1000, default_qty_type=strategy.fixed, default_qty_value=1, process_orders_on_close=true)
if bar_index == 0
    strategy.entry("L", strategy.long, qty=1)
if strategy.position_size > 0
    strategy.exit("X", "L", stop=95, limit=105, qty_percent=100)
    strategy.cancel("X")`;
  const cancel = await postJson("/api/backtest", {
    source: "csv",
    strategyName: "pine:auto",
    pineSource: cancelSource,
    csvText: smallCsv(),
    capital: 1000,
  });
  assert.equal(cancel.metrics.tradeCount, 0);
  assert.equal(cancel.openPosition.quantity, 1);

  const exitArgsSource = `//@version=6
strategy("Generic Exit Args", initial_capital=1000, default_qty_type=strategy.fixed, default_qty_value=1, process_orders_on_close=true)
if bar_index == 0
    strategy.entry("L", strategy.long, qty=1)
if strategy.position_size > 0
    strategy.exit("X", "L", profit=5, loss=5, qty_percent=100, trail_points=2, trail_offset=2)`;
  const exitArgs = await postJson("/api/backtest", {
    source: "csv",
    strategyName: "pine:auto",
    pineSource: exitArgsSource,
    csvText: smallCsv(),
    capital: 1000,
    tickSize: 1,
  });
  assert.equal(exitArgs.metrics.tradeCount, 1);
  assert.ok(["take_profit", "trailing_stop", "stop_loss"].includes(exitArgs.trades[0].exitReason));
}

async function testGenericPineSizingAndPyramidingSettings() {
  const pineSource = `//@version=6
strategy("Generic Sizing Pyramiding", initial_capital=1000, default_qty_type=strategy.fixed, default_qty_value=2, process_orders_on_close=true, pyramiding=1)
if bar_index == 0
    strategy.entry("A", strategy.long)
    strategy.entry("B", strategy.long)
    strategy.entry("C", strategy.long)`;
  const result = await postJson("/api/backtest", {
    source: "csv",
    strategyName: "pine:auto",
    pineSource,
    csvText: smallCsv(),
    capital: 1000,
  });
  assert.equal(result.config.defaultQtyType, "fixed");
  assert.equal(result.config.defaultQtyValue, 2);
  assert.equal(result.config.pyramiding, 1);
  assert.equal(result.openPosition.quantity, 4);
}

async function testGenericPineImmediateClose() {
  const pineSource = `//@version=6
strategy("Generic Immediate Close", initial_capital=1000, default_qty_type=strategy.fixed, default_qty_value=1)
if bar_index == 0
    strategy.entry("L", strategy.long)
if bar_index == 1 and strategy.position_size > 0
    strategy.close("L", immediately=true)`;
  const result = await postJson("/api/backtest", {
    source: "csv",
    strategyName: "pine:auto",
    pineSource,
    csvText: smallCsv(),
    capital: 1000,
  });
  assert.equal(result.metrics.tradeCount, 1);
  assert.equal(result.trades[0].exitTime, "2025-01-02T00:00:00.000Z");
  assert.equal(result.trades[0].exitPrice, 102);
}

async function testPineAllowEntryInRestrictions() {
  const longOnlyShort = await runAllowEntryInPine({
    title: "Allow Long Only",
    allowLine: "strategy.risk.allow_entry_in(strategy.direction.long)",
    entryLine: 'strategy.entry("S", strategy.short)',
  });
  assert.equal(longOnlyShort.runConfig.allowedEntryDirection, "long");
  assert.equal(longOnlyShort.tradingViewParity.allowedEntryDirection, "long");
  assert.equal(longOnlyShort.metrics.tradeCount, 0);
  assert.equal(longOnlyShort.openPosition, null);
  assert.doesNotMatch(longOnlyShort.tradingViewParity.warnings.join(" "), /allow_entry_in|Unsupported Pine/);

  const shortOnlyLong = await runAllowEntryInPine({
    title: "Allow Short Only",
    allowLine: "strategy.risk.allow_entry_in(strategy.direction.short)",
    entryLine: 'strategy.entry("L", strategy.long)',
  });
  assert.equal(shortOnlyLong.runConfig.allowedEntryDirection, "short");
  assert.equal(shortOnlyLong.tradingViewParity.allowedEntryDirection, "short");
  assert.equal(shortOnlyLong.metrics.tradeCount, 0);
  assert.equal(shortOnlyLong.openPosition, null);

  const allLong = await runAllowEntryInPine({
    title: "Allow All",
    allowLine: "strategy.risk.allow_entry_in(strategy.direction.all)",
    entryLine: 'strategy.entry("L", strategy.long)',
  });
  assert.equal(allLong.runConfig.allowedEntryDirection, "all");
  assert.equal(allLong.tradingViewParity.allowedEntryDirection, "all");
  assert.equal(allLong.metrics.tradeCount, 1);
  assert.equal(allLong.trades[0].side, "long");

  const whitespace = await postJson("/api/analyze-pine", {
    pineSource: allowEntryInPine({
      title: "Whitespace Allow Long",
      allowLine: "strategy.risk.allow_entry_in( strategy.direction.long )",
      entryLine: 'strategy.entry("S", strategy.short)',
    }),
  });
  assert.equal(whitespace.allowedEntryDirection, "long");
  assert.equal(whitespace.allowEntryInUnsupported, false);
}

async function runAllowEntryInPine({ title, allowLine, entryLine }) {
  return postJson("/api/backtest", {
    source: "sample",
    strategyName: "pine:auto",
    pineSource: allowEntryInPine({ title, allowLine, entryLine }),
    interval: "1d",
    limit: 12,
    capital: 1000,
    qtyPct: 100,
    processOrdersOnClose: true,
    closeOpenAtEnd: true,
  });
}

function allowEntryInPine({ title, allowLine, entryLine }) {
  return `//@version=6
strategy("${title}", overlay=true)
${allowLine}
if bar_index == 1
    ${entryLine}`;
}

async function testPineInputVariableParamOverride() {
  const pineSource = `//@version=6
strategy("Input Override Test", initial_capital=1000, default_qty_type=strategy.percent_of_equity, default_qty_value=100)
threshold = input.float(999999, "Threshold Price")
if close > threshold
    strategy.entry("Long", strategy.long)
if close < open
    strategy.close("Long")`;
  const result = await postJson("/api/backtest", {
    source: "sample",
    strategyName: "pine:auto",
    pineSource,
    params: { threshold: 1 },
    interval: "1d",
    limit: 80,
    capital: 1000,
    qtyPct: 100,
    processOrdersOnClose: true,
    closeOpenAtEnd: true,
  });
  assert.equal(result.strategyName, "Input Override Test / Pine adapter");
  assert.ok(result.metrics.tradeCount > 0);
}

async function testUnsupportedPastedPineFailsClearly() {
  await expectBacktestError({
    source: "sample",
    strategyName: "pine:auto",
    limit: 100,
    pineSource: `//@version=6
strategy("Unsupported")
arr = array.new_float(0)
if close > open
    strategy.entry("Long", strategy.long)`,
  }, /Unsupported Pine feature array\.new_float.*manual adapter/);
}

async function testUnsupportedPineMissingHelperCandidateFailsClearly() {
  await expectBacktestError({
    source: "sample",
    strategyName: "pine:auto",
    limit: 100,
    pineSource: `//@version=6
strategy("Missing Helper")
anchored = ta.vwap(close)
if close > anchored
    strategy.entry("Long", strategy.long)`,
  }, /Unsupported Pine helper ta\.vwap near: ta\.vwap\(close\).*stateless helper with regression tests/);
}

async function testUnsupportedPremiumFootprintFailsClearly() {
  await expectBacktestError({
    source: "sample",
    strategyName: "pine:auto",
    limit: 100,
    pineSource: `//@version=6
strategy("Premium Footprint")
fp = request.footprint(syminfo.tickerid, "1", close)
if close > open
    strategy.entry("Long", strategy.long)`,
  }, /Unsupported Pine feature request\.footprint.*Premium\/Ultimate.*free\/non-premium engine/);
}

async function testUnsupportedTimeSessionLookupFailsClearly() {
  await expectBacktestError({
    source: "sample",
    strategyName: "pine:auto",
    limit: 100,
    pineSource: `//@version=6
strategy("Time Lookup")
sessionTime = time("1D", "0930-1600", timeframe_bars_back=1)
if close > open
    strategy.entry("Long", strategy.long)`,
  }, /Unsupported Pine feature time\(\).*timeframe_bars_back.*OHLC engine/);
}

async function testRequestSecurityHigherTimeframeMapping() {
  const pineSource = `//@version=6
strategy("HTF Mapping")
htfOff = request.security(syminfo.tickerid, "4H", close, gaps=barmerge.gaps_off, lookahead=barmerge.lookahead_off)
htfGaps = request.security(syminfo.tickerid, "4H", close, gaps=barmerge.gaps_on, lookahead=barmerge.lookahead_off)
htfSafe = request.security(syminfo.tickerid, "4H", close[1], gaps=barmerge.gaps_off, lookahead=barmerge.lookahead_on)
if close < 0
    strategy.entry("L", strategy.long)`;
  const result = await postJson("/api/backtest", {
    source: "csv",
    strategyName: "pine:auto",
    pineSource,
    csvText: hourlySecurityCsv(),
    interval: "1h",
    debugMode: true,
  });
  const rows = result.signalDebugRows;
  assert.deepEqual(rows.map((row) => row.htfOff), [null, null, null, 104, 104, 104, 104, 108, 108, 108, 108, 112]);
  assert.deepEqual(rows.map((row) => row.htfGaps), [null, null, null, 104, null, null, null, 108, null, null, null, 112]);
  assert.deepEqual(rows.map((row) => row.htfSafe), [null, null, null, null, 104, 104, 104, 104, 108, 108, 108, 108]);
  assert.equal(result.runConfig.requestSecurityDataMode, "chart_aggregation");
  assert.match(result.tradingViewParity.warnings.join(" "), /exchange-session parity is not guaranteed/iu);
}

async function testRequestSecurityInputTimeframeAndIndicator() {
  const pineSource = `//@version=6
strategy("HTF Indicator")
htf = input.timeframe("4H", "Trend timeframe")
fast = input.int(2, "Fast")
f_htf_ema(src, length) => ta.ema(src, length)
htfEma = request.security(syminfo.ticker, htf, f_htf_ema(close, fast), lookahead=barmerge.lookahead_off)
[dPlus, dMinus, dAdx] = request.security(syminfo.ticker, htf, ta.dmi(2, 2), lookahead=barmerge.lookahead_off)
if close < 0
    strategy.entry("L", strategy.long)`;
  const result = await postJson("/api/backtest", {
    source: "csv",
    strategyName: "pine:auto",
    pineSource,
    csvText: hourlySecurityCsv(),
    interval: "1h",
    debugMode: true,
  });
  const values = result.signalDebugRows.map((row) => row.htfEma);
  // Pine ta.ema seeds from the first complete SMA window. With length=2 the
  // first 4H close is therefore na; the second seeds at (104 + 108) / 2.
  assert.equal(values[3], null);
  assert.equal(values[7], 106);
  assert.equal(values[11], 110);
  assert.equal(Number.isFinite(result.signalDebugRows[11].dPlus), true);
  assert.equal(Number.isFinite(result.signalDebugRows[11].dMinus), true);
  assert.deepEqual(result.runConfig.unsupportedPineFeatures, []);
}

async function testTvParitySafeV1BlocksExecution() {
  await expectBacktestError({
    source: "sample",
    strategyName: "pine:auto",
    certificationProfile: "TV_PARITY_SAFE_V1",
    limit: 100,
    tickSize: 0.01,
    quantityStep: 0.001,
    pineSource: `//@version=6
strategy("Blocked By Safe")
if close > open
    strategy.entry("L", strategy.long)
    strategy.exit("L", qty_percent=50)`
  }, /\[BLOCKED_UNSUPPORTED\] TV_PARITY_SAFE_V1 blocks partial exits/);
}

async function testTvParitySafeV1NoWarningsIsSafeNotVerified() {
  const result = await postJson("/api/backtest", {
    source: "sample",
    strategyName: "pine:auto",
    certificationProfile: "TV_PARITY_SAFE_V1",
    limit: 100,
    tickSize: 0.01,
    quantityStep: 0.001,
    pineSource: `//@version=6
strategy("Safe No Warnings", margin_long=0, margin_short=0)
if close > open
    strategy.entry("L", strategy.long)`
  });
  assert.equal(result.runConfig.executionRoute, "generic-pine");
  assert.equal(result.runConfig.certificationStatus, "TV_PARITY_SAFE");
  assert.equal(result.runFingerprint.certificationStatus, "TV_PARITY_SAFE");
  assert.equal(result.tradingViewParity.warnings.length, 0);
}

async function testRequestSecurityCrossSymbolFailsClearly() {
  await expectBacktestError({
    source: "csv",
    strategyName: "pine:auto",
    interval: "1h",
    csvText: hourlySecurityCsv(),
    pineSource: `//@version=6
strategy("Cross Symbol")
other = request.security("BINANCE:ETHUSDT", "4H", close)
if close > other
    strategy.entry("L", strategy.long)`,
  }, /cross-symbol data is not supported yet/iu);
}

async function testUnsupportedPineMarginLiquidationVariableFailsClearly() {
  await expectBacktestError({
    source: "sample",
    strategyName: "pine:auto",
    limit: 100,
    pineSource: `//@version=6
strategy("Unsupported Margin Liquidation")
liq = strategy.margin_liquidation_price
if close > liq
    strategy.entry("Long", strategy.long)`,
  }, /Unsupported Pine v6 variable strategy\.margin_liquidation_price.*not yet exposed/);
}

async function testUnsupportedPineLoopsFailClearly() {
  await expectBacktestError({
    source: "sample",
    strategyName: "pine:auto",
    limit: 100,
    pineSource: `//@version=6
strategy("Unsupported Loop")
total = 0.0
for i = 0 to 10
    total := total + close
if close > open
    strategy.entry("Long", strategy.long)`,
  }, /Unsupported loop.*for i = 0 to 10.*does not support Pine loops/);
}

async function testUnsupportedPineObjectsFailClearly() {
  await expectBacktestError({
    source: "sample",
    strategyName: "pine:auto",
    limit: 100,
    pineSource: `//@version=6
strategy("Unsupported Objects")
trendLine = line.new(bar_index, close, bar_index + 1, close)
if close > open
    strategy.entry("Long", strategy.long)`,
  }, /Unsupported Pine feature line\.new.*manual adapter/);

  await expectBacktestError({
    source: "sample",
    strategyName: "pine:auto",
    limit: 100,
    pineSource: `//@version=6
strategy("Unsupported Table")
t = table.new(position.top_right, 2, 2)
if close > open
    strategy.entry("Long", strategy.long)`,
  }, /Unsupported Pine feature table\.new.*manual adapter/);
}

async function expectBacktestError(body, pattern) {
  const response = await fetch(`${baseUrl}/api/backtest`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (response.status !== 400) {
    const text = await response.text();
    console.error("Expected 400, but got", response.status, text);
    assert.equal(response.status, 400, text);
  } else {
    const json = await response.json();
    assert.match(json.error, pattern);
  }
}

async function getJson(path) {
  const response = await fetch(`${baseUrl}${path}`);
  assert.equal(response.status, 200);
  return response.json();
}

async function postJson(path, body) {
  const response = await fetch(`${baseUrl}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const json = await response.json();
  assert.equal(response.status, 200, json.error);
  return json;
}

function smallCsv() {
  return [
    "time,open,high,low,close,volume",
    "2025-01-01,100,101,99,100,0",
    "2025-01-02,101,103,96,102,0",
    "2025-01-03,102,108,94,106,0",
    "2025-01-04,106,109,93,104,0",
  ].join("\n");
}

function hourlySecurityCsv() {
  const rows = ["time,open,high,low,close,volume"];
  for (let index = 0; index < 12; index += 1) {
    const close = 101 + index;
    rows.push(`2025-01-01T${String(index).padStart(2, "0")}:00:00Z,${close - 1},${close + 1},${close - 2},${close},1`);
  }
  return rows.join("\n");
}

async function exists(path) {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

function getDefaultSafePine() {
  return `//@version=6
strategy("Safe", initial_capital=1000, margin_long=0, margin_short=0)
strategy.entry("L", strategy.long)
strategy.exit("R", "L", stop=100)`;
}

async function testEffectiveProcessOrdersOnCloseRejection() {
  await expectBacktestError({
    source: "sample", pineSource: getDefaultSafePine(), aiSafeMode: true, processOrdersOnClose: true
  }, /\[BLOCKED_CONFIGURATION\] TV_PARITY_SAFE_V1 strictly enforces processOrdersOnClose=false/);
}

async function testEffectivePyramidingRejection() {
  await expectBacktestError({
    source: "sample", pineSource: getDefaultSafePine(), aiSafeMode: true, pyramiding: 3
  }, /\[BLOCKED_CONFIGURATION\] TV_PARITY_SAFE_V1 strictly limits pyramiding to 0/);
}

async function testEffectiveCommissionConflictRejection() {
  const pineSource = `//@version=6\nstrategy("Safe", initial_capital=1000, commission_value=0.1, margin_long=0, margin_short=0)\nstrategy.entry("L", strategy.long)\nstrategy.exit("R", "L", stop=100)`;
  await expectBacktestError({
    source: "sample", pineSource, aiSafeMode: true, commission: 0.2
  }, /\[BLOCKED_CONFIGURATION\] TV_PARITY_SAFE_V1 blocks commission overrides/);
}

async function testEffectiveBarMagnifierRejection() {
  await expectBacktestError({
    source: "sample", pineSource: getDefaultSafePine(), aiSafeMode: true, useBarMagnifier: true
  }, /\[BLOCKED_PREMIUM_FEATURE\] TV_PARITY_SAFE_V1 strictly disables Bar Magnifier/);
}

async function testMissingQuantityStepRejection() {
  await expectBacktestError({
    source: "sample", pineSource: getDefaultSafePine(), aiSafeMode: true, tickSize: 0.01, quantityStep: -1
  }, /\[BLOCKED_DATA_CONTRACT\] TV_PARITY_SAFE_V1 requires a valid positive quantityStep/);
  await expectBacktestError({
    source: "sample", pineSource: getDefaultSafePine(), aiSafeMode: true, tickSize: 0
  }, /\[BLOCKED_DATA_CONTRACT\] TV_PARITY_SAFE_V1 requires a valid positive tickSize/);
}

async function testAmbiguousTradingViewSymbolRejection() {
  await expectBacktestError({
    source: "tradingview", symbol: "BTCUSDT", pineSource: getDefaultSafePine(), aiSafeMode: true, tickSize: 0.01, quantityStep: 0.001
  }, /\[BLOCKED_DATA_CONTRACT\] TV_PARITY_SAFE requires fully qualified symbol/);
}

async function testRequestSecurityAggregationWarningSafeStatus() {
  const pineSource = `//@version=6
strategy("Safe", initial_capital=1000, margin_long=0, margin_short=0)
s = request.security(syminfo.tickerid, "1D", close)
if close > s
    strategy.entry("L", strategy.long)
strategy.exit("R", "L", stop=100)`;
  const result = await postJson("/api/backtest", {
    source: "sample", pineSource, aiSafeMode: true, tickSize: 0.01, quantityStep: 0.001, csvText: smallCsv(), interval: "1h"
  });
  assert.equal(result.runFingerprint.certificationStatus, "UNVERIFIED");
  assert.ok(result.runFingerprint.tradingViewParity.warnings.some(w => w.includes("downgraded to UNVERIFIED due to request.security aggregation warnings")));
}

async function testAiSafeModeCannotBeDisabled() {
  await expectBacktestError({
    source: "sample", pineSource: getDefaultSafePine(), aiSafeMode: true, certificationProfile: "none", pyramiding: 3
  }, /\[BLOCKED_CONFIGURATION\] TV_PARITY_SAFE_V1 strictly limits pyramiding to 0/);
}

async function testLegacyModeRemainsUnverified() {
  const result = await postJson("/api/backtest", {
    source: "sample", pineSource: getDefaultSafePine(), tickSize: 0.01, quantityStep: 0.001, csvText: smallCsv()
  });
  assert.equal(result.runFingerprint.certificationStatus, "UNVERIFIED");
}

async function testSyntheticCertifiedConfigurationPasses() {
  const result = await postJson("/api/backtest", {
    source: "sample", symbol: "BINANCE:BTCUSDT", pineSource: getDefaultSafePine(), aiSafeMode: true, tickSize: 0.01, quantityStep: 0.001, csvText: smallCsv()
  });
  assert.equal(result.runFingerprint.certificationStatus, "TV_PARITY_SAFE");
  assert.equal(result.runFingerprint.certificationProfile, "TV_PARITY_SAFE_V1");
}



async function testBuildRunContextCertificationProfileResolution() {
  const safePine = getDefaultSafePine();

  // aiSafeMode=true must resolve to TV_PARITY_SAFE_V1
  const ctxSafe = buildRunContext(
    { source: "sample", symbol: "BINANCE:BTCUSDT", aiSafeMode: true, pineSource: safePine, tickSize: 0.01, quantityStep: 0.001 },
    { pineSource: safePine, params: {} }
  );
  assert.equal(ctxSafe.runConfig.certificationProfile, "TV_PARITY_SAFE_V1",
    "aiSafeMode=true must select TV_PARITY_SAFE_V1");
  assert.equal(ctxSafe.dataRequest.certificationProfile, "TV_PARITY_SAFE_V1",
    "dataRequest.certificationProfile must match runConfig");

  // AI provenance is a first-class non-bypassable alias for aiSafeMode.
  const ctxAiOrigin = buildRunContext(
    { source: "sample", symbol: "BINANCE:BTCUSDT", strategyOrigin: "ai", certificationProfile: "none", pineSource: safePine, tickSize: 0.01, quantityStep: 0.001 },
    { pineSource: safePine, params: {} }
  );
  assert.equal(ctxAiOrigin.runConfig.aiSafeMode, true,
    "strategyOrigin=ai must enable AI safe mode");
  assert.equal(ctxAiOrigin.runConfig.certificationProfile, "TV_PARITY_SAFE_V1",
    "strategyOrigin=ai must select TV_PARITY_SAFE_V1 even when profile=none is requested");
  assert.equal(ctxAiOrigin.dataRequest.certificationProfile, "TV_PARITY_SAFE_V1",
    "AI-origin data requests must use certified confirmed-only loading");

  // aiSafeMode=true + certificationProfile="none" must still resolve to TV_PARITY_SAFE_V1 (non-bypassable)
  const ctxBypass = buildRunContext(
    { source: "sample", symbol: "BINANCE:BTCUSDT", aiSafeMode: true, certificationProfile: "none", pineSource: safePine, tickSize: 0.01, quantityStep: 0.001 },
    { pineSource: safePine, params: {} }
  );
  assert.equal(ctxBypass.runConfig.certificationProfile, "TV_PARITY_SAFE_V1",
    "certificationProfile=none must not override aiSafeMode=true");
  assert.equal(ctxBypass.dataRequest.certificationProfile, "TV_PARITY_SAFE_V1",
    "dataRequest must not be overridden by client certificationProfile=none");

  // Legacy (no aiSafeMode) must remain profile=none
  const ctxLegacy = buildRunContext(
    { source: "sample", pineSource: safePine },
    { pineSource: safePine, params: {} }
  );
  assert.equal(ctxLegacy.runConfig.certificationProfile, "none",
    "legacy call without aiSafeMode must remain profile=none");
  assert.equal(ctxLegacy.dataRequest.certificationProfile, "none",
    "legacy dataRequest must remain profile=none");
}

async function testBuildLoadBarsOptionsCertificationProfile() {
  const safePine = getDefaultSafePine();

  // 1. aiSafeMode-resolved TV_PARITY_SAFE_V1 is included as certificationProfile in the exact options passed to loadBars.
  const ctxSafe = buildRunContext(
    { source: "tradingview", symbol: "BINANCE:BTCUSDT", aiSafeMode: true, pineSource: safePine, tickSize: 0.01, quantityStep: 0.001 },
    { pineSource: safePine, params: {} }
  );
  
  // Prove both paths pass context.runConfig.certificationProfile into the shared function
  const optionsSafe = buildLoadBarsOptions(
    { source: "tradingview", symbol: "BINANCE:BTCUSDT" }, 
    ctxSafe.runConfig.certificationProfile
  );
  assert.equal(optionsSafe.certificationProfile, "TV_PARITY_SAFE_V1", 
    "buildLoadBarsOptions must output TV_PARITY_SAFE_V1 when passed from context");

  // 3. certificationProfile="none" cannot override aiSafeMode=true.
  const ctxBypass = buildRunContext(
    { source: "tradingview", symbol: "BINANCE:BTCUSDT", aiSafeMode: true, certificationProfile: "none", pineSource: safePine, tickSize: 0.01, quantityStep: 0.001 },
    { pineSource: safePine, params: {} }
  );
  const optionsBypass = buildLoadBarsOptions(
    { source: "tradingview", symbol: "BINANCE:BTCUSDT" }, 
    ctxBypass.runConfig.certificationProfile
  );
  assert.equal(optionsBypass.certificationProfile, "TV_PARITY_SAFE_V1", 
    "buildLoadBarsOptions must output TV_PARITY_SAFE_V1 despite client override attempt");

  // 4. Legacy calls pass profile="none".
  const ctxLegacy = buildRunContext(
    { source: "tradingview", symbol: "BINANCE:BTCUSDT", pineSource: safePine },
    { pineSource: safePine, params: {} }
  );
  const optionsLegacy = buildLoadBarsOptions(
    { source: "tradingview", symbol: "BINANCE:BTCUSDT" }, 
    ctxLegacy.runConfig.certificationProfile
  );
  assert.equal(optionsLegacy.certificationProfile, "none", 
    "buildLoadBarsOptions must output none for legacy paths");
}

async function testCertifiedBacktestFingerprintIsConfirmedOnly() {
  // /api/backtest with aiSafeMode=true, source=sample, csvText: no network dependency
  // This tests resulting fingerprint freshness rather than loader invocation directly, because csvText bypasses loadBars.
  const result = await postJson("/api/backtest", {
    source: "sample", symbol: "BINANCE:BTCUSDT", pineSource: getDefaultSafePine(),
    aiSafeMode: true, tickSize: 0.01, quantityStep: 0.001, csvText: smallCsv()
  });
  assert.equal(result.runFingerprint.certificationProfile, "TV_PARITY_SAFE_V1",
    "/api/backtest certified profile must reach fingerprint");
  assert.equal(result.runFingerprint.dataFreshnessMode, "confirmed_only",
    "/api/backtest certified run must produce confirmed_only freshness");
}

async function testLegacyBacktestFingerprintIsNotCertified() {
  // /api/backtest without aiSafeMode: legacy path
  // This tests resulting fingerprint freshness rather than loader invocation directly, because csvText bypasses loadBars.
  const result = await postJson("/api/backtest", {
    source: "sample", pineSource: getDefaultSafePine(),
    tickSize: 0.01, quantityStep: 0.001, csvText: smallCsv()
  });
  assert.equal(result.runFingerprint.certificationStatus, "UNVERIFIED",
    "legacy /api/backtest must remain UNVERIFIED");
  // certificationProfile should be "none"
  assert.equal(result.runFingerprint.certificationProfile, "none",
    "legacy /api/backtest must remain profile=none");
}

async function testChartDataInvalidSourceWithCsvRejection() {
  const response = await fetch(`${baseUrl}/api/chart-data`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      source: "tradingvew", // typo on purpose
      csvText: smallCsv() // valid csv should not bypass source validation
    }),
  });
  assert.equal(response.status, 400, "/api/chart-data must return 400 for invalid source");
  const json = await response.json();
  assert.match(json.error, /Data source invalid/i, 
    "/api/chart-data must reject invalid source even when csvText is supplied");
}

async function testCertifiedOptimizeFingerprintIsConfirmedOnly() {
  // /api/optimize with aiSafeMode=true, source=sample, csvText: no network dependency
  // This tests resulting fingerprint freshness rather than loader invocation directly, because csvText bypasses loadBars.
  const result = await postJson("/api/optimize", {
    source: "sample", symbol: "BINANCE:BTCUSDT", pineSource: getDefaultSafePine(),
    aiSafeMode: true, tickSize: 0.01, quantityStep: 0.001, csvText: smallCsv(),
    optimizeParam: "Length", optimizeMin: 10, optimizeMax: 12, optimizeStep: 1
  });
  // result is an object with runs array
  assert.ok(result.runs, "/api/optimize must return a runs array");
  assert.ok(Array.isArray(result.runs), "/api/optimize runs must be an array");
  assert.ok(result.runs.length > 0, "/api/optimize must return at least one run");
  const first = result.runs[0];
  assert.equal(first.runFingerprint?.certificationProfile, "TV_PARITY_SAFE_V1",
    "/api/optimize certified profile must propagate to individual run fingerprints");
  assert.equal(first.runFingerprint?.dataFreshnessMode, "confirmed_only",
    "/api/optimize certified run must produce confirmed_only freshness in fingerprint");
}
