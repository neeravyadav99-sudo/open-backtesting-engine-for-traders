import assert from "node:assert/strict";
import { runBacktest } from "./backtest.mjs";
import { createGenericPineStrategy } from "./genericPineStrategy.mjs";
import { buildRunContext, buildRunFingerprint, estimatePineHistoryBars } from "./runContext.mjs";

const declaration = `//@version=6
strategy("Accuracy probe", initial_capital=10000, commission_type=strategy.commission.percent, commission_value=0, margin_long=0, margin_short=0)
`;
const bars = [100, 110, 120, 130, 140].map((price, index) => ({
  timestamp: new Date(Date.UTC(2025, 0, index + 1)).toISOString(),
  open: price, high: price + 2, low: price - 2, close: price, volume: 10,
}));

function observe(expression, preamble = "") {
  const source = `${declaration}${preamble}\nx = ${expression}\nstrategy.entry("probe", strategy.long, qty=na(x) ? -1 : x)`;
  const strategy = createGenericPineStrategy(source);
  const values = [];
  runBacktest({ bars, strategy: { ...strategy, onBar(ctx) {
    strategy.onBar({ ...ctx, orders: { ...ctx.orders, entry(_id, _side, options) {
      values.push(options.qty);
    } } });
  } } });
  return values;
}

function near(actual, expected, message) {
  assert.ok(Math.abs(actual - expected) < 1e-7, `${message}: expected ${expected}, got ${actual}`);
}

// Function-result history must agree with the same helper assigned to a series.
for (const [call, previous] of [
  ["ta.variance(close, 2)", 25],
  ["ta.dev(close, 2)", 5],
  ["ta.linreg(close, 2, 0)", 120],
  ["ta.barssince(event)", 1],
  ["ta.valuewhen(event, close, 0)", 110],
]) {
  const preamble = "event = bar_index == 1";
  const direct = observe(`${call}[1]`, preamble);
  const named = observe("v[1]", `${preamble}\nv = ${call}`);
  assert.deepEqual(direct, named, `${call}: direct and named history differ`);
  near(direct[3], previous, `${call}[1]`);
  assert.equal(direct[0], -1, "Pre-history must remain na");
}

near(observe("ta.stdev(close, 2, false)")[3], Math.sqrt(50), "Sample standard deviation");
near(observe("ta.variance(close, 2, false)")[3], 50, "Sample variance");
near(observe("ta.stdev(close, 2, true)")[3], 5, "Population standard deviation");
near(observe("ta.variance(close, 2)")[3], 25, "Default population variance");
near(observe("ta.variance(close, 2, false)[1]")[3], 50, "Unbiased variance history");
near(observe("ta.stdev(biased=false, length=2, source=close)")[3], Math.sqrt(50), "Named argument order");
near(observe("ta.variance(close, length=2, biased=false)[1]")[3], 50, "Named sample variance history");
near(observe("ta.variance(close, 2, bias)", "bias = bar_index % 2 == 0")[3], 50, "Series bias argument");
near(observe("ta.variance(close, 2, bias)[1]", "bias = bar_index % 2 == 0")[3], 25, "Historical bias argument");
assert.equal(observe("ta.variance(close, 1, false)")[3], -1, "One-point sample variance is na");
// Pine skips na samples rather than converting them to zero.
near(observe("ta.variance(sparse, 2)", "sparse = bar_index == 2 ? na : close")[2], 25, "Ignore na samples");
assert.equal(estimatePineHistoryBars(`${declaration}v=ta.variance(source=close, length=200, biased=false)`), 200);
assert.equal(estimatePineHistoryBars(`${declaration}v=ta.linreg(close, 120, 0)`), 120);

for (const [qty, step, expected] of [
  [0.3, 0.1, 0.3], [0.6, 0.2, 0.6], [0.00003, 0.00001, 0.00003],
  [0.299999, 0.1, 0.2], [0.31, 0.1, 0.3], [0.09, 0.1, 0],
]) {
  const result = runBacktest({ bars, config: { quantityStep: step }, strategy: {
    name: "Lot step", onBar(ctx) { if (ctx.index === 0) ctx.orders.entry("L", "long", { qty }); },
  } });
  near(result.openPosition?.quantity ?? 0, expected, `qty=${qty}, step=${step}`);
}

for (const side of ["long", "short"]) {
  const result = runBacktest({ bars, config: { pointValue: 50, startingEquity: 10000, commissionRate: 0.001 }, strategy: {
    name: "Contract multiplier", onBar(ctx) {
      if (ctx.index === 0) ctx.orders.entry("P", side, { qty: 1 });
      if (ctx.index === 2) ctx.orders.close("P");
    },
  } });
  const trade = result.trades[0];
  near(trade.grossPnl, side === "long" ? 1000 : -1000, `${side} contract PnL`);
  near(trade.commission, 12, `${side} contract costs`);
  near(result.equityCurve[2].equity, side === "long" ? 10494.5 : 9494.5, `${side} open equity`);
  near(result.metrics.endEquity, side === "long" ? 10988 : 8988, `${side} closed equity`);
  if (side === "long") near(result.metrics.maxDrawdownAmount, 105.5, "Contract drawdown");
}

for (const defaultQtyType of ["cash", "percent_of_equity"]) {
  const result = runBacktest({ bars, config: {
    pointValue: 50, defaultQtyType, defaultQtyValue: defaultQtyType === "cash" ? 10000 : 100,
  }, strategy: { name: "Contract sizing", onBar(ctx) {
    if (ctx.index === 0) ctx.orders.entry("L", "long");
  } } });
  near(result.openPosition.quantity, 10000 / (110 * 50), `${defaultQtyType} contract quantity`);
}

const safeSource = `${declaration}if bar_index == 3 and ta.stdev(close, 2, false) > 6
    strategy.entry("L", strategy.long, qty=1)`;
const context = buildRunContext({ pineSource: safeSource, strategyName: "pine:auto", aiSafeMode: true,
  source: "csv", symbol: "CME_MINI:ES1!", tickSize: 0.25, quantityStep: 1, pointValue: 50 });
assert.equal(context.runConfig.certificationStatus, "TV_PARITY_SAFE");
assert.equal(context.backtestConfig.pointValue, 50, "Request must preserve contract metadata");
assert.equal(context.runConfig.pointValue, 50, "Rerun config must preserve multiplier");
assert.equal(buildRunFingerprint(context.runConfig, {}).pointValue, 50, "Fingerprint must preserve multiplier");
const safeResult = runBacktest({ bars, strategy: createGenericPineStrategy(safeSource), config: context.backtestConfig });
assert.equal(safeResult.openPosition.quantity, 1, "Certified indicator must generate its expected trade");
for (const pointValue of [0, -1, "invalid", Infinity]) {
  assert.throws(() => runBacktest({ bars, strategy: { name: "Invalid", onBar() {} }, config: { pointValue } }), /pointValue/);
}

console.log("accuracy.regression: ok");
