export type OrderSide = "long" | "short";
export type OrderType = "market" | "stop" | "limit";
export type OrderIntent = "entry" | "exit" | "close";
export type ExitReason =
  | "entry"
  | "signal_change"
  | "stop_loss"
  | "take_profit"
  | "break_even"
  | "partial_take_profit"
  | "manual_close"
  | "end_of_test";

export interface Bar {
  timestamp: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface Order {
  id: string;
  fromEntryId?: string;
  intent: OrderIntent;
  side: OrderSide;
  type: OrderType;
  quantity?: number;
  qtyPercent?: number;
  stopPrice?: number;
  limitPrice?: number;
  immediately?: boolean;
  comment?: string;
  commentLoss?: string;
  commentProfit?: string;
  submittedBarIndex: number;
  activeFromBarIndex: number;
}

export interface Position {
  side: OrderSide;
  quantity: number;
  averagePrice: number;
  entryBarIndex: number;
  entryTimestamp: string;
  entryOrderId: string;
}

export interface ClosedTrade {
  symbol: string;
  side: OrderSide;
  entryTime: string;
  exitTime: string;
  entryPrice: number;
  exitPrice: number;
  quantity: number;
  grossPnl: number;
  netPnl: number;
  pnlPct: number;
  barsHeld: number;
  exitReason: ExitReason;
}

export interface EquityPoint {
  timestamp: string;
  equity: number;
}

export interface PerformanceMetrics {
  startEquity: number;
  endEquity: number;
  netProfit: number;
  totalReturnPct: number;
  maxDrawdownPct: number;
  tradeCount: number;
  winRatePct: number;
  avgTradePct: number;
  profitFactor: number;
  sharpeRatio: number;
  winningTrades: number;
  losingTrades: number;
}

export interface StrategyOrderApi {
  entry(id: string, side: OrderSide, quantity: number): void;
  exit(
    id: string,
    fromEntryId: string,
    params: {
      stopPrice?: number;
      limitPrice?: number;
      commentLoss?: string;
      commentProfit?: string;
    },
  ): void;
  close(
    fromEntryId: string,
    params?: {
      qtyPercent?: number;
      comment?: string;
      immediately?: boolean;
    },
  ): void;
}

export interface StrategySeries {
  open: readonly number[];
  high: readonly number[];
  low: readonly number[];
  close: readonly number[];
  volume: readonly number[];
  time: readonly string[];
}

export interface PositionSnapshot {
  size: number;
  averagePrice: number | null;
  side: OrderSide | null;
  entryOrderId: string | null;
}

export interface StrategyContext {
  index: number;
  bar: Bar;
  series: StrategySeries;
  orders: StrategyOrderApi;
  position: PositionSnapshot;
  equity: number;
  cash: number;
}

export interface StrategyDefinition {
  readonly name: string;
  onBar(context: StrategyContext): void;
}

export interface BacktestConfig {
  symbol: string;
  startingEquity: number;
  commissionRate: number;
  slippagePerUnit: number;
  processOrdersOnClose: boolean;
  allowSameBarExit: boolean;
}

export interface BacktestResult {
  strategyName: string;
  symbol: string;
  config: BacktestConfig;
  metrics: PerformanceMetrics;
  trades: ClosedTrade[];
  equityCurve: EquityPoint[];
}

export interface OptimizationRun<TParams extends Record<string, unknown>> {
  params: TParams;
  result: BacktestResult;
}

export interface OptimizationSummary<TParams extends Record<string, unknown>> {
  totalRuns: number;
  bestByNetProfit: OptimizationRun<TParams> | null;
  bestBySharpe: OptimizationRun<TParams> | null;
  runs: OptimizationRun<TParams>[];
}

export interface PineInputDefinition {
  variableName: string;
  inputKind: string;
  title: string | null;
  defaultValue: string;
}

export interface PineSourceAnalysis {
  strategyTitle: string | null;
  shortTitle: string | null;
  inputs: PineInputDefinition[];
  features: string[];
  unsupportedSignals: string[];
  canRunInCurrentEngine: boolean;
}
