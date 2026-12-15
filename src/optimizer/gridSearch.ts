import type { BacktestConfig, BacktestResult, OptimizationRun, OptimizationSummary, StrategyDefinition } from "../types.js";
import { BacktestEngine } from "../engine/backtestEngine.js";
import type { Bar } from "../types.js";

export function runGridSearch<TParams extends Record<string, unknown>>(args: {
  bars: readonly Bar[];
  config: Partial<BacktestConfig>;
  parameterSpace: { [K in keyof TParams]: readonly TParams[K][] };
  strategyFactory: (params: TParams) => StrategyDefinition;
}): OptimizationSummary<TParams> {
  const runs: OptimizationRun<TParams>[] = [];
  const combinations = buildParameterCombinations(args.parameterSpace);

  for (const params of combinations) {
    const strategy = args.strategyFactory(params);
    const engine = new BacktestEngine(args.bars, strategy, args.config);
    const result = engine.run();
    runs.push({ params, result });
  }

  const bestByNetProfit = pickBestRun(runs, (run) => run.result.metrics.netProfit);
  const bestBySharpe = pickBestRun(runs, (run) => run.result.metrics.sharpeRatio);

  return {
    totalRuns: runs.length,
    bestByNetProfit,
    bestBySharpe,
    runs,
  };
}

function buildParameterCombinations<TParams extends Record<string, unknown>>(
  parameterSpace: { [K in keyof TParams]: readonly TParams[K][] },
): TParams[] {
  const keys = Object.keys(parameterSpace) as Array<keyof TParams>;
  const seed: TParams[] = [{} as TParams];

  return keys.reduce<TParams[]>((accumulator, key) => {
    const values = parameterSpace[key];
    const next: TParams[] = [];

    for (const base of accumulator) {
      for (const value of values) {
        next.push({
          ...base,
          [key]: value,
        });
      }
    }

    return next;
  }, seed);
}

function pickBestRun<TParams extends Record<string, unknown>>(
  runs: readonly OptimizationRun<TParams>[],
  score: (run: OptimizationRun<TParams>) => number,
): OptimizationRun<TParams> | null {
  let best: OptimizationRun<TParams> | null = null;

  for (const run of runs) {
    if (best === null || score(run) > score(best)) {
      best = run;
    }
  }

  return best;
}
