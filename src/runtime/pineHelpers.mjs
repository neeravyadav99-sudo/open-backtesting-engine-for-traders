export const supportedPineHelpers = {
  "input": { category: "input", status: "supported", notes: "Aliases to input.float for bare input(...)." },
  "input.int": { category: "input", status: "supported", notes: "Numeric input default with params override by variable/title." },
  "input.float": { category: "input", status: "supported", notes: "Numeric input default with params override by variable/title." },
  "input.bool": { category: "input", status: "supported", notes: "Boolean input default with params override by variable/title." },
  "input.string": { category: "input", status: "supported", notes: "String input default with params override by variable/title." },
  "input.time": { category: "input", status: "supported", notes: "Returns supplied timestamp/default value. Strategy authors should use compile-time UTC Unix millisecond constants for TradingView compatibility, e.g. input.time(1510617600000, \"Start\"); do not pass timestamp(...) as defval because TradingView can treat it as simple int instead of const int." },
  "input.source": { category: "input", status: "supported", notes: "Returns supplied series/source." },
  "input.session": { category: "input", status: "supported", notes: "Returns supplied session string; session filtering is not interpreted by generic Pine." },
  "input.timeframe": { category: "input", status: "supported", notes: "Returns supplied timeframe string." },
  "math.round": { category: "math", status: "supported", notes: "Pine-compatible integer rounding plus the optional decimal precision overload." },
  "math.round_to_mintick": { category: "math", status: "supported", notes: "Rounds to the configured syminfo.mintick with midpoint ties toward the higher value." },
  "math.floor": { category: "math", status: "supported", notes: "Maps to Math.floor." },
  "math.ceil": { category: "math", status: "supported", notes: "Maps to Math.ceil." },
  "math.abs": { category: "math", status: "supported", notes: "Maps to Math.abs." },
  "math.max": { category: "math", status: "supported", notes: "Maps to Math.max." },
  "math.min": { category: "math", status: "supported", notes: "Maps to Math.min." },
  "math.pow": { category: "math", status: "supported", notes: "Maps to Math.pow." },
  "math.sqrt": { category: "math", status: "supported", notes: "Maps to Math.sqrt." },
  "math.log": { category: "math", status: "supported", notes: "Maps to Math.log." },
  "math.exp": { category: "math", status: "supported", notes: "Maps to Math.exp." },
  "math.sin": { category: "math", status: "supported", notes: "Maps to Math.sin." },
  "math.cos": { category: "math", status: "supported", notes: "Maps to Math.cos." },
  "math.tan": { category: "math", status: "supported", notes: "Maps to Math.tan." },

  "str.contains": { category: "str", status: "supported", notes: "Simple string contains." },
  "str.upper": { category: "str", status: "supported", notes: "Uppercase conversion." },
  "str.lower": { category: "str", status: "supported", notes: "Lowercase conversion." },

  "nz": { category: "global", status: "supported", notes: "Returns fallback or 0 when value is na/null/NaN." },
  "na": { category: "global", status: "supported", notes: "Returns true for na/null/undefined/NaN." },
  "timestamp": { category: "global", status: "supported", notes: "Supports string date or UTC numeric components." },

  "ta.sma": { category: "ta", status: "supported", notes: "Simple moving average over series." },
  "ta.ema": { category: "ta", status: "supported", notes: "Exponential moving average over series." },
  "ta.rma": { category: "ta", status: "supported", notes: "RMA/Wilder smoothing over series." },
  "ta.wma": { category: "ta", status: "supported", notes: "Weighted moving average over series." },
  "ta.hma": { category: "ta", status: "supported", notes: "Hull moving average over series." },
  "ta.rsi": { category: "ta", status: "supported", notes: "RSI over series." },
  "ta.atr": { category: "ta", status: "supported", notes: "ATR over current OHLC bars." },
  "ta.tr": { category: "ta", status: "supported", notes: "True range for current bar." },
  "ta.stoch": { category: "ta", status: "supported", notes: "Stochastic helper over source/high/low series." },
  "ta.highest": { category: "ta", status: "supported", notes: "Highest value over length." },
  "ta.lowest": { category: "ta", status: "supported", notes: "Lowest value over length." },
  "ta.crossover": { category: "ta", status: "supported", notes: "True when left crosses over right." },
  "ta.crossunder": { category: "ta", status: "supported", notes: "True when left crosses under right." },
  "ta.cross": { category: "ta", status: "supported", notes: "True for crossover or crossunder." },
  "ta.change": { category: "ta", status: "supported", notes: "Difference from length bars ago." },
  "ta.stdev": { category: "ta", status: "supported", notes: "Population standard deviation over length." },
  "ta.dmi": { category: "ta", status: "supported", notes: "Returns [plusDI, minusDI, ADX]." },
  "ta.mom": { category: "ta", status: "supported", notes: "Momentum: source minus source[length]." },
  "ta.roc": { category: "ta", status: "supported", notes: "Rate of change percentage over length." },
  "ta.dev": { category: "ta", status: "supported", notes: "Mean absolute deviation over length." },
  "ta.variance": { category: "ta", status: "supported", notes: "Population variance over length." },
  "ta.linreg": { category: "ta", status: "supported", notes: "Linear regression projection over window with offset." },
  "ta.bb": { category: "ta", status: "supported", notes: "Returns [basis, upper, lower] using SMA and stdev." },
  "ta.barssince": { category: "ta", status: "supported", notes: "Works with stored condition series; scalar current conditions have no history." },
  "ta.valuewhen": { category: "ta", status: "supported", notes: "Works with stored condition/source series." },

  "barstate.isfirst": { category: "barstate", status: "supported", notes: "True on the first bar only." },
  "barstate.islast": { category: "barstate", status: "supported", notes: "True on the last loaded bar." },
  "barstate.isconfirmed": { category: "barstate", status: "supported", notes: "True for historical bars." },
  "barstate.ishistory": { category: "barstate", status: "supported", notes: "True for normal historical backtest bars." },
  "barstate.isrealtime": { category: "barstate", status: "supported", notes: "False for normal historical backtests." },
  "barstate.isnew": { category: "barstate", status: "supported", notes: "True for historical bars evaluated once." },
  "barstate.islastconfirmedhistory": { category: "barstate", status: "supported", notes: "True on the final loaded historical bar." },
  "strategy.position_size": { category: "strategy", status: "supported", kind: "variable", notes: "Signed current position quantity." },
  "strategy.position_avg_price": { category: "strategy", status: "supported", kind: "variable", notes: "Average open position entry price, or null when flat." },
  "strategy.position_entry_name": { category: "strategy", status: "supported", kind: "variable", notes: "Current open entry id, or empty string when flat." },
  "strategy.equity": { category: "strategy", status: "supported", kind: "variable", notes: "Current marked-to-market equity at the evaluated bar close." },
  "strategy.netprofit": { category: "strategy", status: "supported", kind: "variable", notes: "Closed trade net PnL so far." },
  "strategy.openprofit": { category: "strategy", status: "supported", kind: "variable", notes: "Open position unrealized PnL at the evaluated bar close." },
  "strategy.closedtrades": { category: "strategy", status: "runtime_only", kind: "variable", notes: "Count is available to legacy/manual runs, but the certified profile blocks the count and method namespace until complete per-trade state semantics are golden-tested." },
  "strategy.opentrades": { category: "strategy", status: "runtime_only", kind: "variable", notes: "Count is available to legacy/manual runs, but the certified profile blocks the count and method namespace until complete per-trade state semantics are golden-tested." },
  "strategy.wintrades": { category: "strategy", status: "supported", kind: "variable", notes: "Closed winning trade count so far." },
  "strategy.losstrades": { category: "strategy", status: "supported", kind: "variable", notes: "Closed losing trade count so far." },
  "strategy.initial_capital": { category: "strategy", status: "supported", kind: "variable", notes: "Configured starting capital." },
  "strategy.avg_trade": { category: "strategy", status: "supported", kind: "variable", notes: "Average closed-trade net PnL so far." },
  "strategy.avg_winning_trade": { category: "strategy", status: "supported", kind: "variable", notes: "Average winning closed-trade net PnL so far." },
  "strategy.avg_losing_trade": { category: "strategy", status: "supported", kind: "variable", notes: "Average losing closed-trade net PnL so far." },
  "syminfo.mintick": { category: "syminfo", status: "supported", kind: "variable", notes: "Configured tick size when available." },
  "syminfo.pointvalue": { category: "syminfo", status: "supported", kind: "variable", notes: "Configured point value or 1." },
  "syminfo.ticker": { category: "syminfo", status: "supported", kind: "variable", notes: "Ticker portion of configured symbol." },
  "syminfo.tickerid": { category: "syminfo", status: "supported", kind: "variable", notes: "Configured symbol including prefix when present." },
  "syminfo.prefix": { category: "syminfo", status: "supported", kind: "variable", notes: "Symbol prefix before ':' when present." },
  "syminfo.currency": { category: "syminfo", status: "supported", kind: "variable", notes: "Best-effort quote currency inferred from symbol/config." },
  "syminfo.basecurrency": { category: "syminfo", status: "supported", kind: "variable", notes: "Best-effort base currency inferred from symbol/config." },
  "syminfo.current_contract": { category: "syminfo", status: "supported", kind: "variable", notes: "Configured concrete symbol; continuous-futures resolution is not modeled." },
  "syminfo.isin": { category: "syminfo", status: "supported", kind: "variable", notes: "ISIN from chart metadata when supplied, otherwise empty string." },
  "syminfo.mincontract": { category: "syminfo", status: "supported", kind: "variable", notes: "Configured minimum contract/quantity step when supplied, otherwise 0." },
  "syminfo.main_tickerid": { category: "syminfo", status: "supported", kind: "variable", notes: "Main chart symbol id; same as syminfo.tickerid in non-nested runtime contexts." },
  "timeframe.period": { category: "timeframe", status: "runtime_only", kind: "variable", notes: "Legacy runtime exposes the configured alias; AI-safe certification is blocked until Pine-canonical strings such as 1h -> 60 are enforced." },
  "timeframe.main_period": { category: "timeframe", status: "runtime_only", kind: "variable", notes: "Legacy runtime exposes this value; AI-safe certification is blocked until it remains the main chart timeframe inside request.* contexts." },
  "timeframe.multiplier": { category: "timeframe", status: "runtime_only", kind: "variable", notes: "Legacy runtime parses the input alias; AI-safe certification is blocked until hour aliases use Pine's minute multiplier (1h -> 60)." },
  "timeframe.isintraday": { category: "timeframe", status: "supported", notes: "Derived from configured timeframe when available." },
  "timeframe.isdaily": { category: "timeframe", status: "supported", notes: "Derived from configured timeframe when available." },
  "timeframe.isweekly": { category: "timeframe", status: "supported", notes: "Derived from configured timeframe when available." },
  "last_bar_index": { category: "core", status: "supported", kind: "variable", notes: "Index of the last loaded bar." },
  "time": { category: "time", status: "supported", kind: "variable", notes: "Current bar open time as a UNIX timestamp in milliseconds." },
  "year": { category: "time", status: "supported", kind: "variable", notes: "UTC year from bar time; exchange timezone is not modeled." },
  "month": { category: "time", status: "supported", kind: "variable", notes: "UTC month from bar time; exchange timezone is not modeled." },
  "dayofmonth": { category: "time", status: "supported", kind: "variable", notes: "UTC day of month from bar time; exchange timezone is not modeled." },
  "dayofweek": { category: "time", status: "supported", kind: "variable", notes: "UTC day of week, Sunday=1 through Saturday=7." },
  "hour": { category: "time", status: "supported", kind: "variable", notes: "UTC hour from bar time; exchange timezone is not modeled." },
  "minute": { category: "time", status: "supported", kind: "variable", notes: "UTC minute from bar time; exchange timezone is not modeled." },
  "bid": { category: "time", status: "unsupported", kind: "variable", reason: "bid is only meaningful on TradingView tick data; this OHLC backtest engine does not model bid/ask spread.", recommendation: "manual_adapter" },
  "ask": { category: "time", status: "unsupported", kind: "variable", reason: "ask is only meaningful on TradingView tick data; this OHLC backtest engine does not model bid/ask spread.", recommendation: "manual_adapter" },
  "time()": { category: "time", status: "unsupported", reason: "time() with timeframe/session/timeframe_bars_back lookup requires TradingView session calendar semantics not modeled by this OHLC engine. Use the time variable for current bar time.", recommendation: "manual_adapter" },
  "time_close": { category: "time", status: "unsupported", reason: "time_close() with timeframe/session/timeframe_bars_back lookup requires TradingView session calendar semantics not modeled by this OHLC engine.", recommendation: "manual_adapter" },

  "request.security": { category: "mtf", status: "supported", notes: "Current-symbol higher-timeframe expressions with gaps/lookahead mapping; provider HTF candles are preferred when available." },
  "request.security_lower_tf": { category: "mtf", status: "unsupported", reason: "Requires lower-timeframe state and alignment.", recommendation: "manual_adapter" },
  "request.footprint": { category: "request", status: "unsupported", reason: "Footprint/volume-row data is a TradingView Premium/Ultimate feature and is not modeled by this non-premium OHLC engine.", recommendation: "premium_unsupported" },
  "request.financial": { category: "request", status: "unsupported", reason: "Requires external financial datasets and alignment.", recommendation: "manual_adapter" },
  "request.earnings": { category: "request", status: "unsupported", reason: "Requires external earnings datasets and alignment.", recommendation: "manual_adapter" },
  "request.dividends": { category: "request", status: "unsupported", reason: "Requires external dividend datasets and alignment.", recommendation: "manual_adapter" },
  "request.splits": { category: "request", status: "unsupported", reason: "Requires external split datasets and alignment.", recommendation: "manual_adapter" },
  "strategy.margin_liquidation_price": { category: "strategy", status: "unsupported", kind: "variable", reason: "Margin liquidation price is not yet exposed to the generic Pine runtime.", recommendation: "manual_adapter" },
  "array": { category: "state", status: "unsupported", reason: "Pine arrays require persistent mutable state.", recommendation: "manual_adapter" },
  "map": { category: "state", status: "unsupported", reason: "Pine maps require persistent mutable state.", recommendation: "manual_adapter" },
  "matrix": { category: "state", status: "unsupported", reason: "Pine matrices require persistent mutable state.", recommendation: "manual_adapter" },
  "for_loop": { category: "control_flow", status: "unsupported", reason: "Generic adapter does not execute Pine loops.", recommendation: "manual_adapter" },
  "while_loop": { category: "control_flow", status: "unsupported", reason: "Generic adapter does not execute Pine loops.", recommendation: "manual_adapter" },
  "import": { category: "module", status: "unsupported", reason: "Imports require external Pine library resolution.", recommendation: "manual_adapter" },
  "line.new": { category: "drawing", status: "unsupported", reason: "Drawing objects can carry state and affect later logic.", recommendation: "manual_adapter" },
  "line": { category: "drawing", status: "unsupported", reason: "Drawing objects can carry state and affect later logic.", recommendation: "manual_adapter" },
  "box.new": { category: "drawing", status: "unsupported", reason: "Drawing objects can carry state and affect later logic.", recommendation: "manual_adapter" },
  "box": { category: "drawing", status: "unsupported", reason: "Drawing objects can carry state and affect later logic.", recommendation: "manual_adapter" },
  "label.new": { category: "drawing", status: "unsupported", reason: "Labels are drawing objects, not strategy logic helpers.", recommendation: "manual_adapter" },
  "label": { category: "drawing", status: "unsupported", reason: "Labels are drawing objects, not strategy logic helpers.", recommendation: "manual_adapter" },
  "table.new": { category: "drawing", status: "unsupported", reason: "Tables are drawing objects with state.", recommendation: "manual_adapter" },
  "table": { category: "drawing", status: "unsupported", reason: "Tables are drawing objects with state.", recommendation: "manual_adapter" },
  "polyline.new": { category: "drawing", status: "unsupported", reason: "Polylines are drawing objects with state.", recommendation: "manual_adapter" },
  "polyline": { category: "drawing", status: "unsupported", reason: "Polylines are drawing objects with state.", recommendation: "manual_adapter" },
  "chart.point": { category: "drawing", status: "unsupported", reason: "Chart point objects are not modeled by the generic strategy runtime.", recommendation: "manual_adapter" },
  "fixnan": { category: "global", status: "unsupported", reason: "Requires previous valid value context for arbitrary expressions.", recommendation: "helper_candidate" },
};

export function pineHelperRegistrySummary() {
  const groups = { supported: [], runtimeOnly: [], unsupported: [] };
  for (const [name, meta] of Object.entries(supportedPineHelpers).sort(([a], [b]) => a.localeCompare(b))) {
    const target = meta.status === "supported" ? groups.supported : meta.status === "runtime_only" ? groups.runtimeOnly : groups.unsupported;
    target.push({ name, ...meta });
  }
  return groups;
}

export function detectUnsupportedPineFeatures(source = "") {
  const clean = stripComments(source);
  const features = [];
  const add = (name, near, detail = null) => {
    if (features.some((item) => item.name === name && item.near === near)) return;
    const registry = supportedPineHelpers[name] ?? supportedPineHelpers[name.split(".")[0]] ?? {};
    features.push({
      name,
      near: compactNear(near),
      category: registry.category ?? "unknown",
      status: "unsupported",
      kind: registry.kind ?? "feature",
      reason: detail ?? registry.reason ?? "Not implemented in the generic Pine adapter.",
      recommendation: registry.recommendation ?? "manual_adapter",
    });
  };

  for (const match of clean.matchAll(/\brequest\.security_lower_tf\s*\(/giu)) add("request.security_lower_tf", expressionNear(clean, match.index));
  for (const match of clean.matchAll(/\brequest\.footprint\s*\(/giu)) add("request.footprint", expressionNear(clean, match.index));
  for (const match of clean.matchAll(/\brequest\.(financial|earnings|dividends|splits)\s*\(/giu)) add(`request.${match[1].toLowerCase()}`, expressionNear(clean, match.index));
  for (const match of clean.matchAll(/(^|[^\w.])time\s*\(/giu)) add("time()", expressionNear(clean, match.index + match[1].length));
  for (const match of clean.matchAll(/(^|[^\w.])time_close\s*\(/giu)) add("time_close", expressionNear(clean, match.index + match[1].length));
  for (const match of clean.matchAll(/\barray\.new\s*<\s*([A-Za-z_]\w*)\s*>/giu)) add(`array.new_${match[1].toLowerCase()}`, expressionNear(clean, match.index), supportedPineHelpers.array.reason);
  for (const match of clean.matchAll(/\barray\.([A-Za-z_]\w*)\s*\(/giu)) add(`array.${match[1]}`, expressionNear(clean, match.index), supportedPineHelpers.array.reason);
  for (const match of clean.matchAll(/\bmap\.([A-Za-z_]\w*)\s*\(/giu)) add(`map.${match[1]}`, expressionNear(clean, match.index), supportedPineHelpers.map.reason);
  for (const match of clean.matchAll(/\bmatrix\.([A-Za-z_]\w*)\s*\(/giu)) add(`matrix.${match[1]}`, expressionNear(clean, match.index), supportedPineHelpers.matrix.reason);
  for (const match of clean.matchAll(/^\s*for\s+.+$/gimu)) add("for_loop", match[0]);
  for (const match of clean.matchAll(/^\s*while\s+.+$/gimu)) add("while_loop", match[0]);
  for (const match of clean.matchAll(/^\s*import\s+.+$/gimu)) add("import", match[0]);
  for (const match of clean.matchAll(/\b(line|box|label|table|polyline)\.([A-Za-z_]\w*)\s*\(/giu)) {
    const objectName = `${match[1].toLowerCase()}.${match[2].toLowerCase()}`;
    add(supportedPineHelpers[objectName] ? objectName : match[1].toLowerCase(), expressionNear(clean, match.index));
  }
  for (const match of clean.matchAll(/\bchart\.point(?:\.[A-Za-z_]\w*)?\b/giu)) add("chart.point", expressionNear(clean, match.index));
  for (const [name, meta] of Object.entries(supportedPineHelpers)) {
    if (meta.status !== "unsupported" || meta.kind !== "variable") continue;
    const pattern = new RegExp(`\\b${escapeRegex(name)}\\b`, "iu");
    const match = pattern.exec(clean);
    if (match) add(name, expressionNear(clean, match.index));
  }
  return features;
}

export function detectUnsupportedPineFeatureNames(source = "") {
  return detectUnsupportedPineFeatures(source).map((feature) => feature.name);
}

export function unsupportedFeatureMessage(feature) {
  const name = feature?.name ?? "unknown";
  const near = feature?.near ? ` near: ${feature.near}` : "";
  const reason = feature?.reason ? ` ${feature.reason}` : "";
  const action = feature?.recommendation === "helper_candidate"
    ? " This may be addable as a stateless helper with regression tests."
    : feature?.recommendation === "premium_unsupported"
      ? " Do not add this to the free/non-premium engine; require manual TradingView validation instead."
    : " Use a manual adapter or deeper Pine interpreter.";
  if (feature?.recommendation === "helper_candidate") {
    return `Unsupported Pine helper ${name}${near}.${action}`;
  }
  if (feature?.kind === "variable") {
    return `Unsupported Pine v6 variable ${name}${near}.${reason}${action}`;
  }
  if (name === "for_loop" || name === "while_loop") {
    return `Unsupported loop${near}. Generic adapter does not support Pine loops. Use manual adapter.`;
  }
  return `Unsupported Pine feature ${name}${near}.${reason}${action}`;
}

export function findUnsupportedHelperInExpression(expr = "") {
  const text = String(expr ?? "");
  const prefixes = ["ta", "math", "str", "input", "request", "array", "map", "matrix", "line", "box", "label", "table", "polyline"];
  for (const prefix of prefixes) {
    const pattern = new RegExp(`\\b${prefix}\\.([A-Za-z_]\\w*)\\s*(?:<[^>]+>)?\\s*\\(`, "giu");
    for (const match of text.matchAll(pattern)) {
      const helper = `${prefix}.${match[1]}`;
      const normalized = helper.toLowerCase();
      if (supportedPineHelpers[normalized]?.status === "supported") continue;
      if (supportedPineHelpers[normalized]?.status === "unsupported") {
        return {
          name: normalized,
          near: compactNear(text),
          ...supportedPineHelpers[normalized],
        };
      }
      if (["request", "array", "map", "matrix", "line", "box", "label", "table"].includes(prefix)) {
        const base = prefix === "request" ? normalized : prefix;
        const registry = supportedPineHelpers[base] ?? {};
        return {
          name: normalized,
          near: compactNear(text),
          category: registry.category ?? "unknown",
          reason: registry.reason ?? "Not implemented in the generic Pine adapter.",
          recommendation: registry.recommendation ?? "manual_adapter",
        };
      }
      return {
        name: normalized,
        near: compactNear(text),
        category: prefix,
        reason: "Helper is not registered as supported.",
        recommendation: "helper_candidate",
      };
    }
  }
  const bareMatch = /(^|[^\w.])(fixnan|time|time_close)\s*\(/iu.exec(text);
  if (bareMatch) {
    const name = bareMatch[2].toLowerCase() === "time" ? "time()" : bareMatch[2].toLowerCase();
    return {
      name,
      near: compactNear(text),
      ...supportedPineHelpers[name],
    };
  }
  if (/\bchart\.point(?:\.[A-Za-z_]\w*)?\b/iu.test(text)) {
    return {
      name: "chart.point",
      near: compactNear(text),
      ...supportedPineHelpers["chart.point"],
    };
  }
  for (const [name, meta] of Object.entries(supportedPineHelpers)) {
    if (meta.status !== "unsupported" || meta.kind !== "variable") continue;
    const pattern = new RegExp(`\\b${escapeRegex(name)}\\b`, "iu");
    if (pattern.test(text)) {
      return {
        name,
        near: compactNear(text),
        ...meta,
      };
    }
  }
  return null;
}

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}

function expressionNear(source, start = 0) {
  const text = String(source ?? "");
  const lineStart = text.lastIndexOf("\n", start) + 1;
  const lineEnd = text.indexOf("\n", start);
  const line = text.slice(lineStart, lineEnd === -1 ? text.length : lineEnd).trim();
  return line || text.slice(Math.max(0, start - 40), start + 100);
}

function compactNear(value) {
  return String(value ?? "").replace(/\s+/gu, " ").trim().slice(0, 160);
}

function stripComments(source) {
  return String(source ?? "").split(/\r?\n/u).map((line) => {
    let quoted = false;
    for (let index = 0; index < line.length - 1; index += 1) {
      if (line[index] === "\"") quoted = !quoted;
      if (!quoted && line[index] === "/" && line[index + 1] === "/") return line.slice(0, index);
    }
    return line;
  }).join("\n");
}
