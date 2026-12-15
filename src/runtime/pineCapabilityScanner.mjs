import fs from "fs";
import path from "path";
import crypto from "crypto";
import { fileURLToPath } from "url";
import { detectUnsupportedPineFeatures } from "./pineHelpers.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function extractFunctionCalls(source, funcNames) {
  const calls = [];
  for (const name of funcNames) {
    const regex = new RegExp(`\\b${name.replace(/\./g, "\\.")}\\s*\\(`, "gi");
    let match;
    while ((match = regex.exec(source)) !== null) {
      let openCount = 1;
      let i = match.index + match[0].length;
      const start = i;
      while (i < source.length && openCount > 0) {
        if (source[i] === "(") openCount++;
        else if (source[i] === ")") openCount--;
        i++;
      }
      if (openCount === 0) {
        calls.push({ name, argsString: source.substring(start, i - 1) });
      }
    }
  }
  return calls;
}

function stripCommentsAndStrings(source) {
  let clean = String(source ?? "").split(/\r?\n/).map((line) => {
    let quoted = false;
    for (let index = 0; index < line.length - 1; index += 1) {
      if (line[index] === "\"") quoted = !quoted;
      if (!quoted && line[index] === "/" && line[index + 1] === "/") return line.slice(0, index);
    }
    return line;
  }).join("\n");
  
  // Strip strings to avoid matching inside strings
  clean = clean.replace(/"[^"]*"/g, '""').replace(/'[^']*'/g, "''");
  return clean;
}

export function enforceCapabilityProfile(source, analysis, profileId) {
  if (!profileId || profileId === "none") return { valid: true };

  const manifestPath = path.join(__dirname, "manifests", `${profileId}.json`);
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`Capability profile ${profileId} not found.`);
  }

  const manifestBytes = fs.readFileSync(manifestPath);
  const manifestSha = crypto.createHash("sha256").update(manifestBytes).digest("hex");
  const manifest = JSON.parse(manifestBytes.toString("utf-8"));

  function throwBlocked(reason) {
    const error = new Error(reason);
    error.manifestSha = manifestSha;
    throw error;
  }

  // 1. Check Pine Version
  if (manifest.pineVersionRequired && analysis.pineVersion !== manifest.pineVersionRequired) {
    throwBlocked(`[BLOCKED_UNSUPPORTED] ${profileId} requires Pine version ${manifest.pineVersionRequired}, but found ${analysis.pineVersion ?? "unknown"}.`);
  }

  // 2. Check Bar Magnifier
  if (manifest.barMagnifierAllowed === false && analysis.useBarMagnifier === true) {
    throwBlocked(`[BLOCKED_PREMIUM_FEATURE] ${profileId} strictly disables Bar Magnifier to ensure deterministic replay. Remove use_bar_magnifier=true.`);
  }

  // 3. Semantic Validation
  if (/\bcalc_on_every_tick\s*=\s*true\b/iu.test(source)) {
    throwBlocked(`[BLOCKED_CONFIGURATION] ${profileId} blocks calc_on_every_tick=true as it causes non-deterministic backtest divergence.`);
  }
  if (analysis.calcOnOrderFills === true) {
    throwBlocked(`[BLOCKED_CONFIGURATION] ${profileId} blocks calc_on_order_fills=true as it causes non-deterministic backtest divergence.`);
  }
  if (analysis.processOrdersOnClose === true) {
    throwBlocked(`[BLOCKED_CONFIGURATION] ${profileId} blocks process_orders_on_close=true to maintain standard next-open fill parity.`);
  }
  if (analysis.pyramiding > 0) {
    throwBlocked(`[BLOCKED_CONFIGURATION] ${profileId} blocks pyramiding > 0. Standard execution allows single entries per direction.`);
  }
  if (analysis.backtestFillLimitsAssumptionTicks !== undefined && analysis.backtestFillLimitsAssumptionTicks !== null) {
    throwBlocked(`[BLOCKED_CONFIGURATION] ${profileId} blocks backtest_fill_limits_assumption to ensure standard order filling.`);
  }
  
  const stripStrings = stripCommentsAndStrings(source);
  
  const exitCalls = extractFunctionCalls(stripStrings, ["strategy.exit", "strategy.close"]);
  for (const call of exitCalls) {
    if (/\b(?:qty|qty_percent)\b/iu.test(call.argsString)) {
      throwBlocked(`[BLOCKED_UNSUPPORTED] ${profileId} blocks partial exits (qty / qty_percent). Only full exits are supported.`);
    }
    if (call.name.toLowerCase() === "strategy.exit") {
      if (/\b(?:trail_price|trail_points|trail_offset)\b/iu.test(call.argsString)) {
        throwBlocked(`[BLOCKED_UNSUPPORTED] ${profileId} blocks trailing parameters in strategy.exit. Use explicit manual trailing stops.`);
      }
    }
  }
  if (/\bimmediately\s*=\s*true\b/iu.test(stripStrings)) {
    throwBlocked(`[BLOCKED_UNSUPPORTED] ${profileId} blocks immediately=true as it is an undocumented/unsupported order fill bypass.`);
  }
  if (/\bticker\.(?:heikinashi|renko|linebreak|kagi|pointfigure)\b/iu.test(stripStrings)) {
    throwBlocked(`[BLOCKED_UNSUPPORTED] ${profileId} blocks non-standard chart types (heikinashi, renko, etc) to guarantee standard OHLC parity.`);
  }
  if (/\b(?:strategy\.opentrades(?:\.\w+)?|strategy\.closedtrades(?:\.\w+)?)\b/iu.test(stripStrings)) {
    throwBlocked(`[BLOCKED_UNSUPPORTED] ${profileId} blocks direct strategy trades access (opentrades/closedtrades methods) due to state complexities.`);
  }
  if (/\b(?:lookahead_on)\b/iu.test(stripStrings)) {
    throwBlocked(`[BLOCKED_DATA_CONTRACT] ${profileId} blocks lookahead_on in security functions as it violates strict historical simulation without explicit engine safeguards.`);
  }

  // Cross symbol request security
  const securityRegex = /\brequest\.security\s*\(\s*([^,]+)/giu;
  for (const match of stripStrings.matchAll(securityRegex)) {
    const symbolArg = match[1].trim();
    if (symbolArg !== 'syminfo.tickerid' && symbolArg !== 'syminfo.ticker' && !symbolArg.startsWith('ticker.')) {
        throwBlocked(`[BLOCKED_DATA_CONTRACT] ${profileId} blocks cross-symbol request.security (${symbolArg}). Only current symbol data is certified.`);
    }
  }

  // 4. Known Unsupported Features (Blacklist check from pineHelpers)
  const unsupported = detectUnsupportedPineFeatures(source);
  if (unsupported.length > 0) {
    const featureNames = unsupported.map((f) => f.name).join(", ");
    throwBlocked(`[BLOCKED_UNSUPPORTED] ${profileId} detected unsupported Pine features: ${featureNames}.`);
  }

  // 5. Strict Namespace Allowlist (Fail-Closed check)
  const cleanSource = stripCommentsAndStrings(source);
  const callRegex = /\b([a-zA-Z_][a-zA-Z0-9_]*\.[a-zA-Z_][a-zA-Z0-9_]*)\s*\(/g;
  
  const allowedNamespacedCalls = new Set([
    ...manifest.supportedIndicators,
    ...manifest.supportedMath,
    ...manifest.supportedInputs,
    ...manifest.supportedStrings,
    ...manifest.supportedMTF,
    "strategy.entry", "strategy.close", "strategy.exit", "strategy.cancel", "strategy.cancel_all", "strategy.risk.allow_entry_in"
  ]);

  for (const match of cleanSource.matchAll(callRegex)) {
    const call = match[1].toLowerCase();
    const namespace = call.split(".")[0];
    if (["ta", "math", "str", "request", "strategy", "input", "array", "map", "matrix", "line", "box", "label", "table", "polyline"].includes(namespace)) {
      if (!allowedNamespacedCalls.has(call)) {
        throwBlocked(`[BLOCKED_UNSUPPORTED] ${profileId} fail-closed mode blocked uncertified function: ${call}()`);
      }
    }
  }

  // 6. Strict Variable Allowlist (Fail-Closed check)
  const varRegex = /\b([a-zA-Z_][a-zA-Z0-9_]*(?:\.[a-zA-Z_][a-zA-Z0-9_]*)+)\b/g;
  const allowedVars = new Set([
    ...manifest.supportedVariables,
    ...allowedNamespacedCalls
  ]);

  const observedVars = new Set();
  for (const match of cleanSource.matchAll(varRegex)) {
    observedVars.add(match[1].toLowerCase());
  }

  for (const variable of observedVars) {
    const namespace = variable.split(".")[0];
    if (["syminfo", "timeframe", "barstate", "strategy"].includes(namespace)) {
      if (!allowedVars.has(variable)) {
         throwBlocked(`[BLOCKED_UNSUPPORTED] ${profileId} fail-closed mode blocked uncertified variable: ${variable}`);
      }
    }
  }

  if (profileId === "TV_PARITY_SAFE_V1" && (analysis.marginLongPct !== 0 || analysis.marginShortPct !== 0)) {
    throwBlocked(`[BLOCKED_CONFIGURATION] ${profileId} requires strategy() to declare margin_long=0 and margin_short=0 explicitly so TradingView and engine liquidation behavior cannot diverge.`);
  }

  return { valid: true, profile: profileId, manifest, manifestSha };
}

export function enforceEffectiveRunConfig(runConfig, backtestConfig, pineSettings) {
  if (runConfig.certificationProfile !== "TV_PARITY_SAFE_V1" && runConfig.certificationStatus !== "TV_PARITY_SAFE") {
    return;
  }
  
  function throwBlocked(reason) {
    const error = new Error(reason);
    error.manifestSha = runConfig.manifestSha256;
    throw error;
  }

  if (backtestConfig.processOrdersOnClose === true) {
    throwBlocked(`[BLOCKED_CONFIGURATION] TV_PARITY_SAFE_V1 strictly enforces processOrdersOnClose=false to match default Pine behaviors.`);
  }
  if (backtestConfig.calcOnOrderFills === true) {
    throwBlocked(`[BLOCKED_CONFIGURATION] TV_PARITY_SAFE_V1 strictly enforces calcOnOrderFills=false to prevent intra-bar drift.`);
  }
  if (backtestConfig.pyramiding > 0) {
    throwBlocked(`[BLOCKED_CONFIGURATION] TV_PARITY_SAFE_V1 strictly limits pyramiding to 0 (single entries).`);
  }
  if (backtestConfig.marketOrderFill !== "next_open") {
    throwBlocked(`[BLOCKED_CONFIGURATION] TV_PARITY_SAFE_V1 strictly enforces marketOrderFill='next_open'.`);
  }
  if (pineSettings.commissionRate !== undefined && Math.abs(backtestConfig.commissionRate - pineSettings.commissionRate) > 0.000001) {
    throwBlocked(`[BLOCKED_CONFIGURATION] TV_PARITY_SAFE_V1 blocks commission overrides. Pine script requested ${pineSettings.commissionRate}% but API provided ${backtestConfig.commissionRate}%.`);
  }
  if (pineSettings.slippageTicks !== undefined && Math.abs(backtestConfig.slippageTicks - pineSettings.slippageTicks) > 0.000001) {
    throwBlocked(`[BLOCKED_CONFIGURATION] TV_PARITY_SAFE_V1 blocks slippage overrides. Pine script requested ${pineSettings.slippageTicks} ticks but API provided ${backtestConfig.slippageTicks} ticks.`);
  }
  if (backtestConfig.marginSimulationEnabled === true || runConfig.marginMode !== "off") {
    throwBlocked(`[BLOCKED_CONFIGURATION] TV_PARITY_SAFE_V1 disables margin simulation approximations.`);
  }
  if (pineSettings.marginLongPct !== 0 || pineSettings.marginShortPct !== 0
      || backtestConfig.marginLongPct !== 0 || backtestConfig.marginShortPct !== 0) {
    throwBlocked(`[BLOCKED_CONFIGURATION] TV_PARITY_SAFE_V1 requires explicit margin_long=0 and margin_short=0 without runtime overrides.`);
  }
  if ((runConfig.requiredWarmupBars ?? 0) > 0 && runConfig.strictWarmupValidation !== true) {
    throwBlocked(`[BLOCKED_DATA_CONTRACT] TV_PARITY_SAFE_V1 requires strictWarmupValidation=true whenever indicator history is required.`);
  }
  if (backtestConfig.useBarMagnifier === true || backtestConfig.requestedBarMagnifier === true) {
    throwBlocked(`[BLOCKED_PREMIUM_FEATURE] TV_PARITY_SAFE_V1 strictly disables Bar Magnifier to ensure standard deterministic replay.`);
  }
  if (!Number.isFinite(backtestConfig.tickSize) || backtestConfig.tickSize <= 0) {
    throwBlocked(`[BLOCKED_DATA_CONTRACT] TV_PARITY_SAFE_V1 requires a valid positive tickSize.`);
  }
  if (!Number.isFinite(backtestConfig.quantityStep) || backtestConfig.quantityStep <= 0) {
    throwBlocked(`[BLOCKED_DATA_CONTRACT] TV_PARITY_SAFE_V1 requires a valid positive quantityStep.`);
  }
  if (!Number.isFinite(backtestConfig.pointValue ?? 1) || (backtestConfig.pointValue ?? 1) <= 0) {
    throwBlocked(`[BLOCKED_DATA_CONTRACT] TV_PARITY_SAFE_V1 requires a valid positive pointValue contract multiplier.`);
  }
}
