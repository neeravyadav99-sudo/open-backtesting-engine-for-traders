import type { ClosedTrade, EquityPoint, PerformanceMetrics } from "../types.js";
import { standardDeviation } from "../utils/series.js";

export function computeMetrics(
  startingEquity: number,
  trades: readonly ClosedTrade[],
  equityCurve: readonly EquityPoint[],
): PerformanceMetrics {
  const endEquity = equityCurve.at(-1)?.equity ?? startingEquity;
  const netProfit = endEquity - startingEquity;
  const winners = trades.filter((trade) => trade.netPnl > 0);
  const losers = trades.filter((trade) => trade.netPnl < 0);
  const grossProfit = winners.reduce((sum, trade) => sum + trade.netPnl, 0);
  const grossLoss = Math.abs(losers.reduce((sum, trade) => sum + trade.netPnl, 0));
  const returns = equityCurve.slice(1).map((point, index) => {
    const previous = equityCurve[index]?.equity ?? startingEquity;
    return previous === 0 ? 0 : (point.equity - previous) / previous;
  });

  return {
    startEquity: round2(startingEquity),
    endEquity: round2(endEquity),
    netProfit: round2(netProfit),
    totalReturnPct: round2((netProfit / startingEquity) * 100),
    maxDrawdownPct: round2(maxDrawdownPct(equityCurve)),
    tradeCount: trades.length,
    winRatePct: trades.length === 0 ? 0 : round2((winners.length / trades.length) * 100),
    avgTradePct: trades.length === 0 ? 0 : round2(average(trades.map((trade) => trade.pnlPct))),
    profitFactor: grossLoss === 0 ? (grossProfit > 0 ? 999 : 0) : round2(grossProfit / grossLoss),
    sharpeRatio: round2(sharpeRatio(returns)),
    winningTrades: winners.length,
    losingTrades: losers.length,
  };
}

function maxDrawdownPct(equityCurve: readonly EquityPoint[]): number {
  let peak = equityCurve[0]?.equity ?? 0;
  let maxDrawdown = 0;
  for (const point of equityCurve) {
    peak = Math.max(peak, point.equity);
    if (peak > 0) {
      maxDrawdown = Math.max(maxDrawdown, ((peak - point.equity) / peak) * 100);
    }
  }
  return maxDrawdown;
}

function sharpeRatio(returns: readonly number[]): number {
  const finiteReturns = returns.filter(Number.isFinite);
  if (finiteReturns.length < 2) {
    return 0;
  }
  const mean = average(finiteReturns);
  const sd = standardDeviation(finiteReturns);
  return sd === 0 ? 0 : (mean / sd) * Math.sqrt(365);
}

function average(values: readonly number[]): number {
  return values.length === 0 ? 0 : values.reduce((sum, value) => sum + value, 0) / values.length;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}
