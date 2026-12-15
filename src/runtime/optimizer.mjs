import { runBacktest } from "./backtest.mjs";
import { computeCandleFingerprint, finalizeBacktestResult } from "./runContext.mjs";
import { createStrategy } from "./strategies.mjs";

export function runOptimization({
  bars,
  strategyName,
  paramsGrid,
  baseParams = {},
  config = {},
  runConfig = {},
  pineSource = "",
  validation = {},
}) {
  const runs = [];
  const orderedBars = [...bars].sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
  const walkForward = validation.enabled === true;
  const trainRatio = clamp(Number(validation.trainRatio ?? 0.7), 0.2, 0.9);
  const minTrades = Math.max(0, Number(validation.minTrades ?? 3));
  const splitIndex = Math.max(1, Math.min(orderedBars.length - 1, Math.floor(orderedBars.length * trainRatio)));
  const trainBars = walkForward ? orderedBars.slice(0, splitIndex) : [];
  const testBars = walkForward ? orderedBars.slice(splitIndex) : [];
  const candleFingerprint = computeCandleFingerprint(orderedBars, runConfig);

  for (const params of combinations(paramsGrid)) {
    const mergedParams = { ...baseParams, ...params };
    const candidateRunConfig = { ...runConfig, strategyName, strategyParams: mergedParams };
    const result = compactBacktest(finalizeBacktestResult({
      result: runBacktest({ bars: orderedBars, strategy: createStrategy(strategyName, mergedParams, pineSource), config }),
      bars: orderedBars,
      runConfig: candidateRunConfig,
      pineSource,
      strategyParams: mergedParams,
    }));
    let trainResult = null;
    let testResult = null;
    let robustScore = null;
    if (walkForward && trainBars.length > 0 && testBars.length > 0) {
      trainResult = compactBacktest(finalizeBacktestResult({
        result: runBacktest({ bars: trainBars, strategy: createStrategy(strategyName, mergedParams, pineSource), config }),
        bars: trainBars,
        runConfig: { ...candidateRunConfig, validationSegment: "train" },
        pineSource,
        strategyParams: mergedParams,
      }));
      testResult = compactBacktest(finalizeBacktestResult({
        result: runBacktest({ bars: testBars, strategy: createStrategy(strategyName, mergedParams, pineSource), config }),
        bars: testBars,
        runConfig: { ...candidateRunConfig, validationSegment: "test" },
        pineSource,
        strategyParams: mergedParams,
      }));
      robustScore = scoreRobustRun(trainResult.metrics, testResult.metrics, minTrades);
    }
    runs.push({
      params: mergedParams,
      result,
      trainResult,
      testResult,
      robustScore,
      safety: candidateSafety(result, { walkForward }),
      candleFingerprint,
    });
  }

  return {
    totalRuns: runs.length,
    validation: walkForward
      ? {
          enabled: true,
          trainRatio,
          minTrades,
          trainBars: trainBars.length,
          testBars: testBars.length,
        }
      : { enabled: false },
    bestByNetProfit: best(runs, (run) => run.result.metrics.netProfit),
    bestBySharpe: best(runs, (run) => run.result.metrics.sharpeRatio),
    bestByRobustScore: walkForward ? best(runs, (run) => run.robustScore ?? Number.NEGATIVE_INFINITY) : null,
    runs,
  };
}

function compactBacktest(result) {
  return {
    strategyName: result.strategyName,
    symbol: result.symbol,
    config: result.config,
    metrics: result.metrics,
    runFingerprint: result.runFingerprint,
    candleFingerprint: result.candleFingerprint,
    researchSafetyLabels: result.researchSafetyLabels,
    tradingViewParityWarnings: result.tradingViewParity?.warnings ?? [],
  };
}

function candidateSafety(result, { walkForward }) {
  const warnings = result.tradingViewParityWarnings ?? [];
  const highSeverity = warnings.filter((warning) => /unsupported|margin|bar magnifier|unknown|not fully|requires lower timeframe/iu.test(warning));
  return {
    researchOnly: true,
    candleChecksum: result.candleFingerprint?.candleChecksum ?? null,
    executionRoute: result.runFingerprint?.executionRoute ?? null,
    warnings,
    highSeverityWarnings: highSeverity,
    rejectedForHighSeverityWarnings: highSeverity.length > 0,
    manualAdapterUntested: result.researchSafetyLabels?.includes("manual-adapter-untested") === true,
    requiresOutOfSample: walkForward !== true,
  };
}

export function combinations(grid) {
  const entries = Object.entries(grid ?? {});
  if (entries.length === 0) return [{}];
  return entries.reduce(
    (acc, [key, values]) => acc.flatMap((base) => values.map((value) => ({ ...base, [key]: value }))),
    [{}],
  );
}

function best(runs, score) {
  return runs.reduce((winner, run) => (winner === null || score(run) > score(winner) ? run : winner), null);
}

function scoreRobustRun(train, test, minTrades) {
  if (!train || !test) return Number.NEGATIVE_INFINITY;
  const tradePenalty = test.tradeCount < minTrades ? (minTrades - test.tradeCount) * 15 : 0;
  const lossPenalty = test.netProfit <= 0 ? 25 : 0;
  const instabilityPenalty = Math.abs(train.totalReturnPct - test.totalReturnPct) * 0.25;
  const drawdownPenalty = test.maxDrawdownPct * 0.8;
  const profitFactorBonus = Math.min(test.profitFactor, 5) * 2;
  const winRateBonus = test.winRatePct * 0.04;
  return round2(
    test.totalReturnPct -
      drawdownPenalty -
      instabilityPenalty -
      tradePenalty -
      lossPenalty +
      profitFactorBonus +
      winRateBonus,
  );
}

function clamp(value, min, max) {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, value));
}

function round2(value) {
  return Math.round(value * 100) / 100;
}
