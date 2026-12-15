import type {
  BacktestConfig,
  BacktestResult,
  Bar,
  ClosedTrade,
  EquityPoint,
  ExitReason,
  Order,
  Position,
  PositionSnapshot,
  StrategyContext,
  StrategyDefinition,
  StrategyOrderApi,
  StrategySeries,
} from "../types.js";
import { computeMetrics } from "./metrics.js";

const DEFAULT_CONFIG: BacktestConfig = {
  symbol: "UNKNOWN",
  startingEquity: 10_000,
  commissionRate: 0.001,
  slippagePerUnit: 0,
  processOrdersOnClose: true,
  allowSameBarExit: true,
};

export class BacktestEngine {
  private readonly config: BacktestConfig;
  private readonly bars: readonly Bar[];
  private readonly strategy: StrategyDefinition;
  private readonly series: StrategySeries;

  private cash: number;
  private position: Position | null = null;
  private pendingOrders: Order[] = [];
  private trades: ClosedTrade[] = [];
  private equityCurve: EquityPoint[] = [];
  private orderSequence = 0;

  public constructor(
    bars: readonly Bar[],
    strategy: StrategyDefinition,
    config?: Partial<BacktestConfig>,
  ) {
    this.config = { ...DEFAULT_CONFIG, ...config };
    this.bars = bars;
    this.strategy = strategy;
    this.cash = this.config.startingEquity;
    this.series = {
      open: bars.map((bar) => bar.open),
      high: bars.map((bar) => bar.high),
      low: bars.map((bar) => bar.low),
      close: bars.map((bar) => bar.close),
      volume: bars.map((bar) => bar.volume),
      time: bars.map((bar) => bar.timestamp),
    };
  }

  public run(): BacktestResult {
    for (let index = 0; index < this.bars.length; index += 1) {
      const bar = this.bars[index];
      if (bar === undefined) {
        continue;
      }

      if (!this.config.processOrdersOnClose) {
        this.processPendingOrders(bar, index, "open");
      }

      const orderApi = this.createOrderApi(index);
      const context: StrategyContext = {
        index,
        bar,
        series: {
          open: this.series.open.slice(0, index + 1),
          high: this.series.high.slice(0, index + 1),
          low: this.series.low.slice(0, index + 1),
          close: this.series.close.slice(0, index + 1),
          volume: this.series.volume.slice(0, index + 1),
          time: this.series.time.slice(0, index + 1),
        },
        orders: orderApi,
        position: this.getPositionSnapshot(),
        equity: this.markToMarket(bar.close),
        cash: this.cash,
      };

      this.strategy.onBar(context);
      this.processPendingOrders(bar, index, "intrabar");

      if (this.config.processOrdersOnClose) {
        this.processPendingOrders(bar, index, "close");
      }

      this.equityCurve.push({
        timestamp: bar.timestamp,
        equity: round2(this.markToMarket(bar.close)),
      });
    }

    const lastBar = this.bars.at(-1);
    if (lastBar !== undefined && this.position !== null) {
      this.forceCloseAtEnd(lastBar, this.bars.length - 1);
    }

    return {
      strategyName: this.strategy.name,
      symbol: this.config.symbol,
      config: this.config,
      metrics: computeMetrics(this.config.startingEquity, this.trades, this.equityCurve),
      trades: this.trades,
      equityCurve: this.equityCurve,
    };
  }

  private createOrderApi(currentBarIndex: number): StrategyOrderApi {
    return {
      entry: (id, side, quantity) => {
        if (quantity <= 0) {
          return;
        }

        this.pendingOrders.push({
          id,
          intent: "entry",
          side,
          type: "market",
          quantity,
          submittedBarIndex: currentBarIndex,
          activeFromBarIndex: this.config.processOrdersOnClose ? currentBarIndex : currentBarIndex + 1,
        });
      },
      exit: (id, fromEntryId, params) => {
        if (this.position === null || this.position.entryOrderId !== fromEntryId) {
          return;
        }

        this.pendingOrders = this.pendingOrders.filter((order) => !(order.intent === "exit" && order.id === id));
        const exitOrder: Order = {
          id,
          fromEntryId,
          intent: "exit",
          side: this.position.side,
          type: params.stopPrice !== undefined ? "stop" : "limit",
          submittedBarIndex: currentBarIndex,
          activeFromBarIndex: this.config.allowSameBarExit ? currentBarIndex : currentBarIndex + 1,
        };
        if (params.stopPrice !== undefined) {
          exitOrder.stopPrice = params.stopPrice;
        }
        if (params.limitPrice !== undefined) {
          exitOrder.limitPrice = params.limitPrice;
        }
        if (params.commentLoss !== undefined) {
          exitOrder.commentLoss = params.commentLoss;
        }
        if (params.commentProfit !== undefined) {
          exitOrder.commentProfit = params.commentProfit;
        }
        this.pendingOrders.push(exitOrder);
      },
      close: (fromEntryId, params) => {
        if (this.position === null || this.position.entryOrderId !== fromEntryId) {
          return;
        }

        const closeOrder: Order = {
          id: `${fromEntryId}-close-${this.orderSequence++}`,
          fromEntryId,
          intent: "close",
          side: this.position.side,
          type: "market",
          submittedBarIndex: currentBarIndex,
          activeFromBarIndex:
            params?.immediately === true || this.config.processOrdersOnClose
              ? currentBarIndex
              : currentBarIndex + 1,
        };
        if (params?.qtyPercent !== undefined) {
          closeOrder.qtyPercent = params.qtyPercent;
        }
        if (params?.immediately !== undefined) {
          closeOrder.immediately = params.immediately;
        }
        if (params?.comment !== undefined) {
          closeOrder.comment = params.comment;
        }
        this.pendingOrders.push(closeOrder);
      },
    };
  }

  private processPendingOrders(bar: Bar, currentBarIndex: number, phase: "open" | "intrabar" | "close"): void {
    const remainingOrders: Order[] = [];

    for (const order of this.pendingOrders) {
      if (order.activeFromBarIndex > currentBarIndex) {
        remainingOrders.push(order);
        continue;
      }

      if (order.intent === "entry") {
        const shouldFill =
          (phase === "close" && this.config.processOrdersOnClose) ||
          (phase === "open" && !this.config.processOrdersOnClose);

        if (!shouldFill || this.position !== null) {
          remainingOrders.push(order);
          continue;
        }

        const fillPrice = phase === "close" ? bar.close : bar.open;
        this.openPosition(order, fillPrice, bar, currentBarIndex);
        continue;
      }

      if (this.position === null) {
        continue;
      }

      if (order.intent === "close") {
        const shouldFill = order.immediately === true ? phase !== "open" : phase === "close";
        if (!shouldFill) {
          remainingOrders.push(order);
          continue;
        }

        const qty = resolveCloseQuantity(this.position.quantity, order.qtyPercent);
        this.closePositionSlice(
          qty,
          bar.close,
          bar,
          currentBarIndex,
          normalizeExitReason(order.comment, "manual_close"),
        );
        continue;
      }

      if (order.intent === "exit") {
        const exitFill = resolveExitFill(order, this.position.side, bar);
        if (exitFill === null) {
          remainingOrders.push(order);
          continue;
        }

        this.closePositionSlice(
          this.position.quantity,
          exitFill.price,
          bar,
          currentBarIndex,
          exitFill.reason,
        );
      }
    }

    this.pendingOrders = remainingOrders;
  }

  private openPosition(order: Order, rawFillPrice: number, bar: Bar, currentBarIndex: number): void {
    const quantity = order.quantity ?? 0;
    if (quantity <= 0) {
      return;
    }

    const fillPrice = applySlippage(rawFillPrice, order.side, "entry", this.config.slippagePerUnit);
    const notional = fillPrice * quantity;
    const commission = notional * this.config.commissionRate;

    this.cash -= commission;
    this.position = {
      side: order.side,
      quantity,
      averagePrice: fillPrice,
      entryBarIndex: currentBarIndex,
      entryTimestamp: bar.timestamp,
      entryOrderId: order.id,
    };
  }

  private closePositionSlice(
    requestedQuantity: number,
    rawExitPrice: number,
    bar: Bar,
    currentBarIndex: number,
    exitReason: ExitReason,
  ): void {
    if (this.position === null) {
      return;
    }

    const quantity = Math.min(requestedQuantity, this.position.quantity);
    if (quantity <= 0) {
      return;
    }

    const fillPrice = applySlippage(rawExitPrice, this.position.side, "exit", this.config.slippagePerUnit);
    const grossPnl =
      this.position.side === "long"
        ? (fillPrice - this.position.averagePrice) * quantity
        : (this.position.averagePrice - fillPrice) * quantity;

    const notional = fillPrice * quantity;
    const commission = notional * this.config.commissionRate;
    const netPnl = grossPnl - commission;
    const pnlPct =
      this.position.averagePrice === 0 ? 0 : (grossPnl / (this.position.averagePrice * quantity)) * 100;

    this.cash += grossPnl;
    this.cash -= commission;

    this.trades.push({
      symbol: this.config.symbol,
      side: this.position.side,
      entryTime: this.position.entryTimestamp,
      exitTime: bar.timestamp,
      entryPrice: round4(this.position.averagePrice),
      exitPrice: round4(fillPrice),
      quantity: round8(quantity),
      grossPnl: round2(grossPnl),
      netPnl: round2(netPnl),
      pnlPct: round2(pnlPct),
      barsHeld: Math.max(currentBarIndex - this.position.entryBarIndex, 0),
      exitReason,
    });

    this.position.quantity -= quantity;
    if (this.position.quantity <= 0) {
      this.position = null;
      this.pendingOrders = this.pendingOrders.filter((order) => order.intent !== "exit");
    }
  }

  private forceCloseAtEnd(lastBar: Bar, currentBarIndex: number): void {
    if (this.position === null) {
      return;
    }

    this.closePositionSlice(this.position.quantity, lastBar.close, lastBar, currentBarIndex, "end_of_test");
    this.equityCurve.push({
      timestamp: lastBar.timestamp,
      equity: round2(this.markToMarket(lastBar.close)),
    });
  }

  private getPositionSnapshot(): PositionSnapshot {
    if (this.position === null) {
      return {
        size: 0,
        averagePrice: null,
        side: null,
        entryOrderId: null,
      };
    }

    return {
      size: this.position.side === "long" ? this.position.quantity : -this.position.quantity,
      averagePrice: this.position.averagePrice,
      side: this.position.side,
      entryOrderId: this.position.entryOrderId,
    };
  }

  private markToMarket(lastPrice: number): number {
    if (this.position === null) {
      return this.cash;
    }

    const unrealizedPnl =
      this.position.side === "long"
        ? (lastPrice - this.position.averagePrice) * this.position.quantity
        : (this.position.averagePrice - lastPrice) * this.position.quantity;

    return this.cash + unrealizedPnl;
  }
}

function resolveExitFill(
  order: Order,
  side: Position["side"],
  bar: Bar,
): { price: number; reason: ExitReason } | null {
  const stopPrice = order.stopPrice;
  const limitPrice = order.limitPrice;

  if (side === "long") {
    if (stopPrice !== undefined && bar.low <= stopPrice) {
      return {
        price: stopPrice,
        reason: normalizeExitReason(order.commentLoss, "stop_loss"),
      };
    }
    if (limitPrice !== undefined && bar.high >= limitPrice) {
      return {
        price: limitPrice,
        reason: normalizeExitReason(order.commentProfit, "take_profit"),
      };
    }
    return null;
  }

  if (stopPrice !== undefined && bar.high >= stopPrice) {
    return {
      price: stopPrice,
      reason: normalizeExitReason(order.commentLoss, "stop_loss"),
    };
  }
  if (limitPrice !== undefined && bar.low <= limitPrice) {
    return {
      price: limitPrice,
      reason: normalizeExitReason(order.commentProfit, "take_profit"),
    };
  }
  return null;
}

function resolveCloseQuantity(positionQuantity: number, qtyPercent?: number): number {
  if (qtyPercent === undefined) {
    return positionQuantity;
  }

  return positionQuantity * Math.max(0, Math.min(qtyPercent, 100)) * 0.01;
}

function applySlippage(
  rawPrice: number,
  side: Position["side"],
  fillIntent: "entry" | "exit",
  slippagePerUnit: number,
): number {
  if (slippagePerUnit === 0) {
    return rawPrice;
  }

  if (fillIntent === "entry") {
    return side === "long" ? rawPrice + slippagePerUnit : rawPrice - slippagePerUnit;
  }

  return side === "long" ? rawPrice - slippagePerUnit : rawPrice + slippagePerUnit;
}

function normalizeExitReason(comment: string | undefined, fallback: ExitReason): ExitReason {
  if (comment === undefined) {
    return fallback;
  }

  const normalized = comment.trim().toLowerCase();
  if (normalized.includes("signal")) {
    return "signal_change";
  }
  if (normalized.includes("break")) {
    return "break_even";
  }
  if (normalized.includes("partial")) {
    return "partial_take_profit";
  }
  if (normalized.includes("profit") || normalized.includes("target")) {
    return "take_profit";
  }
  if (normalized.includes("stop")) {
    return "stop_loss";
  }
  if (normalized.includes("manual") || normalized.includes("close")) {
    return "manual_close";
  }

  return fallback;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function round4(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

function round8(value: number): number {
  return Math.round(value * 100_000_000) / 100_000_000;
}
