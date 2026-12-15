import type { StrategyContext, StrategyDefinition } from "../types.js";
import { crossedAbove, crossedBelow } from "../utils/series.js";

interface MovingAverageCrossParams {
  fastLength: number;
  slowLength: number;
  quantity: number;
}

export class MovingAverageCrossStrategy implements StrategyDefinition {
  public readonly name = "moving_average_cross";
  private readonly params: MovingAverageCrossParams;
  private readonly fastSeries: number[] = [];
  private readonly slowSeries: number[] = [];

  public constructor(params?: Partial<MovingAverageCrossParams>) {
    this.params = {
      fastLength: params?.fastLength ?? 10,
      slowLength: params?.slowLength ?? 30,
      quantity: params?.quantity ?? 1,
    };
  }

  public onBar(context: StrategyContext): void {
    const closes = context.series.close.slice(0, context.index + 1);
    this.fastSeries[context.index] = sma(closes, this.params.fastLength);
    this.slowSeries[context.index] = sma(closes, this.params.slowLength);

    if (context.position.size === 0 && crossedAbove(this.fastSeries, this.slowSeries, context.index)) {
      context.orders.entry("LONG", "long", this.params.quantity);
    }

    if (
      context.position.size > 0 &&
      context.position.entryOrderId !== null &&
      crossedBelow(this.fastSeries, this.slowSeries, context.index)
    ) {
      context.orders.close(context.position.entryOrderId, {
        comment: "Signal Change",
        immediately: true,
      });
    }

    if (context.position.size > 0 && context.position.entryOrderId !== null && context.position.averagePrice !== null) {
      context.orders.exit("LONG_RISK", context.position.entryOrderId, {
        stopPrice: context.position.averagePrice * 0.98,
        limitPrice: context.position.averagePrice * 1.04,
        commentLoss: "Initial SL",
        commentProfit: "Take Profit",
      });
    }
  }
}

function sma(values: readonly number[], length: number): number {
  if (values.length === 0) {
    return 0;
  }

  const start = Math.max(values.length - length, 0);
  const window = values.slice(start);
  const sum = window.reduce((total, value) => total + value, 0);
  return sum / window.length;
}
