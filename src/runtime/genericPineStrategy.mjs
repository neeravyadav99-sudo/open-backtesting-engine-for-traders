import { atrSeries, crossover, crossunder, highest, lowest, rsiSeries, sma, wmaSeries } from "./indicators.mjs";
import { detectUnsupportedPineFeatures, findUnsupportedHelperInExpression, unsupportedFeatureMessage } from "./pineHelpers.mjs";

const TYPE_PREFIX = /^(?:varip\s+|var\s+)?(?:(?:series|simple|const)\s+)?(?:(?:int|float|bool|string|color)\s+)?/u;

export function createGenericPineStrategy(source = "", params = {}) {
  const cleanSource = stripComments(source);
  const title = extractStrategyTitle(cleanSource) ?? "Pasted Pine Strategy";
  const unsupported = detectUnsupportedPineFeatures(cleanSource);
  if (!/\bstrategy\s*\(/iu.test(cleanSource)) {
    throw new Error("Pasted Pine me strategy(...) declaration nahi mila. Indicator scripts ko backtest karne ke liye strategy.entry/exit logic chahiye.");
  }
  if (!/\bstrategy\.(entry|order)\s*\(/iu.test(cleanSource)) {
    throw new Error("Pasted Pine strategy me strategy.entry/order nahi mila. Is engine ko actual trade commands chahiye.");
  }
  if (unsupported.length > 0) {
    throw new Error(
      unsupported.map(unsupportedFeatureMessage).join(" "),
    );
  }

  const program = parseProgram(cleanSource);
  const defaults = extractInputDefaults(cleanSource);
  const mergedParams = { ...defaults, ...params };
  const valueHistory = new Map();
  const varInitialized = new Set();
  const persistentNames = collectPersistentNames(program);
  const securityCache = new Map();
  const historyCallState = new Map();

  return {
    name: `${title} / Pine adapter`,
    params: {
      ...mergedParams,
      adapter: "generic-pine-v2-security",
      supportedNote: "Executes common Pine strategies plus current-symbol request.security higher-timeframe expressions with gaps/lookahead mapping.",
    },
    onBar(ctx) {
      const runtime = new PineRuntime(ctx, program, mergedParams, valueHistory, varInitialized, persistentNames, securityCache, historyCallState);
      runtime.run();
    },
  };
}

function parseProgram(source) {
  const lines = stripDeclarationBlocks(source)
    .split(/\r?\n/u)
    .map((raw, lineNo) => ({ raw, lineNo: lineNo + 1, indent: leadingSpaces(raw), text: raw.trim() }))
    .filter((line) => line.text && !line.text.startsWith("//") && !isIgnoredStatement(line.text));
  const [statements] = parseBlock(lines, 0, 0);
  return statements;
}

function stripDeclarationBlocks(source) {
  const lines = String(source ?? "").split(/\r?\n/u);
  const output = [];
  let skipping = false;
  let depth = 0;
  for (const line of lines) {
    const text = line.trim();
    if (!skipping && /^(?:strategy|indicator|library)\s*\(/iu.test(text)) {
      skipping = true;
      depth = parenDelta(line);
      if (depth <= 0) skipping = false;
      output.push("");
      continue;
    }
    if (skipping) {
      depth += parenDelta(line);
      if (depth <= 0) skipping = false;
      output.push("");
      continue;
    }
    output.push(line);
  }
  return output.join("\n");
}

function isIgnoredStatement(text) {
  return /^(?:plot|plotshape|plotchar|hline|fill|barcolor|bgcolor|alertcondition)\s*\(/iu.test(text);
}

function parseBlock(lines, start, minIndent) {
  const statements = [];
  let cursor = start;
  while (cursor < lines.length) {
    const line = lines[cursor];
    if (line.indent < minIndent) break;
    if (line.indent > minIndent) {
      cursor += 1;
      continue;
    }

    const functionMatch = /^([A-Za-z_]\w*)\s*\((.*)\)\s*=>\s*(.*)$/iu.exec(line.text);
    if (functionMatch) {
      const inlineExpr = functionMatch[3]?.trim();
      let children = inlineExpr ? [{ type: "expr", expr: inlineExpr, lineNo: line.lineNo }] : [];
      let next = cursor + 1;
      if (!inlineExpr) {
        const nextIndent = lines[cursor + 1]?.indent ?? minIndent;
        [children, next] = nextIndent > line.indent ? parseBlock(lines, cursor + 1, nextIndent) : [[], cursor + 1];
      }
      statements.push({
        type: "function",
        name: functionMatch[1],
        params: parseFunctionParams(functionMatch[2]),
        children,
        lineNo: line.lineNo,
      });
      cursor = next;
      continue;
    }

    const ifMatch = /^if\s+(.+)$/iu.exec(line.text);
    if (ifMatch) {
      const nextIndent = lines[cursor + 1]?.indent ?? minIndent;
      const [children, next] = nextIndent > line.indent
        ? parseBlock(lines, cursor + 1, nextIndent)
        : [[], cursor + 1];
      const [elseChildren, afterElse] = parseElseBlock(lines, next, line.indent);
      statements.push({ type: "if", condition: unwrapParens(ifMatch[1]), children, elseChildren, lineNo: line.lineNo });
      cursor = afterElse;
      continue;
    }

    if (/^else\b/iu.test(line.text)) break;

    const tuple = parseTupleAssignment(line.text);
    if (tuple) {
      statements.push({ type: "tuple", ...tuple, lineNo: line.lineNo });
      cursor += 1;
      continue;
    }

    const assignment = parseAssignment(line.text);
    if (assignment) {
      statements.push({ type: "assign", ...assignment, lineNo: line.lineNo });
      cursor += 1;
      continue;
    }

    const order = parseOrder(line.text);
    if (order) {
      statements.push({ type: "order", ...order, lineNo: line.lineNo });
      cursor += 1;
      continue;
    }

    statements.push({ type: "expr", expr: line.text, lineNo: line.lineNo });
    cursor += 1;
  }
  return [statements, cursor];
}

function parseElseBlock(lines, cursor, parentIndent) {
  const line = lines[cursor];
  if (!line || line.indent !== parentIndent) return [[], cursor];
  const elseIfMatch = /^else\s+if\s+(.+)$/iu.exec(line.text);
  if (elseIfMatch) {
    const nextIndent = lines[cursor + 1]?.indent ?? parentIndent;
    const [children, next] = nextIndent > line.indent ? parseBlock(lines, cursor + 1, nextIndent) : [[], cursor + 1];
    const [elseChildren, afterElse] = parseElseBlock(lines, next, parentIndent);
    return [[{ type: "if", condition: unwrapParens(elseIfMatch[1]), children, elseChildren, lineNo: line.lineNo }], afterElse];
  }
  if (/^else$/iu.test(line.text)) {
    const nextIndent = lines[cursor + 1]?.indent ?? parentIndent;
    return nextIndent > line.indent ? parseBlock(lines, cursor + 1, nextIndent) : [[], cursor + 1];
  }
  return [[], cursor];
}

function parseFunctionParams(source) {
  return splitTopLevelArgs(source)
    .map((arg) => arg.split("=")[0].trim().replace(TYPE_PREFIX, "").trim())
    .filter(Boolean);
}

function parseTupleAssignment(text) {
  const match = /^\[([^\]]+)\]\s*=\s*(.+)$/u.exec(text);
  if (!match) return null;
  return {
    names: match[1].split(",").map((name) => name.trim()).filter(Boolean),
    expr: match[2].trim(),
  };
}

function parseAssignment(text) {
  const isVar = /^(?:varip\s+|var\s+)/iu.test(String(text ?? "").trim());
  const normalized = text.replace(TYPE_PREFIX, "");
  const match = /^([A-Za-z_]\w*)\s*(:=|=)\s*(.+)$/u.exec(normalized);
  if (!match) return null;
  if (/^strategy\./iu.test(match[1])) return null;
  return { name: match[1], op: match[2], expr: match[3].trim(), isVar };
}

function parseOrder(text) {
  const call = parseCall(text, "strategy.entry") ?? parseCall(text, "strategy.order");
  if (call !== null) return { kind: "entry", args: splitTopLevelArgs(call) };
  const exit = parseCall(text, "strategy.exit");
  if (exit !== null) return { kind: "exit", args: splitTopLevelArgs(exit) };
  const close = parseCall(text, "strategy.close");
  if (close !== null) return { kind: "close", args: splitTopLevelArgs(close) };
  const closeAll = parseCall(text, "strategy.close_all");
  if (closeAll !== null) return { kind: "close_all", args: splitTopLevelArgs(closeAll) };
  const cancel = parseCall(text, "strategy.cancel");
  if (cancel !== null) return { kind: "cancel", args: splitTopLevelArgs(cancel) };
  const cancelAll = parseCall(text, "strategy.cancel_all");
  if (cancelAll !== null) return { kind: "cancel_all", args: splitTopLevelArgs(cancelAll) };
  const allowEntry = parseCall(text, "strategy.risk.allow_entry_in");
  if (allowEntry !== null) return { kind: "allow_entry_in", args: splitTopLevelArgs(allowEntry) };
  return null;
}

class PineRuntime {
  constructor(ctx, program, params, valueHistory, varInitialized, persistentNames, securityCache = new Map(), historyCallState = new Map()) {
    this.ctx = ctx;
    this.program = program;
    this.params = params;
    this.values = valueHistory;
    this.varInitialized = varInitialized;
    this.persistentNames = persistentNames;
    this.securityCache = securityCache;
    this.historyCallState = historyCallState;
    this.scope = this.createScope();
    this.registerFunctions();
  }

  registerFunctions() {
    for (const statement of this.program) {
      if (statement.type !== "function") continue;
      this.scope[statement.name] = (...args) => this.callUserFunction(statement, args, this.scope);
    }
  }

  run() {
    this.executeBlock(this.program);
    this.recordDebugRow();
  }

  executeBlock(statements, scope = this.scope, local = false) {
    let lastValue = null;
    for (const statement of statements) {
      if (statement.type === "function") {
        scope[statement.name] = (...args) => this.callUserFunction(statement, args, scope);
        lastValue = scope[statement.name];
        continue;
      }
      if (statement.type === "if") {
        lastValue = truthy(this.eval(statement.condition, scope, null, `line:${statement.lineNo}:if`))
          ? this.executeBlock(statement.children, scope, local)
          : this.executeBlock(statement.elseChildren ?? [], scope, local);
        continue;
      }
      if (statement.type === "assign") {
        if (!local && statement.isVar && this.varInitialized.has(statement.name)) {
          lastValue = this.scope[statement.name] ?? null;
          continue;
        }
        const value = this.eval(statement.expr, scope, statement.name, `line:${statement.lineNo}:assign`);
        if (local) scope[statement.name] = value;
        else {
          this.set(statement.name, value);
          if (statement.isVar) this.varInitialized.add(statement.name);
        }
        lastValue = value;
        continue;
      }
      if (statement.type === "tuple") {
        const value = normalizeValue(this.eval(statement.expr, scope, null, `line:${statement.lineNo}:tuple`));
        const values = Array.isArray(value) ? value : [];
        statement.names.forEach((name, index) => {
          if (local) scope[name] = values[index] ?? null;
          else this.set(name, values[index] ?? null);
        });
        lastValue = value;
        continue;
      }
      if (statement.type === "order") this.executeOrder(statement);
      if (statement.type === "expr") lastValue = this.eval(statement.expr, scope, null, `line:${statement.lineNo}:expr`);
    }
    return lastValue;
  }

  callUserFunction(statement, args, parentScope) {
    const localScope = Object.create(parentScope);
    statement.params.forEach((name, index) => {
      localScope[name] = args[index] ?? null;
    });
    return this.executeBlock(statement.children, localScope, true);
  }

  executeOrder(statement) {
    const args = positionalAndNamed(statement.args);
    const when = args.named.when === undefined ? true : truthy(this.eval(args.named.when));
    if (!when) return;

    if (statement.kind === "entry") {
      const id = stringValue(this.eval(args.positional[0] ?? args.named.id ?? "\"ENTRY\""));
      const sideValue = this.eval(args.positional[1] ?? args.named.direction ?? "strategy.long");
      const side = String(sideValue).toLowerCase().includes("short") ? "short" : "long";
      const qty = numericOrUndefined(this.eval(args.named.qty ?? "na"));
      const qtyPercent = numericOrUndefined(this.eval(args.named.qty_percent ?? args.named.qtyPct ?? "na"));
      const limitPrice = numericOrUndefined(this.eval(args.named.limit ?? args.named.limitPrice ?? "na"));
      const stopPrice = numericOrUndefined(this.eval(args.named.stop ?? args.named.stopPrice ?? "na"));
      const comment = stringValue(this.eval(args.named.comment ?? "na"));
      this.ctx.orders.entry(id, side, { qty, qtyPercent, limitPrice, stopPrice, comment, percentSizingAtSignal: true });
      return;
    }

    if (statement.kind === "close") {
      const id = stringValue(this.eval(args.positional[0] ?? args.named.id ?? "na"));
      const qty = numericOrUndefined(this.eval(args.named.qty ?? "na"));
      const qtyPercent = numericOrUndefined(this.eval(args.named.qty_percent ?? args.named.qtyPct ?? "na"));
      const immediately = truthy(this.eval(args.named.immediately ?? "false"));
      const comment = stringValue(this.eval(args.named.comment ?? "na"));
      if (id) this.ctx.orders.close(id, { qty, qtyPercent, immediately, comment, reason: pineCloseReason(comment) });
      return;
    }

    if (statement.kind === "close_all") {
      const immediately = truthy(this.eval(args.named.immediately ?? "false"));
      const comment = stringValue(this.eval(args.named.comment ?? "na"));
      this.ctx.orders.closeAll({ immediately, comment, reason: pineCloseReason(comment, "strategy_close_all") });
      return;
    }

    if (statement.kind === "cancel") {
      const id = stringValue(this.eval(args.positional[0] ?? args.named.id ?? "na"));
      if (id) this.ctx.orders.cancel(id);
      return;
    }

    if (statement.kind === "cancel_all") {
      this.ctx.orders.cancelAll();
      return;
    }

    if (statement.kind === "allow_entry_in") {
      return;
    }

    const exitId = stringValue(this.eval(args.positional[0] ?? args.named.id ?? "\"EXIT\""));
    const fromEntry = stringValue(this.eval(args.positional[1] ?? args.named.from_entry ?? args.named.fromEntry ?? "na"));
    const stopPrice = numericOrUndefined(this.eval(args.named.stop ?? args.named.stopPrice ?? "na"));
    const limitPrice = numericOrUndefined(this.eval(args.named.limit ?? args.named.limitPrice ?? "na"));
    const qty = numericOrUndefined(this.eval(args.named.qty ?? "na"));
    const qtyPercent = numericOrUndefined(this.eval(args.named.qty_percent ?? args.named.qtyPct ?? "na"));
    const profit = numericOrUndefined(this.eval(args.named.profit ?? "na"));
    const loss = numericOrUndefined(this.eval(args.named.loss ?? "na"));
    const trailPrice = numericOrUndefined(this.eval(args.named.trail_price ?? args.named.trailPrice ?? "na"));
    const trailPoints = numericOrUndefined(this.eval(args.named.trail_points ?? args.named.trailPoints ?? "na"));
    const trailOffset = numericOrUndefined(this.eval(args.named.trail_offset ?? args.named.trailOffset ?? "na"));
    this.ctx.orders.exit(exitId, fromEntry, {
      stopPrice,
      limitPrice,
      qty,
      qtyPercent,
      profit,
      loss,
      trailPrice,
      trailPoints,
      trailOffset,
    });
  }

  eval(rawExpr, scope = this.scope, inputName = null, callSitePrefix = null) {
    const rewrittenSecurity = this.rewriteSecurityCalls(normalizeStatisticalCalls(rawExpr), scope);
    const unsupportedHelper = findUnsupportedHelperInExpression(rewrittenSecurity.expression);
    if (unsupportedHelper) throw new Error(unsupportedFeatureMessage(unsupportedHelper));
    const historyAwareExpression = this.rewriteHistoryCalls(rewrittenSecurity.expression, callSitePrefix ?? `expr:${String(rawExpr)}`);
    const expr = translateExpression(historyAwareExpression);
    const previousInputName = scope.__inputName;
    if (inputName) scope.__inputName = inputName;
    try {
      return Function("scope", `with (scope) { return (${expr}); }`)(scope);
    } catch (error) {
      throw new Error(`Pine expression unsupported near "${String(rawExpr).slice(0, 120)}": ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      if (previousInputName === undefined) delete scope.__inputName;
      else scope.__inputName = previousInputName;
    }
  }

  rewriteHistoryCalls(rawExpr, callSitePrefix) {
    let expression = String(rawExpr ?? "");
    for (const helper of ["crossover", "crossunder"]) {
      expression = rewriteFunctionCalls(expression, `ta.${helper}`, (_callText, argsText, callIndex) => {
        const callSite = `${callSitePrefix}:ta.${helper}:${callIndex}`;
        return `ta.__${helper}(${JSON.stringify(callSite)}, ${argsText})`;
      }).expression;
    }
    return expression;
  }

  historyCross(callSite, left, right, direction) {
    const currentLeft = Number(left);
    const currentRight = Number(right);
    const previous = this.historyCallState.get(callSite);
    const crossed = Number.isFinite(currentLeft) && Number.isFinite(currentRight)
      && Number.isFinite(previous?.left) && Number.isFinite(previous?.right)
      && (direction === "up"
        ? currentLeft > currentRight && previous.left <= previous.right
        : currentLeft < currentRight && previous.left >= previous.right);
    this.historyCallState.set(callSite, { left: currentLeft, right: currentRight });
    return crossed;
  }

  rewriteSecurityCalls(rawExpr, scope) {
    return rewriteFunctionCalls(String(rawExpr ?? ""), "request.security", (callText, argsText, callIndex) => {
      if (/\brequest\.security\s*\(/iu.test(argsText)) {
        throw new Error("Nested request.security() is not supported; assign the inner request to a separate variable first.");
      }
      const token = `__request_security_${callIndex}`;
      scope[token] = this.requestSecurity(argsText, callText);
      return token;
    });
  }

  requestSecurity(argsText, callText) {
    const parsed = positionalAndNamed(splitTopLevelArgs(argsText));
    const symbolExpr = parsed.positional[0] ?? parsed.named.symbol ?? "syminfo.tickerid";
    const timeframeExpr = parsed.positional[1] ?? parsed.named.timeframe ?? '""';
    const expression = parsed.positional[2] ?? parsed.named.expression;
    if (!expression) throw new Error(`request.security() expression missing near "${callText.slice(0, 140)}".`);

    const symbol = stringValue(this.evalWithoutSecurity(symbolExpr));
    const timeframe = normalizeSecurityTimeframe(stringValue(this.evalWithoutSecurity(timeframeExpr)));
    assertCurrentSecuritySymbol(symbol, this.ctx.symbol);
    assertHigherSecurityTimeframe(timeframe, this.ctx.timeframe);
    const gaps = securityEnumValue(parsed.named.gaps, "barmerge.gaps_off");
    const lookahead = securityEnumValue(parsed.named.lookahead, "barmerge.lookahead_off");
    const cacheKey = [symbol, timeframe, expression, gaps, lookahead].join("|");
    let mapped = this.securityCache.get(cacheKey);
    if (!mapped) {
      mapped = buildRequestSecuritySeries({
        parentRuntime: this,
        symbol,
        timeframe,
        expression,
        gaps,
        lookahead,
      });
      this.securityCache.set(cacheKey, mapped);
    }
    return seriesAccessor(mapped, this.ctx.index);
  }

  evalWithoutSecurity(rawExpr, scope = this.scope) {
    if (/\brequest\.security\s*\(/iu.test(String(rawExpr ?? ""))) {
      throw new Error("Nested request.security() is not supported.");
    }
    const unsupportedHelper = findUnsupportedHelperInExpression(rawExpr);
    if (unsupportedHelper) throw new Error(unsupportedFeatureMessage(unsupportedHelper));
    const expr = translateExpression(rawExpr);
    return Function("scope", `with (scope) { return (${expr}); }`)(scope);
  }

  set(name, value) {
    const key = String(name);
    if (!this.values.has(key)) this.values.set(key, new Array(this.ctx.bars.length).fill(null));
    this.values.get(key)[this.ctx.index] = normalizeValue(value);
    this.scope[key] = seriesAccessor(this.values.get(key), this.ctx.index);
  }

  recordDebugRow() {
    if (!Array.isArray(this.params.__debugRows)) return;
    const row = {
      bar_index: this.ctx.index,
      time: this.ctx.bar.timestamp,
      open: this.ctx.bar.open,
      high: this.ctx.bar.high,
      low: this.ctx.bar.low,
      close: this.ctx.bar.close,
      position_size_before_calculation: this.ctx.position.size,
    };
    const variables = Array.isArray(this.params.__debugVariables)
      ? this.params.__debugVariables
      : [...this.values.keys()];
    for (const name of variables) {
      const values = this.values.get(name);
      row[name] = values ? normalizeValue(values[this.ctx.index]) : normalizeValue(this.scope[name]);
    }
    this.params.__debugRows.push(row);
  }

  createScope() {
    const { ctx } = this;
    const symbolInfo = syminfoApi(ctx);
    const scope = {
      true: true,
      false: false,
      __bar_index: ctx.index,
      last_bar_index: Math.max(0, ctx.bars.length - 1),
      open: seriesAccessor(ctx.series.open, ctx.index),
      high: seriesAccessor(ctx.series.high, ctx.index),
      low: seriesAccessor(ctx.series.low, ctx.index),
      close: seriesAccessor(ctx.series.close, ctx.index),
      volume: seriesAccessor(ctx.series.volume, ctx.index),
      time: seriesAccessor(ctx.series.time.map((value) => new Date(value).getTime()), ctx.index),
      year: seriesAccessor(datePartSeries(ctx.series.time, "year"), ctx.index),
      month: seriesAccessor(datePartSeries(ctx.series.time, "month"), ctx.index),
      dayofmonth: seriesAccessor(datePartSeries(ctx.series.time, "dayofmonth"), ctx.index),
      dayofweek: seriesAccessor(datePartSeries(ctx.series.time, "dayofweek"), ctx.index),
      hour: seriesAccessor(datePartSeries(ctx.series.time, "hour"), ctx.index),
      minute: seriesAccessor(datePartSeries(ctx.series.time, "minute"), ctx.index),
      hl2: seriesAccessor(ctx.series.high.map((value, index) => (value + ctx.series.low[index]) / 2), ctx.index),
      hlc3: seriesAccessor(ctx.series.high.map((value, index) => (value + ctx.series.low[index] + ctx.series.close[index]) / 3), ctx.index),
      ohlc4: seriesAccessor(ctx.series.open.map((value, index) => (value + ctx.series.high[index] + ctx.series.low[index] + ctx.series.close[index]) / 4), ctx.index),
      strategy: {
        long: "long",
        short: "short",
        all: "all",
        direction: {
          long: "long",
          short: "short",
          all: "all",
        },
        fixed: "fixed",
        cash: "cash",
        percent_of_equity: "percent_of_equity",
        position_size: ctx.position.size,
        position_avg_price: ctx.position.averagePrice,
        position_entry_name: ctx.position.entryId ?? "",
        equity: ctx.equity,
        netprofit: ctx.netProfit ?? 0,
        openprofit: ctx.openProfit ?? 0,
        closedtrades: ctx.closedTrades ?? 0,
        opentrades: ctx.openTrades ?? 0,
        wintrades: ctx.winTrades ?? 0,
        losstrades: ctx.lossTrades ?? 0,
        avg_trade: ctx.avgTrade ?? 0,
        avg_winning_trade: ctx.avgWinningTrade ?? 0,
        avg_losing_trade: ctx.avgLosingTrade ?? 0,
        initial_capital: ctx.initialCapital ?? 0,
        risk: {
          allow_entry_in: () => null,
        },
      },
      syminfo: symbolInfo,
      barstate: {
        isconfirmed: true,
        islast: ctx.index === ctx.bars.length - 1,
        isfirst: ctx.index === 0,
        ishistory: true,
        isrealtime: false,
        isnew: true,
        islastconfirmedhistory: ctx.index === ctx.bars.length - 1,
      },
      timeframe: timeframeApi(ctx.timeframe ?? ctx.params?.timeframe ?? ctx.params?.interval),
      barmerge: {
        gaps_off: "barmerge.gaps_off",
        gaps_on: "barmerge.gaps_on",
        lookahead_off: "barmerge.lookahead_off",
        lookahead_on: "barmerge.lookahead_on",
      },
      math: Object.assign(Object.create(Math), {
        round: pineMathRound,
        round_to_mintick: (value) => pineRoundToMintick(value, symbolInfo.mintick),
      }),
      int: (value) => Math.trunc(Number(value)),
      float: (value) => Number(value),
      bool: (value) => truthy(value),
      string: (value) => String(value),
      str: {
        contains: (value, search) => String(value ?? "").includes(String(search ?? "")),
        upper: (value) => String(value ?? "").toUpperCase(),
        lower: (value) => String(value ?? "").toLowerCase(),
      },
      timestamp,
      plot: () => null,
      hline: () => null,
      fill: () => null,
      plotshape: () => null,
      barcolor: () => null,
      color: new Proxy({}, { get: (_, prop) => (["new", "rgb"].includes(String(prop)) ? () => null : null) }),
      shape: new Proxy({}, { get: (_, prop) => String(prop) }),
      location: new Proxy({}, { get: (_, prop) => String(prop) }),
      size: new Proxy({}, { get: (_, prop) => String(prop) }),
      nz,
      na: isNaValue,
      pineAnd: (...values) => values.every((value) => truthy(typeof value === "function" ? value() : value)),
      pineOr: (...values) => values.some((value) => truthy(typeof value === "function" ? value() : value)),
      pineTernary: (condition, whenTrue, whenFalse) => {
        const selected = truthy(condition) ? whenTrue : whenFalse;
        return typeof selected === "function" ? selected() : selected;
      },
      ta: taApi(ctx, this),
    };
    scope.input = inputApi(this.params, () => scope.__inputName);
    for (const [name, value] of Object.entries(this.params)) {
      scope[name] = value;
    }
    for (const [name, values] of this.values.entries()) {
      if (
        this.persistentNames.has(name) &&
        this.varInitialized.has(name) &&
        ctx.index > 0 &&
        (values[ctx.index] === null || values[ctx.index] === undefined)
      ) {
        values[ctx.index] = values[ctx.index - 1] ?? null;
      }
      scope[name] = seriesAccessor(values, ctx.index);
    }
    return scope;
  }
}

function collectPersistentNames(statements, names = new Set()) {
  for (const statement of statements) {
    if (statement.type === "assign" && statement.isVar) names.add(statement.name);
    if (statement.children) collectPersistentNames(statement.children, names);
    if (statement.elseChildren) collectPersistentNames(statement.elseChildren, names);
  }
  return names;
}

function taApi(ctx, runtime) {
  return {
    sma: (source, length) => indicatorSeries(source, ctx, (values) => values.map((_, index) => sma(values, intValue(length), index))),
    ema: (source, length) => indicatorSeries(source, ctx, (values) => pineEmaSeries(values, intValue(length))),
    rma: (source, length) => indicatorSeries(source, ctx, (values) => rmaSeries(values, intValue(length))),
    wma: (source, length) => indicatorSeries(source, ctx, (values) => wmaSeries(values, intValue(length))),
    hma: (source, length) => indicatorSeries(source, ctx, (values) => hmaSeries(values, intValue(length))),
    rsi: (source, length) => indicatorSeries(source, ctx, (values) => rsiSeries(values, intValue(length))),
    atr: (length) => seriesAccessor(atrSeries(ctx.bars, intValue(length)), ctx.index),
    tr: (handleNa = true) => seriesAccessor(trueRangeSeries(ctx, truthy(handleNa)), ctx.index),
    stoch: (source, peak, valley, length) => stochSeries(source, peak, valley, length, ctx),
    highest: (source, length) => indicatorSeries(source, ctx, (values) => values.map((_, index) => highest(values, intValue(length), index))),
    lowest: (source, length) => indicatorSeries(source, ctx, (values) => values.map((_, index) => lowest(values, intValue(length), index))),
    crossover: (left, right) => crossover(seriesValues(left, ctx), seriesValues(right, ctx), ctx.index),
    crossunder: (left, right) => crossunder(seriesValues(left, ctx), seriesValues(right, ctx), ctx.index),
    __crossover: (callSite, left, right) => runtime.historyCross(callSite, left, right, "up"),
    __crossunder: (callSite, left, right) => runtime.historyCross(callSite, left, right, "down"),
    cross: (left, right) => crossover(seriesValues(left, ctx), seriesValues(right, ctx), ctx.index) || crossunder(seriesValues(left, ctx), seriesValues(right, ctx), ctx.index),
    change: (source, length = 1) => indicatorSeries(source, ctx, (values) => values.map((_, index) => {
      const offset = intValue(length);
      const current = values[index];
      const previous = values[index - offset];
      return Number.isFinite(current) && Number.isFinite(previous) ? current - previous : null;
    })),
    stdev: (source, length, biased = true) => indicatorSeries(source, ctx, (values) => values.map((_, index) => stdev(values, intValue(argumentAt(length, index)), index, truthy(argumentAt(biased, index))))),
    dmi: (length, smoothing) => dmiValue(ctx, intValue(length), intValue(smoothing)),
    mom: (source, length) => indicatorSeries(source, ctx, (values) => values.map((_, index) => {
      const offset = intValue(length);
      const current = Number(values[index]);
      const previous = Number(values[index - offset]);
      return Number.isFinite(current) && Number.isFinite(previous) ? current - previous : null;
    })),
    roc: (source, length) => indicatorSeries(source, ctx, (values) => values.map((_, index) => {
      const offset = intValue(length);
      const current = Number(values[index]);
      const previous = Number(values[index - offset]);
      return Number.isFinite(current) && Number.isFinite(previous) && previous !== 0 ? ((current - previous) / previous) * 100 : null;
    })),
    dev: (source, length) => indicatorSeries(source, ctx, (values) => values.map((_, index) => meanAbsoluteDeviation(values, intValue(argumentAt(length, index)), index))),
    variance: (source, length, biased = true) => indicatorSeries(source, ctx, (values) => values.map((_, index) => variance(values, intValue(argumentAt(length, index)), index, truthy(argumentAt(biased, index))))),
    linreg: (source, length, offset = 0) => indicatorSeries(source, ctx, (values) => values.map((_, index) => linreg(values, intValue(argumentAt(length, index)), index, Number(argumentAt(offset, index)) || 0))),
    bb: (source, length, mult = 2) => {
      const values = seriesValues(source, ctx);
      const period = intValue(length);
      const index = seriesIndex(source, ctx);
      const basis = sma(values, period, index);
      const deviation = stdev(values, period, index);
      const multiplier = Number(mult);
      if (![basis, deviation, multiplier].every(Number.isFinite)) return [null, null, null];
      return [basis, basis + deviation * multiplier, basis - deviation * multiplier];
    },
    barssince: (condition) => indicatorSeries(condition, ctx, (values) => values.map((_, index) => barsSince(values, index))),
    valuewhen: (condition, source, occurrence = 0) => {
      const sourceValues = seriesValues(source, ctx);
      return indicatorSeries(condition, ctx, (values) => values.map((_, index) => valueWhen(values, sourceValues, index, Math.max(0, Math.trunc(Number(argumentAt(occurrence, index)) || 0)))));
    },
  };
}

function buildRequestSecuritySeries({ parentRuntime, symbol, timeframe, expression, gaps, lookahead }) {
  const parentCtx = parentRuntime.ctx;
  const directBars = securityBarsFromContext(parentCtx, symbol, timeframe);
  const higherBars = directBars.length > 0
    ? normalizeSecurityBars(directBars)
    : aggregateSecurityBars(parentCtx.bars, timeframe);
  if (higherBars.length === 0) {
    throw new Error(`request.security() could not build ${timeframe} candles for ${symbol}.`);
  }
  if (directBars.length === 0) {
    addRuntimeWarning(parentCtx, `request.security(${timeframe}) used chart-bar aggregation because provider-native higher-timeframe candles were unavailable. Exchange session parity is not guaranteed.`);
  }
  if (lookahead === "barmerge.lookahead_on" && !hasHistoricalOffset(expression)) {
    addRuntimeWarning(parentCtx, `request.security(${timeframe}) uses lookahead_on without an explicit historical offset; historical results may contain future leak.`);
  }

  const higherValues = evaluateSecurityExpression({
    parentRuntime,
    bars: higherBars,
    timeframe,
    expression,
    symbol,
  });
  return mapSecurityValues({
    baseBars: parentCtx.bars,
    baseTimeframe: parentCtx.timeframe,
    higherBars,
    higherValues,
    higherTimeframe: timeframe,
    gaps,
    lookahead,
  });
}

function evaluateSecurityExpression({ parentRuntime, bars, timeframe, expression, symbol }) {
  const series = {
    time: bars.map((bar) => bar.timestamp),
    open: bars.map((bar) => bar.open),
    high: bars.map((bar) => bar.high),
    low: bars.map((bar) => bar.low),
    close: bars.map((bar) => bar.close),
    volume: bars.map((bar) => bar.volume ?? 0),
  };
  const values = [];
  const valueHistory = new Map();
  const varInitialized = new Set();
  const persistentNames = collectPersistentNames(parentRuntime.program);
  const nestedSecurityCache = new Map();
  for (let index = 0; index < bars.length; index += 1) {
    const ctx = {
      ...parentRuntime.ctx,
      index,
      bar: bars[index],
      bars,
      series,
      symbol,
      timeframe,
      position: { size: 0, side: null, averagePrice: null, entryId: null },
      equity: parentRuntime.ctx.initialCapital ?? 0,
      netProfit: 0,
      openProfit: 0,
      closedTrades: 0,
      openTrades: 0,
      winTrades: 0,
      lossTrades: 0,
      orders: emptySecurityOrders(),
    };
    const runtime = new PineRuntime(
      ctx,
      parentRuntime.program,
      parentRuntime.params,
      valueHistory,
      varInitialized,
      persistentNames,
      nestedSecurityCache,
    );
    values.push(normalizeValue(runtime.evalWithoutSecurity(expression)));
  }
  return values;
}

function mapSecurityValues({ baseBars, baseTimeframe, higherBars, higherValues, higherTimeframe, gaps, lookahead }) {
  const output = new Array(baseBars.length).fill(null);
  const higherTimes = higherBars.map((bar) => new Date(bar.timestamp).getTime());
  const higherStep = securityTimeframeMs(higherTimeframe);
  const baseStep = securityTimeframeMs(baseTimeframe) || inferBarStep(baseBars);
  let higherIndex = -1;
  for (let index = 0; index < baseBars.length; index += 1) {
    const start = new Date(baseBars[index].timestamp).getTime();
    if (!Number.isFinite(start)) continue;
    while (higherIndex + 1 < higherTimes.length && higherTimes[higherIndex + 1] <= start) higherIndex += 1;
    if (higherIndex < 0 || start < higherTimes[higherIndex]) continue;
    const higherEnd = higherTimes[higherIndex + 1] ?? (higherTimes[higherIndex] + higherStep);
    const nextBaseStart = new Date(baseBars[index + 1]?.timestamp).getTime();
    const baseEnd = Number.isFinite(nextBaseStart) && nextBaseStart > start ? nextBaseStart : start + baseStep;
    const firstBaseInHigherBar = index === 0 || new Date(baseBars[index - 1].timestamp).getTime() < higherTimes[higherIndex];
    const closesHigherBar = baseEnd >= higherEnd;

    if (lookahead === "barmerge.lookahead_on") {
      output[index] = gaps === "barmerge.gaps_on" && !firstBaseInHigherBar ? null : normalizeValue(higherValues[higherIndex]);
      continue;
    }
    if (closesHigherBar) {
      output[index] = normalizeValue(higherValues[higherIndex]);
    } else if (gaps === "barmerge.gaps_off" && higherIndex > 0) {
      output[index] = normalizeValue(higherValues[higherIndex - 1]);
    }
  }
  return output;
}

function securityBarsFromContext(ctx, symbol, timeframe) {
  const data = ctx.requestSecurityData ?? ctx.securityData ?? {};
  const keys = [
    `${normalizeSecuritySymbol(symbol)}|${timeframe}`,
    `${normalizeSecuritySymbol(ctx.symbol)}|${timeframe}`,
    timeframe,
  ];
  for (const key of keys) {
    if (Array.isArray(data[key]) && data[key].length > 0) return data[key];
  }
  return [];
}

function normalizeSecurityBars(bars) {
  const byTime = new Map();
  for (const bar of bars ?? []) {
    const time = new Date(bar?.timestamp).getTime();
    if (!Number.isFinite(time)) continue;
    const open = Number(bar.open);
    const high = Number(bar.high);
    const low = Number(bar.low);
    const close = Number(bar.close);
    if (![open, high, low, close].every(Number.isFinite)) continue;
    byTime.set(new Date(time).toISOString(), { timestamp: new Date(time).toISOString(), open, high, low, close, volume: Number(bar.volume) || 0 });
  }
  return [...byTime.values()].sort((left, right) => new Date(left.timestamp).getTime() - new Date(right.timestamp).getTime());
}

function aggregateSecurityBars(baseBars, timeframe) {
  const normalized = normalizeSecurityBars(baseBars);
  const parsed = parseTimeframe(timeframe);
  const buckets = new Map();
  for (const bar of normalized) {
    const time = new Date(bar.timestamp).getTime();
    const bucket = securityBucketStart(time, parsed);
    if (!buckets.has(bucket)) buckets.set(bucket, []);
    buckets.get(bucket).push(bar);
  }
  return [...buckets.entries()].sort(([left], [right]) => left - right).map(([time, rows]) => ({
    timestamp: new Date(time).toISOString(),
    open: rows[0].open,
    high: Math.max(...rows.map((bar) => bar.high)),
    low: Math.min(...rows.map((bar) => bar.low)),
    close: rows.at(-1).close,
    volume: rows.reduce((sum, bar) => sum + (Number(bar.volume) || 0), 0),
  }));
}

function securityBucketStart(time, parsed) {
  if (parsed.unit === "month") {
    const date = new Date(time);
    const month = Math.floor(date.getUTCMonth() / parsed.multiplier) * parsed.multiplier;
    return Date.UTC(date.getUTCFullYear(), month, 1);
  }
  const step = securityTimeframeMsFromParsed(parsed);
  const weeklyOffset = parsed.unit === "week" ? 4 * 86_400_000 : 0;
  return Math.floor((time - weeklyOffset) / step) * step + weeklyOffset;
}

function normalizeSecurityTimeframe(value) {
  const raw = String(value ?? "").trim();
  if (!raw) throw new Error("request.security() timeframe is empty.");
  const upper = raw.toUpperCase();
  if (/^\d+$/u.test(raw)) return Number(raw) % 60 === 0 ? `${Number(raw) / 60}h` : `${Number(raw)}m`;
  if (/^\d*D$/u.test(upper)) return `${Number.parseInt(upper, 10) || 1}d`;
  if (/^\d*W$/u.test(upper)) return `${Number.parseInt(upper, 10) || 1}w`;
  if (/^\d*M$/u.test(raw)) return `${Number.parseInt(raw, 10) || 1}M`;
  const parsed = parseTimeframe(raw);
  if (parsed.unit === "unknown") throw new Error(`request.security() timeframe unsupported: ${raw}.`);
  const suffix = { second: "s", minute: "m", hour: "h", day: "d", week: "w", month: "M" }[parsed.unit];
  return `${parsed.multiplier}${suffix}`;
}

function securityTimeframeMs(value) {
  const raw = String(value ?? "").trim();
  if (/^\d+M$/u.test(raw)) return Number.parseInt(raw, 10) * 2_629_746_000;
  return securityTimeframeMsFromParsed(parseTimeframe(raw));
}

function securityTimeframeMsFromParsed(parsed) {
  const unit = { second: 1_000, minute: 60_000, hour: 3_600_000, day: 86_400_000, week: 604_800_000, month: 2_629_746_000 }[parsed.unit];
  return Number.isFinite(unit) ? unit * parsed.multiplier : 0;
}

function inferBarStep(bars) {
  const deltas = [];
  for (let index = 1; index < Math.min(bars.length, 100); index += 1) {
    const delta = new Date(bars[index].timestamp).getTime() - new Date(bars[index - 1].timestamp).getTime();
    if (Number.isFinite(delta) && delta > 0) deltas.push(delta);
  }
  return deltas.sort((a, b) => a - b)[Math.floor(deltas.length / 2)] ?? 60_000;
}

function assertHigherSecurityTimeframe(higherTimeframe, baseTimeframe) {
  const higher = securityTimeframeMs(higherTimeframe);
  const base = securityTimeframeMs(baseTimeframe);
  if (!higher || !base || higher <= base) {
    throw new Error(`request.security() currently supports higher timeframes only; chart=${baseTimeframe}, requested=${higherTimeframe}.`);
  }
}

function assertCurrentSecuritySymbol(requested, current) {
  const requestedKey = normalizeSecuritySymbol(requested);
  const currentKey = normalizeSecuritySymbol(current);
  const currentTicker = currentKey.includes(":") ? currentKey.split(":").at(-1) : currentKey;
  if (requestedKey !== currentKey && requestedKey !== currentTicker) {
    throw new Error(`request.security() cross-symbol data is not supported yet: requested ${requested}, chart ${current}.`);
  }
}

function normalizeSecuritySymbol(value) {
  return String(value ?? "").trim().toUpperCase();
}

function securityEnumValue(raw, fallback) {
  const value = String(raw ?? fallback).trim();
  if (["barmerge.gaps_off", "barmerge.gaps_on", "barmerge.lookahead_off", "barmerge.lookahead_on"].includes(value)) return value;
  return fallback;
}

function hasHistoricalOffset(expression) {
  return /\[\s*[1-9]\d*\s*\]/u.test(String(expression ?? ""));
}

function addRuntimeWarning(ctx, warning) {
  const warnings = ctx.tradingViewParity?.warnings;
  if (Array.isArray(warnings) && !warnings.includes(warning)) warnings.push(warning);
}

function emptySecurityOrders() {
  const noop = () => null;
  return { entry: noop, order: noop, close: noop, closeAll: noop, exit: noop, cancel: noop, cancelAll: noop, flush: () => [] };
}

function rewriteFunctionCalls(expression, functionName, replacer) {
  let output = String(expression ?? "");
  let searchFrom = 0;
  let callIndex = 0;
  while (searchFrom < output.length) {
    const pattern = new RegExp(`\\b${escapeRegex(functionName)}\\s*\\(`, "giu");
    pattern.lastIndex = searchFrom;
    const match = pattern.exec(output);
    if (!match) break;
    const openIndex = output.indexOf("(", match.index);
    const closeIndex = matchingParenIndex(output, openIndex);
    if (closeIndex < 0) throw new Error(`${functionName}() has unbalanced parentheses.`);
    const callText = output.slice(match.index, closeIndex + 1);
    const argsText = output.slice(openIndex + 1, closeIndex);
    const replacement = replacer(callText, argsText, callIndex);
    output = output.slice(0, match.index) + replacement + output.slice(closeIndex + 1);
    searchFrom = match.index + replacement.length;
    callIndex += 1;
  }
  return { expression: output, count: callIndex };
}

function matchingParenIndex(text, openIndex) {
  let depth = 0;
  let quoted = false;
  for (let index = openIndex; index < text.length; index += 1) {
    const char = text[index];
    if (char === '"' && text[index - 1] !== "\\") quoted = !quoted;
    if (quoted) continue;
    if (char === "(") depth += 1;
    if (char === ")") {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return -1;
}

function normalizeStatisticalCalls(rawExpr) {
  let expression = String(rawExpr ?? "");
  if (!/\bta\.(?:stdev|variance|dev|linreg)\s*\(/u.test(expression)) return expression;
  for (const [helper, parameters, defaults] of [
    ["stdev", ["source", "length", "biased"], { biased: "true" }],
    ["variance", ["source", "length", "biased"], { biased: "true" }],
    ["dev", ["source", "length"], {}],
    ["linreg", ["source", "length", "offset"], { offset: "0" }],
  ]) {
    expression = rewriteFunctionCalls(expression, `ta.${helper}`, (_call, argsText) => {
      const parsed = positionalAndNamed(splitTopLevelArgs(argsText));
      if (parsed.positional.length > parameters.length || Object.keys(parsed.named).some((key) => !parameters.includes(key))) {
        throw new Error(`ta.${helper}() has unsupported arguments.`);
      }
      const args = parameters.map((key, index) => {
        if (parsed.positional[index] !== undefined && parsed.named[key] !== undefined) throw new Error(`ta.${helper}(): duplicate ${key} argument.`);
        const value = parsed.named[key] ?? parsed.positional[index] ?? defaults[key];
        if (value === undefined) throw new Error(`ta.${helper}(): missing ${key} argument.`);
        return normalizeStatisticalCalls(value);
      });
      return `ta.${helper}(${args.join(", ")})`;
    }).expression;
  }
  return expression;
}

function translateExpression(expr) {
  let translated = String(expr ?? "na")
    .replace(/\bstr\.contains\s*\(/gu, "str.contains(")
    .replace(/\bstr\.upper\s*\(/gu, "str.upper(")
    .replace(/\bstr\.lower\s*\(/gu, "str.lower(")
    .replace(/\binput\s*\(/gu, "input.float(")
    .replace(/\band\b/giu, "&&")
    .replace(/\bor\b/giu, "||")
    .replace(/\bnot\b/giu, "!")
    .replace(/\bna\s*\(/giu, "__pine_na_fn(")
    .replace(/\bna\b/giu, "null")
    .replace(/\b__pine_na_fn\s*\(/gu, "na(")
    .replace(/\bbar_index\b/gu, "scope.__bar_index")
    .replace(/\bstrategy\.position_size\b/gu, "strategy.position_size")
    .replace(/\bstrategy\.position_avg_price\b/gu, "strategy.position_avg_price");
  translated = rewriteInlineSimpleTernaries(translated);
  return rewriteLogicalOperators(translated);
}

function rewriteInlineSimpleTernaries(expr) {
  let output = String(expr ?? "");
  const pattern = /\b([A-Za-z_]\w*)\s*\?\s*([^?:,()]+?)\s*:\s*([^,()]+)/gu;
  let previous = null;
  while (previous !== output) {
    previous = output;
    output = output.replace(pattern, "pineTernary($1, $2, $3)");
  }
  return output;
}

function rewriteLogicalOperators(expr) {
  const ternary = splitTopLevelTernary(expr);
  if (ternary) {
    return `pineTernary(${rewriteLogicalOperators(ternary.condition)}, () => (${rewriteLogicalOperators(ternary.whenTrue)}), () => (${rewriteLogicalOperators(ternary.whenFalse)}))`;
  }
  const orParts = splitTopLevelOperator(expr, "||");
  if (orParts.length > 1) return `pineOr(${orParts.map((part) => `() => (${rewriteLogicalOperators(part)})`).join(", ")})`;
  const andParts = splitTopLevelOperator(expr, "&&");
  if (andParts.length > 1) return `pineAnd(${andParts.map((part) => `() => (${rewriteLogicalOperators(part)})`).join(", ")})`;
  return expr;
}

function splitTopLevelTernary(expr) {
  const text = String(expr ?? "");
  let depth = 0;
  let quoted = false;
  let questionIndex = -1;
  let nestedTernary = 0;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char === "\"") quoted = !quoted;
    if (quoted) continue;
    if (char === "(" || char === "[" || char === "{") depth += 1;
    if (char === ")" || char === "]" || char === "}") depth -= 1;
    if (depth !== 0) continue;
    if (char === "?") {
      if (questionIndex === -1) questionIndex = index;
      else nestedTernary += 1;
      continue;
    }
    if (char === ":" && questionIndex !== -1) {
      if (nestedTernary > 0) {
        nestedTernary -= 1;
        continue;
      }
      return {
        condition: text.slice(0, questionIndex).trim(),
        whenTrue: text.slice(questionIndex + 1, index).trim(),
        whenFalse: text.slice(index + 1).trim(),
      };
    }
  }
  return null;
}

function splitTopLevelOperator(expr, operator) {
  const parts = [];
  let current = "";
  let depth = 0;
  let ternaryDepth = 0;
  let quoted = false;
  const text = String(expr ?? "");
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char === "\"") quoted = !quoted;
    if (!quoted) {
      if (char === "(" || char === "[" || char === "{") depth += 1;
      if (char === ")" || char === "]" || char === "}") depth -= 1;
      if (depth === 0 && char === "?") ternaryDepth += 1;
      if (depth === 0 && char === ":" && ternaryDepth > 0) ternaryDepth -= 1;
      if (depth === 0 && ternaryDepth === 0 && text.startsWith(operator, index)) {
        parts.push(current.trim());
        current = "";
        index += operator.length - 1;
        continue;
      }
    }
    current += char;
  }
  if (parts.length === 0) return [text];
  parts.push(current.trim());
  return parts;
}

function inputApi(params, currentInputName = () => null) {
  const pick = (fallback, title) => {
    const targetName = String(currentInputName() ?? "").toLowerCase();
    const targetKey = targetName.replace(/[^a-z0-9_]+/g, "");
    const byVariable = Object.entries(params).find(([name]) => {
      const normalized = name.toLowerCase();
      return normalized === targetName || normalized.replace(/[^a-z0-9_]+/g, "") === targetKey;
    });
    if (byVariable) return byVariable[1];
    const key = String(title ?? "").replace(/[^A-Za-z0-9_]+/g, "").toLowerCase();
    const found = Object.entries(params).find(([name]) => name.toLowerCase() === key || name.toLowerCase().replace(/[^a-z0-9_]+/g, "") === key);
    return found ? found[1] : fallback;
  };
  return {
    int: (value, title) => Number(pick(value, title)),
    float: (value, title) => Number(pick(value, title)),
    bool: (value, title) => Boolean(pick(value, title)),
    string: (value, title) => String(pick(value, title)),
    time: (value, title) => pick(value, title),
    source: (value) => value,
    session: (value, title) => String(pick(value, title)),
    timeframe: (value, title) => String(pick(value, title)),
  };
}

function seriesAccessor(values, index) {
  const target = {
    __pineSeries: true,
    values,
    index,
    valueOf() {
      return primitiveValue(values[index]);
    },
    toString() {
      return String(normalizeValue(values[index]));
    },
    [Symbol.toPrimitive]() {
      return primitiveValue(values[index]);
    },
  };
  return new Proxy(target, {
    get(obj, prop) {
      if (prop in obj) return obj[prop];
      if (/^\d+$/u.test(String(prop))) return seriesAccessor(values, index - Number(prop));
      return undefined;
    },
  });
}

function seriesValues(value, ctx) {
  if (value?.__pineSeries) return value.values;
  if (Array.isArray(value)) return value;
  return ctx.series.close.map((_, index) => (index <= ctx.index ? Number(value) : null));
}

function seriesIndex(value, ctx) {
  return value?.__pineSeries ? value.index : ctx.index;
}

function indicatorSeries(source, ctx, buildValues) {
  const values = seriesValues(source, ctx);
  return seriesAccessor(buildValues(values), seriesIndex(source, ctx));
}

function argumentAt(value, index) {
  return value?.__pineSeries ? seriesAccessor(value.values, index) : value;
}

function stochSeries(source, peak, valley, length, ctx) {
  const sourceValues = seriesValues(source, ctx);
  const peakValues = seriesValues(peak, ctx);
  const valleyValues = seriesValues(valley, ctx);
  const period = intValue(length);
  const values = sourceValues.map((_, index) => {
    const high = highest(peakValues, period, index);
    const low = lowest(valleyValues, period, index);
    const current = Number(sourceValues[index]);
    const range = high - low;
    return Number.isFinite(current) && Number.isFinite(range) && range !== 0
      ? ((current - low) / range) * 100
      : null;
  });
  return seriesAccessor(values, seriesIndex(source, ctx));
}

function positionalAndNamed(args) {
  const positional = [];
  const named = {};
  for (const arg of args) {
    const split = splitNamedArg(arg);
    if (split) named[split.name] = split.value;
    else positional.push(arg);
  }
  return { positional, named };
}

function splitNamedArg(arg) {
  let depth = 0;
  let quoted = false;
  const text = String(arg);
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char === "\"") quoted = !quoted;
    if (quoted) continue;
    if (char === "(" || char === "[" || char === "{") depth += 1;
    if (char === ")" || char === "]" || char === "}") depth -= 1;
    if (char === "=" && depth === 0 && text[index + 1] !== "=" && text[index - 1] !== "!" && text[index - 1] !== "<" && text[index - 1] !== ">") {
      return { name: text.slice(0, index).trim(), value: text.slice(index + 1).trim() };
    }
  }
  return null;
}

function parseCall(text, name) {
  const start = text.search(new RegExp(`\\b${escapeRegex(name)}\\s*\\(`, "iu"));
  if (start < 0) return null;
  const open = text.indexOf("(", start);
  let depth = 1;
  let quoted = false;
  for (let index = open + 1; index < text.length; index += 1) {
    const char = text[index];
    if (char === "\"") quoted = !quoted;
    if (quoted) continue;
    if (char === "(") depth += 1;
    if (char === ")") depth -= 1;
    if (depth === 0) return text.slice(open + 1, index);
  }
  return null;
}

function splitTopLevelArgs(source) {
  const args = [];
  let current = "";
  let depth = 0;
  let quoted = false;
  for (const char of String(source ?? "")) {
    if (char === "\"") quoted = !quoted;
    if (!quoted) {
      if (char === "(" || char === "[" || char === "{") depth += 1;
      if (char === ")" || char === "]" || char === "}") depth -= 1;
      if (char === "," && depth === 0) {
        args.push(current.trim());
        current = "";
        continue;
      }
    }
    current += char;
  }
  if (current.trim()) args.push(current.trim());
  return args;
}

function extractInputDefaults(source) {
  const out = {};
  for (const line of String(source ?? "").split(/\r?\n/u)) {
    const match = /^\s*(?:varip\s+|var\s+)?(?:(?:series|simple|const)\s+)?(?:(?:int|float|bool|string|color)\s+)?([A-Za-z_]\w*)\s*=\s*input(?:\.(\w+))?\s*\((.*)\)\s*$/iu.exec(line.trim());
    if (!match) continue;
    const kind = match[2] ?? "float";
    if (kind === "time") continue;
    const raw = inputDefaultArg(match[3]).trim().replace(/^"|"$/g, "");
    out[match[1]] = kind === "bool" ? raw.toLowerCase() === "true" : Number.isFinite(Number(raw)) ? Number(raw) : raw;
  }
  return out;
}

function inputDefaultArg(argsText) {
  const args = splitTopLevelArgs(argsText);
  const namedDefval = args.find((arg) => /^\s*defval\s*=/iu.test(arg));
  if (namedDefval) return namedDefval.replace(/^\s*defval\s*=\s*/iu, "");
  const firstValue = args.find((arg) => !/^\s*[A-Za-z_]\w*\s*=/u.test(arg));
  return firstValue ?? "";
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

function extractStrategyTitle(source) {
  return (
    /strategy\s*\(\s*"([^"]+)"/iu.exec(source)?.[1] ??
    /strategy\s*\([\s\S]*?\btitle\s*=\s*"([^"]+)"/iu.exec(source)?.[1] ??
    null
  );
}

function hmaSeries(values, length) {
  const safe = Math.max(1, Math.round(length));
  const half = Math.max(1, Math.floor(safe / 2));
  const root = Math.max(1, Math.round(Math.sqrt(safe)));
  const a = wmaSeries(values, half);
  const b = wmaSeries(values, safe);
  return wmaSeries(values.map((_, index) => Number.isFinite(a[index]) && Number.isFinite(b[index]) ? 2 * a[index] - b[index] : null), root);
}

function rmaSeries(values, length = 14) {
  const out = new Array(values.length).fill(null);
  let sum = 0;
  let count = 0;
  let previous = null;
  for (let index = 0; index < values.length; index += 1) {
    const rawValue = values[index];
    if (rawValue === null || rawValue === undefined) continue;
    const value = Number(rawValue);
    if (!Number.isFinite(value)) continue;
    if (previous === null) {
      sum += value;
      count += 1;
      if (count === length) {
        previous = sum / length;
        out[index] = previous;
      }
    } else {
      previous = (previous * (length - 1) + value) / length;
      out[index] = previous;
    }
  }
  return out;
}

function stdev(values, length, index, biased = true) {
  const result = variance(values, length, index, biased);
  return result === null ? null : Math.sqrt(result);
}

function trueRangeValue(ctx, handleNa = true) {
  const bar = ctx.bars[ctx.index];
  const previous = ctx.bars[ctx.index - 1];
  if (!previous) return handleNa ? bar.high - bar.low : null;
  return Math.max(
    bar.high - bar.low,
    Math.abs(bar.high - previous.close),
    Math.abs(bar.low - previous.close),
  );
}

function trueRangeSeries(ctx, handleNa = true) {
  return ctx.bars.map((_, index) => trueRangeValue({ ...ctx, index }, handleNa));
}

function pineEmaSeries(values, length) {
  const period = Math.max(1, intValue(length));
  const alpha = 2 / (period + 1);
  const out = new Array(values.length).fill(null);
  let seedSum = 0;
  let seedCount = 0;
  let previous = null;
  for (let index = 0; index < values.length; index += 1) {
    const rawValue = values[index];
    if (rawValue === null || rawValue === undefined) continue;
    const value = Number(rawValue);
    if (!Number.isFinite(value)) continue;
    if (previous === null) {
      seedSum += value;
      seedCount += 1;
      if (seedCount < period) continue;
      previous = seedSum / period;
    } else {
      previous = alpha * value + (1 - alpha) * previous;
    }
    out[index] = previous;
  }
  return out;
}

function stochValue(source, peak, valley, length, ctx) {
  const sourceValues = seriesValues(source, ctx);
  const peakValues = seriesValues(peak, ctx);
  const valleyValues = seriesValues(valley, ctx);
  const period = intValue(length);
  const index = seriesIndex(source, ctx);
  const high = highest(peakValues, period, index);
  const low = lowest(valleyValues, period, index);
  const current = Number(sourceValues[index]);
  const range = high - low;
  return Number.isFinite(current) && Number.isFinite(range) && range !== 0 ? ((current - low) / range) * 100 : null;
}

function dmiValue(ctx, length, smoothing) {
  const plusDm = new Array(ctx.bars.length).fill(null);
  const minusDm = new Array(ctx.bars.length).fill(null);
  const tr = new Array(ctx.bars.length).fill(0);
  if (ctx.bars.length > 0) tr[0] = ctx.bars[0].high - ctx.bars[0].low;
  for (let index = 1; index < ctx.bars.length; index += 1) {
    const current = ctx.bars[index];
    const previous = ctx.bars[index - 1];
    const upMove = current.high - previous.high;
    const downMove = previous.low - current.low;
    plusDm[index] = upMove > downMove && upMove > 0 ? upMove : 0;
    minusDm[index] = downMove > upMove && downMove > 0 ? downMove : 0;
    tr[index] = Math.max(
      current.high - current.low,
      Math.abs(current.high - previous.close),
      Math.abs(current.low - previous.close),
    );
  }
  const plusRma = rmaSeries(plusDm, length);
  const minusRma = rmaSeries(minusDm, length);
  const trRma = rmaSeries(tr, length);
  const plusDi = plusRma.map((value, index) => (trRma[index] ? (100 * value) / trRma[index] : null));
  const minusDi = minusRma.map((value, index) => (trRma[index] ? (100 * value) / trRma[index] : null));
  const dx = plusDi.map((plus, index) => {
    const minus = minusDi[index];
    const total = Number(plus) + Number(minus);
    return total > 0 ? (100 * Math.abs(Number(plus) - Number(minus))) / total : null;
  });
  const adx = rmaSeries(dx, smoothing);
  return [plusDi[ctx.index] ?? null, minusDi[ctx.index] ?? null, adx[ctx.index] ?? null];
}

function meanAbsoluteDeviation(values, length, index) {
  const window = finiteWindow(values, length, index);
  if (window.length < length) return null;
  const mean = window.reduce((sum, value) => sum + value, 0) / window.length;
  return window.reduce((sum, value) => sum + Math.abs(value - mean), 0) / window.length;
}

function variance(values, length, index, biased = true) {
  const window = finiteWindow(values, length, index);
  if (window.length < length) return null;
  const denominator = window.length - (biased ? 0 : 1);
  if (denominator <= 0) return null;
  const mean = window.reduce((sum, value) => sum + value, 0) / window.length;
  return window.reduce((sum, value) => sum + (value - mean) ** 2, 0) / denominator;
}

function linreg(values, length, index, offset = 0) {
  if (index - length + 1 < 0) return null;
  const window = values.slice(index - length + 1, index + 1);
  if (window.length < length || !window.every(Number.isFinite)) return null;
  const n = window.length;
  const meanX = (n - 1) / 2;
  const meanY = window.reduce((sum, value) => sum + value, 0) / n;
  let numerator = 0;
  let denominator = 0;
  for (let x = 0; x < n; x += 1) {
    numerator += (x - meanX) * (window[x] - meanY);
    denominator += (x - meanX) ** 2;
  }
  if (denominator === 0) return meanY;
  const slope = numerator / denominator;
  const intercept = meanY - slope * meanX;
  return intercept + slope * (n - 1 - offset);
}

function barsSince(conditionValues, index) {
  for (let cursor = index; cursor >= 0; cursor -= 1) {
    if (truthy(conditionValues[cursor])) return index - cursor;
  }
  return null;
}

function valueWhen(conditionValues, sourceValues, index, occurrence = 0) {
  let seen = 0;
  for (let cursor = index; cursor >= 0; cursor -= 1) {
    if (!truthy(conditionValues[cursor])) continue;
    if (seen === occurrence) return normalizeValue(sourceValues[cursor]);
    seen += 1;
  }
  return null;
}

function finiteWindow(values, length, index) {
  const window = [];
  for (let cursor = index; cursor >= 0 && window.length < length; cursor -= 1) {
    if (Number.isFinite(values[cursor])) window.push(values[cursor]);
  }
  return window.reverse();
}

function timeframeApi(value) {
  const raw = String(value ?? "").trim();
  const normalized = raw.toLowerCase();
  const parsed = parseTimeframe(normalized);
  return {
    period: raw || normalized,
    main_period: raw || normalized,
    multiplier: parsed.multiplier,
    isintraday: parsed.unit === "second" || parsed.unit === "minute" || parsed.unit === "hour",
    isdaily: parsed.unit === "day",
    isweekly: parsed.unit === "week",
  };
}

function nz(value, fallback = 0) {
  return isNaValue(value) ? fallback : normalizeValue(value);
}

function pineMathRound(value, precision = undefined) {
  const number = Number(primitiveValue(value));
  if (!Number.isFinite(number)) return null;
  if (precision === undefined || precision === null) return Math.round(number);
  const digits = Math.trunc(Number(primitiveValue(precision)));
  if (!Number.isFinite(digits)) return null;
  const scale = 10 ** digits;
  if (!Number.isFinite(scale) || scale === 0) return null;
  return normalizeFloatingResult(Math.round(number * scale) / scale);
}

function pineRoundToMintick(value, mintick) {
  const number = Number(primitiveValue(value));
  const tick = Number(primitiveValue(mintick));
  if (!Number.isFinite(number) || !Number.isFinite(tick) || tick <= 0) return null;
  return normalizeFloatingResult(Math.round(number / tick) * tick);
}

function normalizeFloatingResult(value) {
  return Number.isFinite(value) ? Number(value.toPrecision(15)) : null;
}

function isNaValue(value) {
  if (value?.__pineSeries) return isNaValue(value.valueOf());
  return value === undefined || value === null || (typeof value === "number" && Number.isNaN(value));
}

function parseTimeframe(value) {
  const normalized = String(value ?? "").trim().toLowerCase();
  if (!normalized) return { multiplier: 1, unit: "unknown" };
  if (/^\d+$/u.test(normalized)) return { multiplier: Number(normalized), unit: "minute" };
  const match = /^(\d+)?\s*(s|sec|second|seconds|m|min|mins|minute|minutes|h|hr|hrs|hour|hours|d|day|days|w|week|weeks|mo|mon|month|months)$/u.exec(normalized);
  if (!match) return { multiplier: Number.parseInt(normalized, 10) || 1, unit: "unknown" };
  const multiplier = Number(match[1] ?? 1);
  const unitToken = match[2];
  if (["s", "sec", "second", "seconds"].includes(unitToken)) return { multiplier, unit: "second" };
  if (["m", "min", "mins", "minute", "minutes"].includes(unitToken)) return { multiplier, unit: "minute" };
  if (["h", "hr", "hrs", "hour", "hours"].includes(unitToken)) return { multiplier, unit: "hour" };
  if (["d", "day", "days"].includes(unitToken)) return { multiplier, unit: "day" };
  if (["w", "week", "weeks"].includes(unitToken)) return { multiplier, unit: "week" };
  if (["mo", "mon", "month", "months"].includes(unitToken)) return { multiplier, unit: "month" };
  return { multiplier, unit: "unknown" };
}

function syminfoApi(ctx) {
  const tickerId = String(ctx.symbol ?? "");
  const [prefix, ticker] = tickerId.includes(":") ? tickerId.split(/:(.+)/u) : ["", tickerId];
  const inferred = inferSymbolCurrencies(ticker);
  return {
    mintick: Number.isFinite(Number(ctx.tickSize)) ? Number(ctx.tickSize) : 0.00000001,
    pointvalue: Number.isFinite(Number(ctx.pointValue)) ? Number(ctx.pointValue) : 1,
    ticker,
    tickerid: tickerId,
    prefix,
    currency: ctx.currency ?? inferred.currency,
    basecurrency: ctx.baseCurrency ?? inferred.basecurrency,
    current_contract: ctx.currentContract ?? tickerId,
    isin: ctx.isin ?? "",
    mincontract: Number.isFinite(Number(ctx.minContract ?? ctx.quantityStep)) ? Number(ctx.minContract ?? ctx.quantityStep) : 0,
    main_tickerid: ctx.mainTickerId ?? tickerId,
  };
}

function inferSymbolCurrencies(symbol) {
  const clean = String(symbol ?? "").toUpperCase().replace(/[^A-Z0-9]/gu, "");
  const quotes = ["USDT", "USDC", "BUSD", "USD", "BTC", "ETH", "EUR", "INR", "JPY", "GBP"];
  const quote = quotes.find((candidate) => clean.endsWith(candidate));
  if (!quote || clean.length <= quote.length) return { basecurrency: "", currency: "" };
  return { basecurrency: clean.slice(0, -quote.length), currency: quote };
}

function datePartSeries(times, part) {
  return times.map((value) => {
    const date = new Date(value);
    if (!Number.isFinite(date.getTime())) return null;
    if (part === "year") return date.getUTCFullYear();
    if (part === "month") return date.getUTCMonth() + 1;
    if (part === "dayofmonth") return date.getUTCDate();
    if (part === "dayofweek") return date.getUTCDay() + 1;
    if (part === "hour") return date.getUTCHours();
    if (part === "minute") return date.getUTCMinutes();
    return null;
  });
}

function normalizeValue(value) {
  if (value?.__pineSeries) return normalizeValue(value.valueOf());
  if (value === undefined || value === null || Number.isNaN(value)) return null;
  return value;
}

function truthy(value) {
  if (value === null || value === undefined) return false;
  if (typeof value === "boolean") return value;
  const number = Number(value);
  return Number.isFinite(number) ? number !== 0 : Boolean(value);
}

function intValue(value) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(1, Math.round(number)) : 1;
}

function numericOrUndefined(value) {
  if (value === null || value === undefined) return undefined;
  const number = Number(value);
  return Number.isFinite(number) ? number : undefined;
}

function primitiveValue(value) {
  const normalized = normalizeValue(value);
  if (normalized === null) return Number.NaN;
  return normalized;
}

function stringValue(value) {
  if (value === null || value === undefined) return "";
  return String(value);
}

function pineCloseReason(comment, fallback = "signal_change") {
  const text = String(comment ?? "").trim();
  if (!text) return fallback;
  const normalized = text.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  return normalized || fallback;
}

function timestamp(...args) {
  if (args.length === 1 && typeof args[0] === "string") {
    const parsed = new Date(args[0]).getTime();
    return Number.isFinite(parsed) ? parsed : null;
  }
  const [year, month = 1, day = 1, hour = 0, minute = 0] = args.map(Number);
  if (![year, month, day, hour, minute].every(Number.isFinite)) return null;
  return Date.UTC(year, month - 1, day, hour, minute);
}

function unwrapParens(value) {
  const text = String(value ?? "").trim();
  return text.startsWith("(") && text.endsWith(")") ? text.slice(1, -1).trim() : text;
}

function leadingSpaces(value) {
  return /^ */u.exec(value)?.[0].length ?? 0;
}

function parenDelta(value) {
  let depth = 0;
  let quoted = false;
  for (const char of String(value ?? "")) {
    if (char === "\"") quoted = !quoted;
    if (quoted) continue;
    if (char === "(") depth += 1;
    if (char === ")") depth -= 1;
  }
  return depth;
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
