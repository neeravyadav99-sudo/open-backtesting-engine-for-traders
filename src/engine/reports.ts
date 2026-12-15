import type { BacktestResult, ClosedTrade, EquityPoint } from "../types.js";

export function toSummaryJson(result: BacktestResult): string {
  return JSON.stringify(
    {
      strategy_name: result.strategyName,
      symbol: result.symbol,
      config: result.config,
      metrics: result.metrics,
    },
    null,
    2,
  );
}

export function toTradesCsv(trades: readonly ClosedTrade[]): string {
  const header =
    "symbol,side,entry_time,exit_time,entry_price,exit_price,quantity,gross_pnl,net_pnl,pnl_pct,bars_held,exit_reason";
  const lines = trades.map((trade) =>
    [
      trade.symbol,
      trade.side,
      trade.entryTime,
      trade.exitTime,
      trade.entryPrice,
      trade.exitPrice,
      trade.quantity,
      trade.grossPnl,
      trade.netPnl,
      trade.pnlPct,
      trade.barsHeld,
      trade.exitReason,
    ].join(","),
  );

  return [header, ...lines].join("\n");
}

export function toEquityCurveCsv(equityCurve: readonly EquityPoint[]): string {
  const header = "timestamp,equity";
  const lines = equityCurve.map((point) => `${point.timestamp},${point.equity}`);
  return [header, ...lines].join("\n");
}
