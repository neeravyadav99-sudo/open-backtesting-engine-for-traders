import { BacktestEngine } from "./engine/backtestEngine.js";
import { toEquityCurveCsv, toSummaryJson, toTradesCsv } from "./engine/reports.js";
import { sampleBars } from "./data/sampleBars.js";
import { parseTradingViewCsv } from "./data/tradingViewCsv.js";
import { runGridSearch } from "./optimizer/gridSearch.js";
import { preparePineBacktest } from "./pine/pineWorkflow.js";
import { analyzePineSource } from "./pine/sourceAnalyzer.js";
import { MovingAverageCrossStrategy } from "./strategies/movingAverageCrossStrategy.js";

const engine = new BacktestEngine(sampleBars, new MovingAverageCrossStrategy(), {
  symbol: "SAMPLE",
  startingEquity: 10_000,
  commissionRate: 0.0005,
  slippagePerUnit: 0.05,
  processOrdersOnClose: true,
  allowSameBarExit: true,
});

const result = engine.run();

console.log("SUMMARY");
console.log(toSummaryJson(result));
console.log("");
console.log("TRADES");
console.log(toTradesCsv(result.trades));
console.log("");
console.log("EQUITY");
console.log(toEquityCurveCsv(result.equityCurve));

console.log("");
console.log("PINE ANALYSIS");
const pineSource = `//@version=6
strategy("Demo", shorttitle="Demo")
length = input.int(14, "Length")
longCondition = ta.rsi(close, length) > 50
if longCondition
    strategy.entry("L", strategy.long)
`;
console.log(JSON.stringify(analyzePineSource(pineSource), null, 2));

console.log("");
console.log("PINE PREP");
console.log(
  JSON.stringify(
    preparePineBacktest({
      source: pineSource,
      bars: sampleBars,
    }),
    null,
    2,
  ),
);

console.log("");
console.log("CSV PARSE");
const csvSample = `time,open,high,low,close,volume
2024-01-01 00:00:00,100,102,99,101,1000
2024-01-02 00:00:00,101,103,100,102,1200`;
console.log(JSON.stringify(parseTradingViewCsv(csvSample), null, 2));

console.log("");
console.log("OPTIMIZATION");
const optimization = runGridSearch({
  bars: sampleBars,
  config: {
    symbol: "SAMPLE",
    startingEquity: 10_000,
    commissionRate: 0.0005,
    slippagePerUnit: 0.05,
    processOrdersOnClose: true,
    allowSameBarExit: true,
  },
  parameterSpace: {fastLength: [2,3], slowLength: [5,8]},
  strategyFactory: params => new MovingAverageCrossStrategy({fastLength:Number(params.fastLength), slowLength:Number(params.slowLength), quantity:1}),
});
console.log(
  JSON.stringify(
    {
      totalRuns: optimization.totalRuns,
      bestByNetProfit: optimization.bestByNetProfit?.result.metrics.netProfit ?? null,
      bestBySharpe: optimization.bestBySharpe?.result.metrics.sharpeRatio ?? null,
    },
    null,
    2,
  ),
);
