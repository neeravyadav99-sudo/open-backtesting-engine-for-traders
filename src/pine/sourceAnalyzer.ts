import type { PineInputDefinition, PineSourceAnalysis } from "../types.js";

const FEATURE_PATTERNS: Array<{ feature: string; pattern: RegExp }> = [
  { feature: "strategy.entry", pattern: /\bstrategy\.entry\s*\(/g },
  { feature: "strategy.exit", pattern: /\bstrategy\.exit\s*\(/g },
  { feature: "strategy.close", pattern: /\bstrategy\.close\s*\(/g },
  { feature: "request.security", pattern: /\brequest\.security\s*\(/g },
  { feature: "request.footprint", pattern: /\brequest\.footprint\s*\(/g },
  { feature: "ta.rsi", pattern: /\bta\.rsi\s*\(/g },
  { feature: "ta.vwap", pattern: /\bta\.vwap\s*\(/g },
  { feature: "ta.change", pattern: /\bta\.change\s*\(/g },
  { feature: "inputs", pattern: /\binput\.\w+\s*\(/g },
  { feature: "persistent_vars", pattern: /\bvar\s+/g },
  { feature: "for_loops", pattern: /\bfor\s+\w+\s*=/g },
  { feature: "plots", pattern: /\bplot\w*\s*\(/g },
];

const UNSUPPORTED_PATTERNS: Array<{ signal: string; pattern: RegExp }> = [
  { signal: "arrays", pattern: /\barray\./g },
  { signal: "matrices", pattern: /\bmatrix\./g },
  { signal: "maps", pattern: /\bmap\./g },
  { signal: "drawing_objects", pattern: /\b(line|box|label|table)\./g },
  { signal: "alerts", pattern: /\balert\w*\s*\(/g },
  { signal: "premium_footprint", pattern: /\brequest\.footprint\s*\(/g },
  { signal: "bid_ask_tick_data", pattern: /\b(?:bid|ask)\b/g },
  { signal: "time_session_lookup", pattern: /(^|[^\w.])time(?:_close)?\s*\(/gm },
  { signal: "import", pattern: /^\s*import\s+/gm },
];

export function analyzePineSource(source: string): PineSourceAnalysis {
  const strategyArgs = extractFunctionCallArgs(source, "strategy");
  const strategyTitle = extractNamedOrPositionalArg(strategyArgs, "title", 0);
  const shortTitle = extractNamedOrPositionalArg(strategyArgs, "shorttitle", 1);

  const inputs = extractInputs(source);
  const features = FEATURE_PATTERNS.filter(({ pattern }) => testPattern(pattern, source)).map(({ feature }) => feature);
  const unsupportedSignals = UNSUPPORTED_PATTERNS.filter(({ pattern }) => testPattern(pattern, source)).map(
    ({ signal }) => signal,
  );

  const canRunInCurrentEngine =
    unsupportedSignals.length === 0 &&
    features.every((feature) =>
      [
        "strategy.entry",
        "strategy.exit",
        "strategy.close",
        "request.security",
        "ta.rsi",
        "ta.vwap",
        "ta.change",
        "inputs",
        "persistent_vars",
        "for_loops",
        "plots",
      ].includes(feature),
    );

  return {
    strategyTitle,
    shortTitle,
    inputs,
    features,
    unsupportedSignals,
    canRunInCurrentEngine,
  };
}

function extractInputs(source: string): PineInputDefinition[] {
  const matches = source.matchAll(
    /^\s*([A-Za-z_]\w*)\s*=\s*input\.(\w+)\s*\(\s*([^,\n]+)(?:,\s*"([^"]*)")?/gm,
  );

  return Array.from(matches, (match) => ({
    variableName: match[1] ?? "",
    inputKind: match[2] ?? "",
    defaultValue: (match[3] ?? "").trim(),
    title: match[4] ?? null,
  }));
}

function extractFunctionCallArgs(source: string, functionName: string): string | null {
  const startPattern = new RegExp(`\\b${escapeRegex(functionName)}\\s*\\(`);
  const startMatch = startPattern.exec(source);
  if (startMatch === null) {
    return null;
  }

  const startIndex = startMatch.index + startMatch[0].length;
  let depth = 1;

  for (let index = startIndex; index < source.length; index += 1) {
    const character = source[index];
    if (character === "(") {
      depth += 1;
    } else if (character === ")") {
      depth -= 1;
      if (depth === 0) {
        return source.slice(startIndex, index);
      }
    }
  }

  return null;
}

function extractNamedOrPositionalArg(argSource: string | null, namedKey: string, positionalIndex: number): string | null {
  if (argSource === null) {
    return null;
  }

  const namedPattern = new RegExp(`\\b${escapeRegex(namedKey)}\\s*=\\s*"([^"]*)"`);
  const namedMatch = namedPattern.exec(argSource);
  if (namedMatch?.[1] !== undefined) {
    return namedMatch[1];
  }

  const parts = splitTopLevelArgs(argSource);
  const positional = parts[positionalIndex]?.trim() ?? null;
  if (positional === null) {
    return null;
  }

  const stringMatch = /^"([^"]*)"$/u.exec(positional);
  return stringMatch?.[1] ?? null;
}

function splitTopLevelArgs(source: string): string[] {
  const parts: string[] = [];
  let current = "";
  let depth = 0;
  let inQuotes = false;

  for (let index = 0; index < source.length; index += 1) {
    const character = source[index];

    if (character === "\"") {
      inQuotes = !inQuotes;
      current += character;
      continue;
    }

    if (!inQuotes) {
      if (character === "(") {
        depth += 1;
      } else if (character === ")") {
        depth -= 1;
      } else if (character === "," && depth === 0) {
        parts.push(current);
        current = "";
        continue;
      }
    }

    current += character;
  }

  if (current.trim().length > 0) {
    parts.push(current);
  }

  return parts;
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function testPattern(pattern: RegExp, source: string): boolean {
  return new RegExp(pattern.source, pattern.flags.replace(/g/g, "")).test(source);
}
