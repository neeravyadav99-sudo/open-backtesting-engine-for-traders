import type { BacktestConfig, Bar, PineSourceAnalysis } from "../types.js";
import { analyzePineSource } from "./sourceAnalyzer.js";

export interface PineBacktestJob {
  source: string;
  bars: readonly Bar[];
  config?: Partial<BacktestConfig>;
}

export interface PineBacktestPreparation {
  analysis: PineSourceAnalysis;
  readyForManualPort: boolean;
  nextEngineeringTargets: string[];
}

export function preparePineBacktest(job: PineBacktestJob): PineBacktestPreparation {
  const analysis = analyzePineSource(job.source);
  const nextEngineeringTargets: string[] = [];

  if (analysis.features.includes("request.security")) {
    nextEngineeringTargets.push("Add multi-timeframe series alignment for request.security");
  }
  if (analysis.features.includes("ta.vwap")) {
    nextEngineeringTargets.push("Add built-in ta.vwap calculation parity checks");
  }
  if (analysis.features.includes("ta.rsi")) {
    nextEngineeringTargets.push("Add ta.rsi runtime implementation");
  }
  if (analysis.inputs.length > 0) {
    nextEngineeringTargets.push("Bind Pine inputs to optimization parameter ranges");
  }
  if (analysis.unsupportedSignals.length > 0) {
    nextEngineeringTargets.push(`Handle unsupported Pine features: ${analysis.unsupportedSignals.join(", ")}`);
  }

  return {
    analysis,
    readyForManualPort: analysis.unsupportedSignals.length === 0,
    nextEngineeringTargets,
  };
}
