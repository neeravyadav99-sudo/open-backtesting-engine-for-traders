import { atrSeries, crossover, crossunder, emaSeries, highest, lowest, rsiSeries, sma, wmaSeries } from "./indicators.mjs";

import { createGenericPineStrategy } from "./genericPineStrategy.mjs";

export const LATEST_SUPPORTED_PINE_VERSION = 6;

export function createStrategy(name, params = {}, pineSource = "") {
  const normalized = name.toLowerCase();
  if (normalized === "preset:gaussian-channel" || normalized === "gaussian-channel") {
    const analysis = analyzePine(pineSource);
    return gaussianChannelStrategy({
      title: analysis.strategyTitle,
      poles: analysis.poles,
      samplingPeriod: analysis.samplingPeriod,
      trMult: analysis.trMult,
      modeLag: analysis.modeLag,
      modeFast: analysis.modeFast,
      stopPct: analysis.stopPct,
      takePct: analysis.takePct,
      stochLevel: analysis.stochLevel,
      ...params,
    });
  }
  if (
    normalized === "preset:gaussian-channel-1h-ls-v1" ||
    normalized === "gaussian-channel-1h-ls-v1" ||
    normalized === "gaussian channel 1h ls v1"
  ) {
    return gaussianChannel1hLongShortStrategy(params);
  }
  if (
    normalized === "preset:gaussian-channel-daily-ls-v1" ||
    normalized === "gaussian-channel-daily-ls-v1" ||
    normalized === "gaussian channel daily ls v1"
  ) {
    return gaussianChannel1hLongShortStrategy({
      title: "Gaussian Channel Daily Long Short V1",
      maxHoldBars: 90,
      cooldownBars: 2,
      ...params,
    });
  }
  if (
    normalized === "preset:gaussian-channel-asym-ls-v1" ||
    normalized === "gaussian-channel-asym-ls-v1" ||
    normalized === "gaussian channel asym ls v1"
  ) {
    return gaussianChannelAsymLongShortStrategy(params);
  }
  if (
    normalized === "preset:alt-pump-fade-short" ||
    normalized === "alt-pump-fade-short" ||
    normalized === "pump-fade-short"
  ) {
    return altPumpFadeShortStrategy(params);
  }
  if (
    normalized === "preset:metal-trend-flow" ||
    normalized === "metal-trend-flow" ||
    normalized === "metal trend flow"
  ) {
    return metalTrendFlowStrategy(params);
  }
  if (
    normalized === "preset:metal-flow-breaker" ||
    normalized === "metal-flow-breaker" ||
    normalized === "metal flow breaker"
  ) {
    return metalFlowBreakerStrategy(params);
  }
  if (
    normalized === "preset:hull-suite" ||
    normalized === "hull-suite" ||
    normalized === "hull suite"
  ) {
    return hullSuiteStrategy(params);
  }
  if (
    normalized === "preset:intraday-crypto-trend-runner-v1" ||
    normalized === "intraday-crypto-trend-runner-v1" ||
    normalized === "intraday crypto trend runner v1"
  ) {
    return intradayCryptoTrendRunnerV1Strategy(params);
  }
  if (normalized === "pine:auto" || normalized === "pine") {
    return pineAutoStrategy(pineSource, params);
  }
  throw new Error(
    `Unknown strategy "${name}". Try preset:hull-suite, preset:metal-trend-flow, preset:intraday-crypto-trend-runner-v1, preset:gaussian-channel-asym-ls-v1, preset:gaussian-channel-1h-ls-v1, preset:gaussian-channel, or pine:auto.`,
  );
}

export function intradayCryptoTrendRunnerV1Strategy(params = {}) {
  const p = {
    title: params.title || "Intraday Crypto Trend Runner V1",
    longEntryId: params.longEntryId || "ICTR Long",
    shortEntryId: params.shortEntryId || "ICTR Short",
    riskExitId: params.riskExitId || "ICTR Risk",
    fastEmaLen: numberParam(params.fastEmaLen, 13),
    slowEmaLen: numberParam(params.slowEmaLen, 34),
    hmaLen: numberParam(params.hmaLen, 34),
    zLen: numberParam(params.zLen, 72),
    maxAbsZ: numberParam(params.maxAbsZ, 2.8),
    breakoutLookback: numberParam(params.breakoutLookback, 10),
    pullbackAtr: numberParam(params.pullbackAtr, 0.65),
    signalGap: numberParam(params.signalGap, 3),
    dmiLength: numberParam(params.dmiLength, 10),
    dmiSmoothing: numberParam(params.dmiSmoothing, 10),
    minAdx: numberParam(params.minAdx, 14),
    atrLength: numberParam(params.atrLength, 14),
    minAtrPct: numberParam(params.minAtrPct, 0.25),
    maxAtrPct: numberParam(params.maxAtrPct, 9),
    stopAtr: numberParam(params.stopAtr, 1.25),
    minStopPct: numberParam(params.minStopPct, 0.25),
    maxStopPct: numberParam(params.maxStopPct, 5.5),
    breakEvenR: numberParam(params.breakEvenR, 0.8),
    breakEvenOffsetPct: numberParam(params.breakEvenOffsetPct, 0.02),
    trailAfterR: numberParam(params.trailAfterR, 1.15),
    trailAtr: numberParam(params.trailAtr, 1.9),
    maxHoldBars: numberParam(params.maxHoldBars, 36),
    cooldownBars: numberParam(params.cooldownBars, 2),
    qtyPct: numberParam(params.qtyPct, 100),
    triggerMode: String(params.triggerMode ?? "either").toLowerCase(),
    useHtfFilter: boolParam(params.useHtfFilter, false),
    htfFastLen: numberParam(params.htfFastLen, 8),
    htfSlowLen: numberParam(params.htfSlowLen, 21),
    useDailyRegime: boolParam(params.useDailyRegime, false),
    dailyEmaLen: numberParam(params.dailyEmaLen, 20),
    allowLong: boolParam(params.allowLong, true),
    allowShort: boolParam(params.allowShort, true),
    startDate: params.startDate ?? "2017-01-01T00:00:00Z",
    endDate: params.endDate ?? "2030-12-31T23:59:59Z",
  };

  let fastEma = [];
  let slowEma = [];
  let hmaValues = [];
  let atr = [];
  let dmi = null;
  let zScores = [];
  let htfFast = [];
  let htfSlow = [];
  let dailyEma = [];
  let lastSignalIndex = -100000;
  let entryIndex = null;
  let entryRisk = null;
  let highWater = null;
  let lowWater = null;
  let activeSide = null;
  let entryNetProfit = 0;
  let cooldownUntil = -1;

  return {
    name: p.title,
    params: p,
    onBar(ctx) {
      if (ctx.index === 0) {
        fastEma = emaSeries(ctx.series.close, p.fastEmaLen);
        slowEma = emaSeries(ctx.series.close, p.slowEmaLen);
        hmaValues = hullSuiteSeries(ctx.series.close, p.hmaLen, "Hma");
        atr = atrSeries(ctx.bars, p.atrLength);
        dmi = pineDmiSeries(ctx.bars, p.dmiLength, p.dmiSmoothing);
        zScores = zScoreDistanceSeries(ctx.series.close, hmaValues, p.zLen);
        htfFast = confirmedHtfEmaSeries(ctx.bars, 4, p.htfFastLen);
        htfSlow = confirmedHtfEmaSeries(ctx.bars, 4, p.htfSlowLen);
        dailyEma = confirmedHtfEmaSeries(ctx.bars, 24, p.dailyEmaLen);
      }

      const i = ctx.index;
      const now = new Date(ctx.bar.timestamp).getTime();
      const timeOk = now >= new Date(p.startDate).getTime() && now <= new Date(p.endDate).getTime();
      const currentAtr = atr[i];
      const currentFast = fastEma[i];
      const currentSlow = slowEma[i];
      const currentHma = hmaValues[i];
      const previousHma = hmaValues[i - 1];
      const plusDi = dmi?.plus?.[i];
      const minusDi = dmi?.minus?.[i];
      const currentAdx = dmi?.adx?.[i];
      const warmup = Math.max(
        p.slowEmaLen,
        p.hmaLen,
        p.zLen,
        p.breakoutLookback,
        p.atrLength,
        p.dmiLength + p.dmiSmoothing,
        p.useHtfFilter ? p.htfSlowLen * 4 + 4 : 0,
        p.useDailyRegime ? p.dailyEmaLen * 24 + 24 : 0,
      );

      if (ctx.position.size === 0 && activeSide !== null) {
        if (ctx.netProfit < entryNetProfit && p.cooldownBars > 0) cooldownUntil = i + p.cooldownBars;
        activeSide = null;
        entryIndex = null;
        entryRisk = null;
        highWater = null;
        lowWater = null;
      }

      if (![currentAtr, currentFast, currentSlow, currentHma, previousHma, plusDi, minusDi, currentAdx].every(Number.isFinite) || i < warmup) {
        return;
      }

      if (ctx.position.size !== 0) {
        manageIntradayRunnerPosition(ctx, p, {
          index: i,
          currentAtr,
          currentFast,
          currentHma,
          entryIndex,
          entryRisk,
          highWater,
          lowWater,
        });
        if (ctx.position.size > 0) highWater = Math.max(highWater ?? ctx.bar.high, ctx.bar.high);
        if (ctx.position.size < 0) lowWater = Math.min(lowWater ?? ctx.bar.low, ctx.bar.low);
        return;
      }

      if (!timeOk || i < cooldownUntil || i - lastSignalIndex < p.signalGap) return;

      const atrPct = ctx.bar.close > 0 ? (currentAtr / ctx.bar.close) * 100 : 0;
      const volatilityOk = atrPct >= p.minAtrPct && atrPct <= p.maxAtrPct;
      const zScore = Number.isFinite(zScores[i]) ? zScores[i] : 0;
      const extensionOk = Math.abs(zScore) <= p.maxAbsZ;
      const htfLongOk = !p.useHtfFilter || (Number.isFinite(htfFast[i]) && Number.isFinite(htfSlow[i]) && htfFast[i] > htfSlow[i]);
      const htfShortOk = !p.useHtfFilter || (Number.isFinite(htfFast[i]) && Number.isFinite(htfSlow[i]) && htfFast[i] < htfSlow[i]);
      const dailyLongOk = !p.useDailyRegime || (Number.isFinite(dailyEma[i]) && ctx.bar.close > dailyEma[i]);
      const dailyShortOk = !p.useDailyRegime || (Number.isFinite(dailyEma[i]) && ctx.bar.close < dailyEma[i]);
      const priorHigh = highest(ctx.series.high, p.breakoutLookback, i - 1);
      const priorLow = lowest(ctx.series.low, p.breakoutLookback, i - 1);
      const breakoutLong = Number.isFinite(priorHigh) && ctx.bar.close > priorHigh;
      const breakoutShort = Number.isFinite(priorLow) && ctx.bar.close < priorLow;
      const pullbackLong = ctx.bar.low <= currentHma + currentAtr * p.pullbackAtr && ctx.bar.close > currentHma && ctx.bar.close > currentFast;
      const pullbackShort = ctx.bar.high >= currentHma - currentAtr * p.pullbackAtr && ctx.bar.close < currentHma && ctx.bar.close < currentFast;
      const turnLong = crossover(fastEma, slowEma, i) || (currentHma > previousHma && hmaValues[i - 1] <= hmaValues[i - 2]);
      const turnShort = crossunder(fastEma, slowEma, i) || (currentHma < previousHma && hmaValues[i - 1] >= hmaValues[i - 2]);
      const trendLong = currentFast > currentSlow && currentHma > previousHma && plusDi > minusDi && currentAdx >= p.minAdx;
      const trendShort = currentFast < currentSlow && currentHma < previousHma && minusDi > plusDi && currentAdx >= p.minAdx;
      const triggerLong = intradayTriggerOk(p.triggerMode, breakoutLong, pullbackLong, turnLong);
      const triggerShort = intradayTriggerOk(p.triggerMode, breakoutShort, pullbackShort, turnShort);
      const riskDistance = intradayRiskDistance(ctx.bar.close, currentAtr, p);
      const riskOk = Number.isFinite(riskDistance) && riskDistance > 0;

      const longSignal = p.allowLong && riskOk && volatilityOk && extensionOk && htfLongOk && dailyLongOk && trendLong && triggerLong;
      const shortSignal = p.allowShort && riskOk && volatilityOk && extensionOk && htfShortOk && dailyShortOk && trendShort && triggerShort;

      if (longSignal || shortSignal) {
        const side = longSignal ? "long" : "short";
        lastSignalIndex = i;
        entryIndex = i;
        entryRisk = riskDistance;
        highWater = ctx.bar.high;
        lowWater = ctx.bar.low;
        activeSide = side;
        entryNetProfit = ctx.netProfit;
        ctx.orders.entry(side === "long" ? p.longEntryId : p.shortEntryId, side, { qtyPct: p.qtyPct });
      }
    },
  };
}

export function hullSuiteStrategy(params = {}) {
  const p = {
    modeSwitch: String(params.modeSwitch ?? params.mode ?? "Hma"),
    length: numberParam(params.length, 55),
    direction: String(params.direction ?? params.strategyDirection ?? "long").toLowerCase(),
    startDate: params.startDate ?? "2016-01-01T00:00:00Z",
    endDate: params.endDate ?? "2030-12-30T00:00:00Z",
    qtyPct: numberParam(params.qtyPct, 100),
  };
  let hull = [];

  return {
    name: "Hull Suite Strategy",
    params: p,
    onBar(ctx) {
      if (ctx.index === 0) {
        hull = hullSuiteSeries(ctx.series.close, p.length, p.modeSwitch);
      }
      const current = hull[ctx.index];
      const shifted = hull[ctx.index - 2];
      if (![current, shifted].every(Number.isFinite)) return;

      const now = new Date(ctx.bar.timestamp).getTime();
      const inDateRange = now >= new Date(p.startDate).getTime() && now <= new Date(p.endDate).getTime();
      if (!inDateRange) return;

      const bullish = current > shifted;
      const bearish = current < shifted;
      const allowLong = p.direction === "all" || p.direction === "long";
      const allowShort = p.direction === "all" || p.direction === "short";

      if (bullish && allowLong && ctx.position.size <= 0) {
        if (ctx.position.size < 0) ctx.orders.close(ctx.position.entryId, { reason: "hull_flip" });
        ctx.orders.entry("buy", "long", { qtyPct: p.qtyPct });
      }
      if (bearish && allowShort && ctx.position.size >= 0) {
        if (ctx.position.size > 0) ctx.orders.close(ctx.position.entryId, { reason: "hull_flip" });
        ctx.orders.entry("sell", "short", { qtyPct: p.qtyPct });
      }
      if (bearish && !allowShort && ctx.position.size > 0) {
        ctx.orders.close(ctx.position.entryId, { reason: "hull_flip" });
      }
      if (bullish && !allowLong && ctx.position.size < 0) {
        ctx.orders.close(ctx.position.entryId, { reason: "hull_flip" });
      }
    },
  };
}

export function altPumpFadeShortStrategy(params = {}) {
  const p = {
    pumpLookback: numberParam(params.pumpLookback, 21),
    minPumpPct: numberParam(params.minPumpPct, 45),
    setupTtlBars: numberParam(params.setupTtlBars, 8),
    breakdownLookback: numberParam(params.breakdownLookback, 5),
    emaFast: numberParam(params.emaFast, 10),
    emaTrend: numberParam(params.emaTrend, 50),
    rsiLength: numberParam(params.rsiLength, 14),
    rsiOverbought: numberParam(params.rsiOverbought, 70),
    rsiTrigger: numberParam(params.rsiTrigger, 55),
    atrLength: numberParam(params.atrLength, 14),
    stopAtrMult: numberParam(params.stopAtrMult, 2.4),
    takeAtrMult: numberParam(params.takeAtrMult, 3.6),
    maxHoldBars: numberParam(params.maxHoldBars, 18),
    qtyPct: numberParam(params.qtyPct, 75),
    minAtrPct: numberParam(params.minAtrPct, 1.5),
    requireBelowTrend: boolParam(params.requireBelowTrend, false),
  };

  let fastEma = [];
  let trendEma = [];
  let rsi = [];
  let atr = [];
  let setupExpiresAt = -1;
  let shortEntryIndex = null;
  let entryAtr = null;

  return {
    name: "Alt Pump Fade Short",
    params: p,
    onBar(ctx) {
      if (ctx.index === 0) {
        fastEma = emaSeries(ctx.series.close, p.emaFast);
        trendEma = emaSeries(ctx.series.close, p.emaTrend);
        rsi = rsiSeries(ctx.series.close, p.rsiLength);
        atr = atrSeries(ctx.bars, p.atrLength);
      }

      const warmup = Math.max(p.pumpLookback, p.emaTrend, p.rsiLength, p.atrLength, p.breakdownLookback) + 2;
      if (ctx.index < warmup) return;

      if (ctx.position.size === 0 && shortEntryIndex !== ctx.index) {
        shortEntryIndex = null;
        entryAtr = null;
      }

      const currentAtr = atr[ctx.index];
      const currentFast = fastEma[ctx.index];
      const currentTrend = trendEma[ctx.index];
      const currentRsi = rsi[ctx.index];
      if (![currentAtr, currentFast, currentTrend, currentRsi].every(Number.isFinite)) return;

      const recentLow = lowest(ctx.series.low, p.pumpLookback, ctx.index - 1);
      const recentHigh = highest(ctx.series.high, p.pumpLookback, ctx.index - 1);
      const pumpPct = recentLow > 0 ? ((recentHigh - recentLow) / recentLow) * 100 : 0;
      const wasOverbought = highest(rsi, p.pumpLookback, ctx.index - 1) >= p.rsiOverbought;
      const wasExtended = recentHigh > currentTrend * (1 + p.minAtrPct / 100);

      if (pumpPct >= p.minPumpPct && (wasOverbought || wasExtended)) {
        setupExpiresAt = Math.max(setupExpiresAt, ctx.index + p.setupTtlBars);
      }

      const previousSupport = lowest(ctx.series.low, p.breakdownLookback, ctx.index - 1);
      const breaksSupport = ctx.bar.close < previousSupport;
      const losesFastEma = crossunder(ctx.series.close, fastEma, ctx.index) || ctx.bar.close < currentFast;
      const rsiRollsOver =
        currentRsi < p.rsiTrigger ||
        (Number.isFinite(rsi[ctx.index - 1]) && rsi[ctx.index - 1] >= p.rsiTrigger && currentRsi < p.rsiTrigger);
      const volatilityOk = (currentAtr / ctx.bar.close) * 100 >= p.minAtrPct;
      const trendOk = !p.requireBelowTrend || ctx.bar.close < currentTrend;
      const setupActive = ctx.index <= setupExpiresAt;

      if (
        ctx.position.size === 0 &&
        setupActive &&
        breaksSupport &&
        losesFastEma &&
        rsiRollsOver &&
        volatilityOk &&
        trendOk
      ) {
        shortEntryIndex = ctx.index;
        entryAtr = currentAtr;
        setupExpiresAt = -1;
        ctx.orders.entry("SHORT", "short", { qtyPct: p.qtyPct });
      }

      if (ctx.position.size < 0 && ctx.position.entryId) {
        const barsHeld = shortEntryIndex === null ? 0 : ctx.index - shortEntryIndex;
        const exitOnRecovery = crossover(ctx.series.close, fastEma, ctx.index) && currentRsi > 50;
        if (p.maxHoldBars > 0 && barsHeld >= p.maxHoldBars) {
          ctx.orders.close(ctx.position.entryId, { reason: "time_exit" });
        } else if (exitOnRecovery) {
          ctx.orders.close(ctx.position.entryId, { reason: "signal_change" });
        }

        const riskAtr = entryAtr ?? currentAtr;
        ctx.orders.exit("SHORT_RISK", ctx.position.entryId, {
          stopPrice: ctx.position.averagePrice + riskAtr * p.stopAtrMult,
          limitPrice: Math.max(0.00000001, ctx.position.averagePrice - riskAtr * p.takeAtrMult),
        });
      }
    },
  };
}

export function metalFlowBreakerStrategy(params = {}) {
  let delegate = null;
  return {
    name: "Metal Flow Breaker Gold Silver V1",
    params,
    onBar(ctx) {
      if (delegate === null) {
        delegate = metalTrendFlowStrategy(metalFlowBreakerParams(ctx.symbol, params));
      }
      delegate.onBar(ctx);
    },
  };
}

function metalFlowBreakerParams(symbol = "", overrides = {}) {
  const upper = String(symbol ?? "").toUpperCase();
  const ticker = upper.includes(":") ? upper.split(":").at(-1) : upper;
  const profile = String(overrides.profile ?? "Auto");
  const isSilverTicker =
    ticker.includes("XAG") ||
    ticker.includes("SILVER") ||
    ticker.includes("SI1") ||
    ticker === "SI";
  const useSilver = profile === "Silver" || (profile === "Auto" && isSilverTicker);
  return {
    title: "Metal Flow Breaker Gold Silver V1",
    entryId: "MFB Long",
    riskExitId: "MFB Risk",
    hmaLen: useSilver ? 34 : 50,
    zLen: 100,
    maxAbsZ: useSilver ? 2.2 : 5.0,
    offsetMult: useSilver ? 0.2 : 0.5,
    signalGap: 8,
    dmiLength: useSilver ? 7 : 10,
    dmiSmoothing: useSilver ? 10 : 21,
    minAdx: 14,
    regimeEmaLen: useSilver ? 34 : 50,
    atrLength: useSilver ? 34 : 14,
    stopAtr: useSilver ? 2.2 : 2.6,
    maxStopPct: useSilver ? 5.0 : 7.0,
    minStopPct: useSilver ? 0.2 : 0.8,
    targetR: useSilver ? 0.0 : 4.0,
    breakEvenR: useSilver ? 0.0 : 1.5,
    trailAfterR: useSilver ? 1.0 : 2.0,
    trailAtr: 3.0,
    maxHoldBars: useSilver ? 60 : 0,
    startDate: "2018-01-01T00:00:00Z",
    endDate: "2026-05-21T23:59:00Z",
    ...overrides,
  };
}

function manageIntradayRunnerPosition(ctx, p, state) {
  const { index, currentAtr, currentFast, currentHma } = state;
  const entry = ctx.position.averagePrice;
  if (!Number.isFinite(entry) || !Number.isFinite(currentAtr) || !Number.isFinite(state.entryRisk)) return;
  const barsHeld = state.entryIndex === null ? 0 : index - state.entryIndex;
  const isLong = ctx.position.size > 0;
  const highWater = Math.max(state.highWater ?? ctx.bar.high, ctx.bar.high);
  const lowWater = Math.min(state.lowWater ?? ctx.bar.low, ctx.bar.low);
  const favorableMove = isLong ? highWater - entry : entry - lowWater;
  const rawStop = isLong ? entry - state.entryRisk : entry + state.entryRisk;
  const breakEvenActive = p.breakEvenR > 0 && favorableMove >= state.entryRisk * p.breakEvenR;
  const breakEvenStop = entry * (isLong ? 1 + p.breakEvenOffsetPct / 100 : 1 - p.breakEvenOffsetPct / 100);
  const trailActive = p.trailAfterR > 0 && favorableMove >= state.entryRisk * p.trailAfterR;
  const trailStop = isLong ? highWater - currentAtr * p.trailAtr : lowWater + currentAtr * p.trailAtr;
  const stopPrice = boundIntradayStopToClose(
    isLong
      ? Math.max(rawStop, breakEvenActive ? breakEvenStop : rawStop, trailActive ? trailStop : rawStop)
      : Math.min(rawStop, breakEvenActive ? breakEvenStop : rawStop, trailActive ? trailStop : rawStop),
    isLong,
    ctx.bar.close,
  );
  ctx.orders.exit(p.riskExitId, ctx.position.entryId, { stopPrice });

  const invalidLong = isLong && ctx.bar.close < currentFast && ctx.bar.close < currentHma;
  const invalidShort = !isLong && ctx.bar.close > currentFast && ctx.bar.close > currentHma;
  if ((invalidLong || invalidShort) && barsHeld >= 1) {
    ctx.orders.close(ctx.position.entryId, { reason: "signal_invalidation" });
    return;
  }
  if (p.maxHoldBars > 0 && barsHeld >= p.maxHoldBars) {
    ctx.orders.close(ctx.position.entryId, { reason: "time_exit" });
  }
}

function intradayTriggerOk(mode, breakout, pullback, turn) {
  if (mode === "breakout") return breakout;
  if (mode === "pullback") return pullback;
  if (mode === "turn") return turn;
  if (mode === "breakout_or_turn") return breakout || turn;
  if (mode === "pullback_or_turn") return pullback || turn;
  return breakout || pullback || turn;
}

function intradayRiskDistance(close, atr, p) {
  if (![close, atr].every(Number.isFinite) || close <= 0 || atr <= 0) return null;
  const raw = atr * p.stopAtr;
  const min = close * (p.minStopPct / 100);
  const max = close * (p.maxStopPct / 100);
  return Math.min(Math.max(raw, min), max);
}

function boundIntradayStopToClose(stopPrice, isLong, close) {
  if (![stopPrice, close].every(Number.isFinite) || close <= 0) return stopPrice;
  return isLong ? Math.min(stopPrice, close * 0.999999) : Math.max(stopPrice, close * 1.000001);
}

function confirmedHtfEmaSeries(bars, hours, length) {
  const out = new Array(bars.length).fill(null);
  const periodMs = Math.max(1, Math.round(hours)) * 3_600_000;
  const groups = [];
  let currentKey = null;
  for (let i = 0; i < bars.length; i += 1) {
    const time = new Date(bars[i].timestamp).getTime();
    if (!Number.isFinite(time)) continue;
    const key = Math.floor(time / periodMs);
    if (key !== currentKey) {
      groups.push({ key, endIndex: i, close: bars[i].close });
      currentKey = key;
    }
    const group = groups.at(-1);
    group.endIndex = i;
    group.close = bars[i].close;
  }
  const ema = emaSeries(groups.map((group) => group.close), Math.max(1, Math.round(length)));
  let groupCursor = 0;
  for (let i = 0; i < bars.length; i += 1) {
    while (groupCursor < groups.length && i > groups[groupCursor].endIndex) groupCursor += 1;
    const completedIndex = groupCursor - 1;
    out[i] = completedIndex >= 0 ? ema[completedIndex] : null;
  }
  return out;
}
export function metalTrendFlowStrategy(params = {}) {
  const p = {
    title: params.title || "Metal Trend Flow",
    entryId: params.entryId || "MTF Long",
    riskExitId: params.riskExitId || "MTF Risk",
    hmaLen: numberParam(params.hmaLen, 72),
    zLen: numberParam(params.zLen, 50),
    maxAbsZ: numberParam(params.maxAbsZ, 2.2),
    offsetMult: numberParam(params.offsetMult, 1.0),
    signalGap: numberParam(params.signalGap, 5),
    dmiLength: numberParam(params.dmiLength, 10),
    dmiSmoothing: numberParam(params.dmiSmoothing, 14),
    minAdx: numberParam(params.minAdx, 8.0),
    regimeEmaLen: numberParam(params.regimeEmaLen, 50),
    atrLength: numberParam(params.atrLength, 14),
    stopAtr: numberParam(params.stopAtr, 2.6),
    maxStopPct: numberParam(params.maxStopPct, 5.0),
    minStopPct: numberParam(params.minStopPct, 0.2),
    targetR: numberParam(params.targetR, 0.0),
    breakEvenR: numberParam(params.breakEvenR, 1.0),
    trailAfterR: numberParam(params.trailAfterR, 3.0),
    trailAtr: numberParam(params.trailAtr, 2.0),
    maxHoldBars: numberParam(params.maxHoldBars, 240),
    qtyPct: numberParam(params.qtyPct, 100),
    startDate: params.startDate ?? "2017-11-14T00:00:00Z",
    endDate: params.endDate ?? "2026-05-17T23:59:00Z",
  };

  let hmaValues = [];
  let zScores = [];
  let distanceValues = [];
  let distanceMeans = [];
  let distanceDevs = [];
  let regime = [];
  let atr = [];
  let dmi = null;
  let lastSignalIndex = -100000;
  let entryIndex = null;
  let entryRisk = null;
  let highWater = null;

  return {
    name: p.title,
    params: p,
    onBar(ctx) {
      if (ctx.index === 0) {
        hmaValues = metalTrendHmaSeries(ctx.series.close, p.hmaLen);
        regime = emaSeries(ctx.series.close, p.regimeEmaLen);
        atr = pineRmaSeries(trueRangeSeries(ctx.bars), p.atrLength);
        dmi = pineDmiSeries(ctx.bars, p.dmiLength, p.dmiSmoothing);
        distanceValues = ctx.series.close.map((close, index) =>
          Number.isFinite(hmaValues[index]) ? close - hmaValues[index] : null,
        );
        distanceMeans = distanceValues.map((_, index) => smaFinite(distanceValues, p.zLen, index));
        distanceDevs = distanceValues.map((_, index) => stdevFinite(distanceValues, p.zLen, index));
        zScores = distanceValues.map((value, index) => {
          if (!Number.isFinite(value)) return 0;
          const mean = distanceMeans[index];
          const dev = distanceDevs[index];
          return dev > 0 && Number.isFinite(mean) ? (value - mean) / dev : 0;
        });
      }

      const i = ctx.index;
      const orderCreated = [];
      const pushDebug = (extra = {}) => {
        if (!Array.isArray(params.__debugRows)) return;
        params.__debugRows.push({
          bar_index: i,
          time: ctx.bar.timestamp,
          open: ctx.bar.open,
          high: ctx.bar.high,
          low: ctx.bar.low,
          close: ctx.bar.close,
          hmaValue: finiteOrNull(currentHma),
          atrValue: finiteOrNull(currentAtr),
          regimeEma: finiteOrNull(currentRegime),
          diPlus: finiteOrNull(plusDi),
          diMinus: finiteOrNull(minusDi),
          adxValue: finiteOrNull(currentAdx),
          distance: finiteOrNull(distanceValues[i]),
          distanceMean: finiteOrNull(distanceMeans[i]),
          distanceDev: finiteOrNull(distanceDevs[i]),
          zScore: finiteOrNull(zScores[i]),
          position_size_before_calculation: ctx.position.size,
          entryBar: entryIndex,
          entryRisk,
          highWater,
          order_created: orderCreated.join("|"),
          ...extra,
        });
      };
      const now = new Date(ctx.bar.timestamp).getTime();
      const timeOk = now >= new Date(p.startDate).getTime() && now <= new Date(p.endDate).getTime();

      const currentHma = hmaValues[i];
      const previousHma = hmaValues[i - 1];
      const currentAtr = atr[i];
      const currentRegime = regime[i];
      const plusDi = dmi.plus[i];
      const minusDi = dmi.minus[i];
      const currentAdx = dmi.adx[i];
      const zScore = Number.isFinite(zScores[i]) ? zScores[i] : 0;
      const notOverextended = Math.abs(zScore) <= p.maxAbsZ;
      if (![currentHma, previousHma, currentAtr, currentRegime, plusDi, minusDi, currentAdx].every(Number.isFinite)) {
        pushDebug({
          notOverextended,
          pullbackLong: false,
          dmiBull: false,
          regimeBull: Number.isFinite(currentRegime) ? ctx.bar.close > currentRegime : false,
          canTrigger: i - lastSignalIndex >= p.signalGap,
          riskDistance: null,
          riskPct: null,
          riskOk: null,
          longSignal: false,
          stopPrice: null,
          limitPrice: null,
          barsHeld: null,
          timeExit: false,
          order_fill_time: "",
          order_fill_price: "",
          exit_reason: "",
        });
        return;
      }

      const hmaUp = currentHma > previousHma;
      const dmiBull = plusDi > minusDi && currentAdx >= p.minAdx;
      const regimeBull = ctx.bar.close > currentRegime;
      const longPullback = ctx.bar.low <= currentHma + currentAtr * p.offsetMult && ctx.bar.close > currentHma && hmaUp;
      const canTrigger = i - lastSignalIndex >= p.signalGap;
      const riskDistance = Math.min(currentAtr * p.stopAtr, (ctx.bar.close * p.maxStopPct) / 100);
      const riskPct = ctx.bar.close === 0 ? 0 : (riskDistance / ctx.bar.close) * 100;
      const riskOk = riskDistance > 0 && riskPct >= p.minStopPct && riskPct <= p.maxStopPct;
      const longSignal = ctx.position.size === 0 && timeOk && canTrigger && riskOk && notOverextended && longPullback && dmiBull && regimeBull;

      if (longSignal) {
        lastSignalIndex = i;
        entryIndex = i;
        entryRisk = riskDistance;
        highWater = ctx.bar.high;
        orderCreated.push(`entry:${p.entryId}`);
        ctx.orders.entry(p.entryId, "long", { qtyPct: p.qtyPct });
      }

      let stopPrice = null;
      let limitPrice = null;
      let barsHeld = null;
      let timeExit = false;
      if (ctx.position.size > 0 && entryRisk !== null) {
        highWater = Math.max(highWater ?? ctx.bar.high, ctx.bar.high);
        const entry = ctx.position.averagePrice;
        const favorableMove = highWater - entry;
        const rawStop = entry - entryRisk;
        const beStop = entry * 1.001;
        const breakEvenActive = p.breakEvenR > 0 && favorableMove >= entryRisk * p.breakEvenR;
        const trailActive = p.trailAfterR > 0 && favorableMove >= entryRisk * p.trailAfterR;
        const trailStop = trailActive ? highWater - currentAtr * p.trailAtr : rawStop;
        stopPrice = Math.max(rawStop, breakEvenActive ? beStop : rawStop, trailStop);
        limitPrice = p.targetR > 0
          ? entry + entryRisk * p.targetR
          : undefined;
        orderCreated.push(`exit:${p.riskExitId}`);
        ctx.orders.exit(p.riskExitId, ctx.position.entryId, { stopPrice, limitPrice });

        barsHeld = entryIndex === null ? 0 : i - entryIndex;
        timeExit = p.maxHoldBars > 0 && barsHeld >= p.maxHoldBars;
        if (timeExit) {
          orderCreated.push(`close:${ctx.position.entryId}`);
          ctx.orders.close(ctx.position.entryId, { reason: "time_exit" });
        }
      }

      if (ctx.position.size === 0 && !longSignal) {
        entryIndex = null;
        entryRisk = null;
        highWater = null;
      }
      pushDebug({
        notOverextended,
        pullbackLong: longPullback,
        dmiBull,
        regimeBull,
        canTrigger,
        riskDistance,
        riskPct,
        riskOk,
        longSignal,
        stopPrice,
        limitPrice: limitPrice ?? null,
        barsHeld,
        timeExit,
        order_fill_time: "",
        order_fill_price: "",
        exit_reason: "",
      });
    },
  };
}

function finiteOrNull(value) {
  return Number.isFinite(value) ? value : null;
}

function metalTrendHmaSeries(values, length) {
  const safeLength = Math.max(1, Math.round(length));
  const half = Math.max(1, Math.floor(safeLength / 2));
  const sqrtLength = Math.max(1, Math.round(Math.sqrt(safeLength)));
  const wmaHalf = wmaSeries(values, half);
  const wmaFull = wmaSeries(values, safeLength);
  const raw = values.map((_, index) =>
    [wmaHalf[index], wmaFull[index]].every(Number.isFinite) ? 2 * wmaHalf[index] - wmaFull[index] : null,
  );
  return wmaSeries(raw, sqrtLength);
}

function trueRangeSeries(bars) {
  return bars.map((bar, index) => {
    const previousClose = bars[index - 1]?.close ?? bar.close;
    return Math.max(
      bar.high - bar.low,
      Math.abs(bar.high - previousClose),
      Math.abs(bar.low - previousClose),
    );
  });
}

function pineDmiSeries(bars, diLength = 14, adxLength = 14) {
  const plusDm = new Array(bars.length).fill(null);
  const minusDm = new Array(bars.length).fill(null);
  const tr = new Array(bars.length).fill(0);
  if (bars.length > 0) tr[0] = bars[0].high - bars[0].low;

  for (let index = 1; index < bars.length; index += 1) {
    const upMove = bars[index].high - bars[index - 1].high;
    const downMove = bars[index - 1].low - bars[index].low;
    plusDm[index] = upMove > downMove && upMove > 0 ? upMove : 0;
    minusDm[index] = downMove > upMove && downMove > 0 ? downMove : 0;
    tr[index] = Math.max(
      bars[index].high - bars[index].low,
      Math.abs(bars[index].high - bars[index - 1].close),
      Math.abs(bars[index].low - bars[index - 1].close),
    );
  }

  const smoothedTr = pineRmaSeries(tr, diLength);
  const smoothedPlus = pineRmaSeries(plusDm, diLength);
  const smoothedMinus = pineRmaSeries(minusDm, diLength);
  const plus = bars.map((_, index) =>
    smoothedTr[index] === 0 || !Number.isFinite(smoothedTr[index])
      ? null
      : (100 * smoothedPlus[index]) / smoothedTr[index],
  );
  const minus = bars.map((_, index) =>
    smoothedTr[index] === 0 || !Number.isFinite(smoothedTr[index])
      ? null
      : (100 * smoothedMinus[index]) / smoothedTr[index],
  );
  const dx = bars.map((_, index) => {
    if (![plus[index], minus[index]].every(Number.isFinite)) return null;
    return plus[index] + minus[index] === 0
      ? 0
      : (100 * Math.abs(plus[index] - minus[index])) / (plus[index] + minus[index]);
  });
  return { plus, minus, adx: pineRmaSeries(dx, adxLength) };
}

function pineRmaSeries(values, length = 14) {
  const out = new Array(values.length).fill(null);
  let sum = 0;
  let count = 0;
  let previous = null;
  for (let index = 0; index < values.length; index += 1) {
    const value = Number(values[index]);
    if (!Number.isFinite(value)) continue;
    if (previous === null) {
      sum += value;
      count += 1;
      if (count === length) {
        previous = sum / length;
        out[index] = previous;
      }
      continue;
    }
    previous = (previous * (length - 1) + value) / length;
    out[index] = previous;
  }
  return out;
}

function smaFinite(values, length, index) {
  let sum = 0;
  let count = 0;
  for (let cursor = index; cursor >= 0 && count < length; cursor -= 1) {
    const value = values[cursor];
    if (Number.isFinite(value)) {
      sum += value;
      count += 1;
    }
  }
  return count < length ? null : sum / count;
}

function stdevFinite(values, length, index) {
  const window = [];
  for (let cursor = index; cursor >= 0 && window.length < length; cursor -= 1) {
    const value = values[cursor];
    if (Number.isFinite(value)) window.push(value);
  }
  if (window.length < length) return null;
  const mean = window.reduce((sum, value) => sum + value, 0) / window.length;
  const variance = window.reduce((sum, value) => sum + (value - mean) ** 2, 0) / window.length;
  return Math.sqrt(variance);
}

export function pineAutoStrategy(source = "", params = {}) {
  const analysis = analyzePine(source);
  if (analysis.detectedKind === "metal_flow_breaker") {
    return metalFlowBreakerStrategy(params);
  }
  if (analysis.detectedKind === "manual_required") {
    throw new Error(`${analysis.strategyTitle ?? "This Pine strategy"} needs a manual adapter. It uses request.security / higher-timeframe JMA in trading logic, so the generic Pine or broad Gaussian adapter cannot safely emulate it.`);
  }
  if (analysis.detectedKind === "metal_trend_flow") {
    return metalTrendFlowStrategy({
      title: analysis.strategyTitle,
      qtyPct: params.qtyPct ?? analysis.defaultQtyValue ?? 100,
      hmaLen: analysis.hmaLen,
      zLen: analysis.zLen,
      maxAbsZ: analysis.maxAbsZ,
      offsetMult: analysis.offsetMult,
      signalGap: analysis.signalGap,
      dmiLength: analysis.dmiLength,
      dmiSmoothing: analysis.dmiSmoothing,
      minAdx: analysis.minAdx,
      regimeEmaLen: analysis.regimeEmaLen,
      atrLength: analysis.atrLength,
      stopAtr: analysis.stopAtr,
      maxStopPct: analysis.maxStopPct,
      minStopPct: analysis.minStopPct,
      targetR: analysis.targetR,
      breakEvenR: analysis.breakEvenR,
      trailAfterR: analysis.trailAfterR,
      trailAtr: analysis.trailAtr,
      maxHoldBars: analysis.maxHoldBars,
      ...params,
    });
  }
  if (analysis.detectedKind === "gaussian_channel") {
    return gaussianChannelStrategy({
      title: analysis.strategyTitle,
      poles: analysis.poles,
      samplingPeriod: analysis.samplingPeriod,
      trMult: analysis.trMult,
      modeLag: analysis.modeLag,
      modeFast: analysis.modeFast,
      stopPct: analysis.stopPct,
      takePct: analysis.takePct,
      stochLevel: analysis.stochLevel,
      qtyPct: params.qtyPct ?? analysis.defaultQtyValue ?? 100,
      ...params,
    });
  }
  return createGenericPineStrategy(source, params);
}

export function analyzePine(source = "") {
  const lower = source.toLowerCase();
  const pineVersion = detectPineVersion(source);
  const pineVersionWarning = pineVersionWarningFor(pineVersion);
  const inputs = extractPineInputs(source);
  const numbersByName = Object.fromEntries(
    inputs
      .map((input) => [input.name.toLowerCase(), Number(input.defaultValue)])
      .filter(([, value]) => Number.isFinite(value)),
  );
  const booleansByName = Object.fromEntries(
    inputs
      .filter((input) => ["true", "false"].includes(String(input.defaultValue).toLowerCase()))
      .map((input) => [input.name.toLowerCase(), String(input.defaultValue).toLowerCase() === "true"]),
  );

  const hasGaussian =
    /\btrmult\b/.test(lower) ||
    /\bpoles\b/.test(lower) ||
    /\bsamplingperiod\b/.test(lower) ||
    /\bfilt9x\b/.test(lower);
  const hasMetalTrendFlow =
    /\bmetal\s+trend\s+flow\b/.test(lower) ||
    /\bmtf\s+long\b/.test(lower) ||
    /\bmtf\s+risk\b/.test(lower) ||
    (/\bta\.hma\s*\(/.test(lower) && /\bta\.dmi\s*\(/.test(lower) && /\bentryrisk\b/.test(lower));
  const hasMetalFlowBreaker =
    /\bmetal\s+flow\s+breaker\b/.test(lower) ||
    /\bmfb\s+long\b/.test(lower) ||
    /\bmfb\s+risk\b/.test(lower);
  const hasRsi = /\bta\.rsi\s*\(/.test(lower) || /\brsi\b/.test(lower) || /\bstoch/.test(lower);
  const emaLengths = [...source.matchAll(/ta\.(?:ema|sma)\s*\(\s*close\s*,\s*(\d+)/gi)].map((m) => Number(m[1]));
  const percentNumbers = [...source.matchAll(/([0-9]+(?:\.[0-9]+)?)\s*\/\s*100/g)].map((m) => Number(m[1]));
  const initialCapital = pineNamedNumber(source, "initial_capital");
  const defaultQtyValue = pineNamedNumber(source, "default_qty_value");
  const commissionValue = pineNamedNumber(source, "commission_value");
  const defaultQtyType = pineNamedEnum(source, "default_qty_type");
  const processOrdersOnClose = pineNamedBool(source, "process_orders_on_close");
  const calcOnOrderFills = pineNamedBool(source, "calc_on_order_fills");
  const useBarMagnifier = pineNamedBool(source, "use_bar_magnifier");
  const slippageTicks = pineNamedNumber(source, "slippage");
  const backtestFillLimitsAssumptionTicks = pineNamedNumber(source, "backtest_fill_limits_assumption");
  const marginLongPct = pineNamedNumber(source, "margin_long");
  const marginShortPct = pineNamedNumber(source, "margin_short");
  const pyramiding = pineNamedNumber(source, "pyramiding");
  const allowedEntryDirection = pineAllowedEntryDirection(source);
  const allowEntryInUnsupported = /\bstrategy\.risk\.allow_entry_in\s*\(/iu.test(source) && allowedEntryDirection === null;

  return {
    strategyTitle: extractStrategyTitle(source),
    pineVersion,
    latestSupportedPineVersion: LATEST_SUPPORTED_PINE_VERSION,
    pineVersionOk: pineVersion === LATEST_SUPPORTED_PINE_VERSION,
    pineVersionWarning,
    initialCapital,
    defaultQtyType,
    defaultQtyValue,
    commissionValue,
    commissionRate: Number.isFinite(commissionValue) ? commissionValue / 100 : undefined,
    processOrdersOnClose,
    calcOnOrderFills,
    useBarMagnifier,
    slippageTicks,
    backtestFillLimitsAssumptionTicks,
    marginLongPct,
    marginShortPct,
    pyramiding,
    allowedEntryDirection,
    allowEntryInUnsupported,
    inputs,
    features: [
      lower.includes("strategy.entry") ? "strategy.entry" : null,
      lower.includes("strategy.exit") ? "strategy.exit" : null,
      lower.includes("strategy.close") ? "strategy.close" : null,
      lower.includes("strategy.risk.allow_entry_in") ? "strategy.risk.allow_entry_in" : null,
      lower.includes("calc_on_order_fills") ? "calc_on_order_fills" : null,
      lower.includes("use_bar_magnifier") ? "use_bar_magnifier" : null,
      lower.includes("backtest_fill_limits_assumption") ? "backtest_fill_limits_assumption" : null,
      lower.includes("request.security") ? "request.security" : null,
      lower.includes("ta.rsi") ? "ta.rsi" : null,
      lower.includes("ta.ema") ? "ta.ema" : null,
      lower.includes("ta.sma") ? "ta.sma" : null,
      hasMetalFlowBreaker ? "metal_flow_breaker" : null,
      hasMetalTrendFlow ? "metal_trend_flow" : null,
      hasGaussian ? "gaussian_channel" : null,
    ].filter(Boolean),
    detectedKind: /\brequest\.security\s*\(/i.test(source) && hasGaussian ? "manual_required" : hasMetalFlowBreaker
        ? "metal_flow_breaker"
        : hasMetalTrendFlow
          ? "metal_trend_flow"
          : hasGaussian
            ? "gaussian_channel"
            : "generic_pine",
    fastLength: numbersByName.fast ?? numbersByName.fastlength ?? emaLengths[0] ?? 12,
    slowLength: numbersByName.slow ?? numbersByName.slowlength ?? emaLengths[1] ?? 26,
    rsiLength: numbersByName.length ?? numbersByName.rsilength ?? 14,
    poles: numbersByName.poles ?? numbersByName.n ?? 4,
    samplingPeriod: numbersByName.samplingperiod ?? numbersByName.per ?? numbersByName.period ?? 144,
    trMult: numbersByName.trmult ?? numbersByName.mult ?? numbersByName.multiplier ?? 1.414,
    modeLag: booleansByName.modelag ?? false,
    modeFast: booleansByName.modefast ?? false,
    hullLength: numbersByName.length ?? 55,
    stochLevel: numbersByName.buyrules20stochrsilevel ?? numbersByName.stochlevel ?? 80,
    stopPct: numbersByName.stoplosspct ?? numbersByName.stoploss ?? percentNumbers[0] ?? 3,
    takePct: numbersByName.takeprofitpct ?? numbersByName.takeprofit ?? 0,
    hmaLen: numbersByName.hmalen ?? 72,
    zLen: numbersByName.zlen ?? 50,
    maxAbsZ: numbersByName.maxabsz ?? 2.2,
    offsetMult: numbersByName.offsetmult ?? 1,
    signalGap: numbersByName.signalgap ?? 5,
    dmiLength: numbersByName.dmilength ?? 10,
    dmiSmoothing: numbersByName.dmismoothing ?? 14,
    minAdx: numbersByName.minadx ?? 8,
    regimeEmaLen: numbersByName.regimeemalen ?? 50,
    atrLength: numbersByName.atrlength ?? 14,
    stopAtr: numbersByName.stopatr ?? 2.6,
    maxStopPct: numbersByName.maxstoppct ?? 5,
    minStopPct: numbersByName.minstoppct ?? 0.2,
    targetR: numbersByName.targetr ?? 0,
    breakEvenR: numbersByName.breakevenr ?? 1,
    trailAfterR: numbersByName.trailafterr ?? 3,
    trailAtr: numbersByName.trailatr ?? 2,
    maxHoldBars: numbersByName.maxholdbars ?? 240,
    note: hasGaussian && /request\.security\s*\(/i.test(source)
      ? "Manual adapter required. This script uses higher-timeframe request.security values in trading logic and must not be routed to the broad Gaussian adapter."
      : hasMetalFlowBreaker || hasMetalTrendFlow || hasGaussian
        ? "Known strategy adapter selected for TradingView-style parity."
        : "Generic Pine adapter selected. Common strategy.entry/exit/close scripts run directly; complex MTF, arrays, loops, and drawings are rejected with a clear error.",
  };
}

export function detectPineVersion(source = "") {
  const match = String(source ?? "").match(/^\s*\/\/\s*@version\s*=\s*(\d+)\b/imu);
  if (!match) return null;
  const version = Number(match[1]);
  return Number.isInteger(version) ? version : null;
}

export function pineVersionWarningFor(version) {
  if (version === LATEST_SUPPORTED_PINE_VERSION) return null;
  if (version === null || version === undefined) {
    return `Pine version header missing. Add //@version=${LATEST_SUPPORTED_PINE_VERSION} as the first line to avoid TradingView's unavailable-feature/accuracy warning.`;
  }
  if (version < LATEST_SUPPORTED_PINE_VERSION) {
    return `Pine source uses //@version=${version}. Upgrade the first line to //@version=${LATEST_SUPPORTED_PINE_VERSION} to avoid TradingView's unavailable-feature/accuracy warning.`;
  }
  return `Pine source uses //@version=${version}, newer than this engine's validated Pine version ${LATEST_SUPPORTED_PINE_VERSION}; verify TradingView parity before trusting results.`;
}

export function gaussianChannel1hLongShortStrategy(params = {}) {
  const p = {
    title: params.title || "Gaussian Channel 1H Long Short V1",
    longEntryId: params.longEntryId || "G1H Long",
    shortEntryId: params.shortEntryId || "G1H Short",
    riskExitId: params.riskExitId || "G1H Risk",
    startDate: params.startDate ?? "2018-01-01T00:00:00Z",
    endDate: params.endDate ?? "2069-12-31T23:59:00Z",
    poles: numberParam(params.poles, 4),
    samplingPeriod: numberParam(params.samplingPeriod, 48),
    trMult: numberParam(params.trMult, 1.2),
    modeLag: boolParam(params.modeLag, true),
    modeFast: boolParam(params.modeFast, true),
    entryBandBufferAtr: numberParam(params.entryBandBufferAtr, 0),
    slopeLookback: numberParam(params.slopeLookback, 2),
    breakoutLookback: numberParam(params.breakoutLookback, 8),
    triggerMode: String(params.triggerMode ?? "band_or_breakout").toLowerCase(),
    dmiLength: numberParam(params.dmiLength, 10),
    dmiSmoothing: numberParam(params.dmiSmoothing, 10),
    minAdx: numberParam(params.minAdx, 10),
    useAdxFilter: boolParam(params.useAdxFilter, true),
    atrLength: numberParam(params.atrLength, 14),
    minAtrPct: numberParam(params.minAtrPct, 0.2),
    maxAtrPct: numberParam(params.maxAtrPct, 10),
    stopAtr: numberParam(params.stopAtr, 1.2),
    minStopPct: numberParam(params.minStopPct, 0.25),
    maxStopPct: numberParam(params.maxStopPct, 6),
    breakEvenR: numberParam(params.breakEvenR, 0.8),
    breakEvenOffsetPct: numberParam(params.breakEvenOffsetPct, 0.02),
    trailAfterR: numberParam(params.trailAfterR, 1.1),
    trailAtr: numberParam(params.trailAtr, 1.8),
    channelExit: boolParam(params.channelExit, true),
    maxHoldBars: numberParam(params.maxHoldBars, 36),
    cooldownBars: numberParam(params.cooldownBars, 2),
    useHtfFilter: boolParam(params.useHtfFilter, false),
    htfFastLen: numberParam(params.htfFastLen, 8),
    htfSlowLen: numberParam(params.htfSlowLen, 21),
    allowLong: boolParam(params.allowLong, true),
    allowShort: boolParam(params.allowShort, true),
    qtyPct: numberParam(params.qtyPct, 100),
  };
  let filterSeries = [];
  let highBandSeries = [];
  let lowBandSeries = [];
  let atr = [];
  let dmi = null;
  let htfFast = [];
  let htfSlow = [];
  let lastSignalIndex = -100000;
  let entryIndex = null;
  let entryRisk = null;
  let highWater = null;
  let lowWater = null;
  let activeSide = null;
  let entryNetProfit = 0;
  let cooldownUntil = -1;

  return {
    name: p.title,
    params: p,
    onBar(ctx) {
      if (ctx.index === 0) {
        const channel = gaussianChannelSeries(ctx.series, p);
        filterSeries = channel.filter;
        highBandSeries = channel.highBand;
        lowBandSeries = channel.lowBand;
        atr = atrSeries(ctx.bars, p.atrLength);
        dmi = pineDmiSeries(ctx.bars, p.dmiLength, p.dmiSmoothing);
        htfFast = confirmedHtfEmaSeries(ctx.bars, 4, p.htfFastLen);
        htfSlow = confirmedHtfEmaSeries(ctx.bars, 4, p.htfSlowLen);
      }

      const i = ctx.index;
      const currentAtr = atr[i];
      const filter = filterSeries[i];
      const priorFilter = filterSeries[i - Math.max(1, Math.round(p.slopeLookback))];
      const highBand = highBandSeries[i];
      const lowBand = lowBandSeries[i];
      const plusDi = dmi?.plus?.[i];
      const minusDi = dmi?.minus?.[i];
      const currentAdx = dmi?.adx?.[i];
      const warmup = Math.max(
        p.samplingPeriod * 2,
        p.breakoutLookback + 2,
        p.atrLength,
        p.dmiLength + p.dmiSmoothing,
        p.useHtfFilter ? p.htfSlowLen * 4 + 4 : 0,
      );

      if (ctx.position.size === 0 && activeSide !== null) {
        if (ctx.netProfit < entryNetProfit && p.cooldownBars > 0) cooldownUntil = i + p.cooldownBars;
        activeSide = null;
        entryIndex = null;
        entryRisk = null;
        highWater = null;
        lowWater = null;
      }

      if (![currentAtr, filter, priorFilter, highBand, lowBand].every(Number.isFinite) || i < warmup) return;

      if (ctx.position.size !== 0) {
        manageGaussian1hPosition(ctx, p, {
          index: i,
          currentAtr,
          highBand,
          lowBand,
          filter,
          entryIndex,
          entryRisk,
          highWater,
          lowWater,
        });
        if (ctx.position.size > 0) highWater = Math.max(highWater ?? ctx.bar.high, ctx.bar.high);
        if (ctx.position.size < 0) lowWater = Math.min(lowWater ?? ctx.bar.low, ctx.bar.low);
        return;
      }

      const now = new Date(ctx.bar.timestamp).getTime();
      const timeOk = now >= new Date(p.startDate).getTime() && now <= new Date(p.endDate).getTime();
      if (!timeOk || i < cooldownUntil || i - lastSignalIndex < p.cooldownBars) return;

      const atrPct = ctx.bar.close > 0 ? (currentAtr / ctx.bar.close) * 100 : 0;
      const volatilityOk = atrPct >= p.minAtrPct && atrPct <= p.maxAtrPct;
      const slopeUp = filter > priorFilter;
      const slopeDown = filter < priorFilter;
      const dmiLongOk = !p.useAdxFilter || ([plusDi, minusDi, currentAdx].every(Number.isFinite) && plusDi > minusDi && currentAdx >= p.minAdx);
      const dmiShortOk = !p.useAdxFilter || ([plusDi, minusDi, currentAdx].every(Number.isFinite) && minusDi > plusDi && currentAdx >= p.minAdx);
      const htfLongOk = !p.useHtfFilter || (Number.isFinite(htfFast[i]) && Number.isFinite(htfSlow[i]) && htfFast[i] > htfSlow[i]);
      const htfShortOk = !p.useHtfFilter || (Number.isFinite(htfFast[i]) && Number.isFinite(htfSlow[i]) && htfFast[i] < htfSlow[i]);
      const buffer = currentAtr * p.entryBandBufferAtr;
      const bandBreakLong = crossover(ctx.series.close, highBandSeries, i) || ctx.bar.close > highBand + buffer;
      const bandBreakShort = crossunder(ctx.series.close, lowBandSeries, i) || ctx.bar.close < lowBand - buffer;
      const priorHigh = highest(ctx.series.high, p.breakoutLookback, i - 1);
      const priorLow = lowest(ctx.series.low, p.breakoutLookback, i - 1);
      const rangeBreakLong = Number.isFinite(priorHigh) && ctx.bar.close > priorHigh;
      const rangeBreakShort = Number.isFinite(priorLow) && ctx.bar.close < priorLow;
      const midlineLong = crossover(ctx.series.close, filterSeries, i) && ctx.bar.close > filter;
      const midlineShort = crossunder(ctx.series.close, filterSeries, i) && ctx.bar.close < filter;
      const triggerLong = gaussian1hTriggerOk(p.triggerMode, bandBreakLong, rangeBreakLong, midlineLong);
      const triggerShort = gaussian1hTriggerOk(p.triggerMode, bandBreakShort, rangeBreakShort, midlineShort);
      const riskDistance = gaussian1hRiskDistance(ctx.bar.close, currentAtr, p);
      const riskOk = Number.isFinite(riskDistance) && riskDistance > 0;
      const longSignal = p.allowLong && riskOk && volatilityOk && slopeUp && dmiLongOk && htfLongOk && triggerLong;
      const shortSignal = p.allowShort && riskOk && volatilityOk && slopeDown && dmiShortOk && htfShortOk && triggerShort;

      if (longSignal || shortSignal) {
        const side = longSignal ? "long" : "short";
        lastSignalIndex = i;
        entryIndex = i;
        entryRisk = riskDistance;
        highWater = ctx.bar.high;
        lowWater = ctx.bar.low;
        activeSide = side;
        entryNetProfit = ctx.netProfit;
        ctx.orders.entry(side === "long" ? p.longEntryId : p.shortEntryId, side, { qtyPct: p.qtyPct });
      }
    },
  };
}

export function gaussianChannelStrategy(params = {}) {
  const p = {
    title: params.title || "Gaussian Channel",
    appendGaussianLabel: params.appendGaussianLabel !== false,
    entryId: params.entryId || "LONG",
    riskExitId: params.riskExitId || "RISK",
    startDate: params.startDate ?? "2018-01-01T00:00:00Z",
    endDate: params.endDate ?? "2069-12-31T23:59:00Z",
    poles: numberParam(params.poles, 4),
    samplingPeriod: numberParam(params.samplingPeriod, 144),
    trMult: numberParam(params.trMult, 1.414),
    modeLag: boolParam(params.modeLag, false),
    modeFast: boolParam(params.modeFast, false),
    stopPct: numberParam(params.stopPct, 2),
    takePct: numberParam(params.takePct, 0),
    qtyPct: numberParam(params.qtyPct, 100),
    stochRsiSmoothK: numberParam(params.stochRsiSmoothK, 3),
    stochRsiSmoothD: numberParam(params.stochRsiSmoothD, 3),
    stochRsiLengthRSI: numberParam(params.stochRsiLengthRSI, 14),
    stochRsiLengthStoch: numberParam(params.stochRsiLengthStoch, 14),
    stochLevel: numberParam(params.stochLevel, 80),
    stochTolerance: numberParam(params.stochTolerance, 0.06),
    strictStochExtreme: params.strictStochExtreme === true,
    requireStochRsiExtreme: params.requireStochRsiExtreme !== false,
  };
  let filterSeries = [];
  let highBandSeries = [];
  let stochKSeries = [];
  let stochDSeries = [];
  let legacyLongBreakoutPending = false;

  return {
    name: !p.appendGaussianLabel || p.title.toLowerCase().includes("gaussian") ? p.title : `${p.title} / Gaussian Channel`,
    params: p,
    onBar(ctx) {
      if (ctx.index === 0) {
        const stoch = stochRsiSeries(ctx.series.close, p);
        stochKSeries = stoch.k;
        stochDSeries = stoch.d;
        const channel = gaussianChannelSeries(ctx.series, p);
        filterSeries = channel.filter;
        highBandSeries = channel.highBand;
      }

      const highBand = highBandSeries[ctx.index];

      const now = new Date(ctx.bar.timestamp).getTime();
      const inDateRange = now >= new Date(p.startDate).getTime() && now <= new Date(p.endDate).getTime();
      const closeAllCondition = crossunder(ctx.series.close, highBandSeries, ctx.index) && inDateRange;
      const gaussianBreakoutCondition = crossover(ctx.series.close, highBandSeries, ctx.index);
      const stochExtreme = stochRsiExtreme(stochKSeries[ctx.index], stochDSeries[ctx.index], p.stochLevel, p.stochTolerance, p.strictStochExtreme);
      const priceAboveGaussianBand = Number.isFinite(highBand) && ctx.bar.close > highBand;
      let legacyLongCondition = false;

      if (gaussianBreakoutCondition && inDateRange) {
        legacyLongBreakoutPending = true;
      }

      if (
        legacyLongBreakoutPending &&
        (!p.requireStochRsiExtreme || stochExtreme) &&
        priceAboveGaussianBand &&
        inDateRange
      ) {
        legacyLongCondition = true;
        legacyLongBreakoutPending = false;
      } else if (closeAllCondition || !priceAboveGaussianBand || !inDateRange) {
        legacyLongBreakoutPending = false;
      }

      if (ctx.position.size === 0 && legacyLongCondition) {
        ctx.orders.entry(p.entryId, "long", { qtyPct: p.qtyPct });
      }

      if (ctx.position.size > 0 && closeAllCondition) {
        ctx.orders.close(p.entryId, { reason: "signal_change" });
      }

      addRisk(ctx, p);
    },
  };
}

export function gaussianChannelAsymLongShortStrategy(params = {}) {
  const p = {
    title: params.title || "Gaussian Channel Asymmetric Long Short V1",
    longEntryId: params.longEntryId || "GC Long",
    shortEntryId: params.shortEntryId || "GC Short",
    riskExitId: params.riskExitId || "GC Risk",
    startDate: params.startDate ?? "2018-01-01T00:00:00Z",
    endDate: params.endDate ?? "2069-12-31T23:59:00Z",
    poles: numberParam(params.poles, 4),
    samplingPeriod: numberParam(params.samplingPeriod, 144),
    trMult: numberParam(params.trMult, 1.414),
    modeLag: boolParam(params.modeLag, false),
    modeFast: boolParam(params.modeFast, false),
    stopPct: numberParam(params.stopPct, 0),
    takePct: numberParam(params.takePct, 0),
    longQtyPct: numberParam(params.longQtyPct, numberParam(params.qtyPct, 100)),
    shortQtyPct: numberParam(params.shortQtyPct, 10),
    stochRsiSmoothK: numberParam(params.stochRsiSmoothK, 3),
    stochRsiSmoothD: numberParam(params.stochRsiSmoothD, 3),
    stochRsiLengthRSI: numberParam(params.stochRsiLengthRSI, 14),
    stochRsiLengthStoch: numberParam(params.stochRsiLengthStoch, 14),
    stochLevel: numberParam(params.stochLevel, 80),
    shortStochLevel: numberParam(params.shortStochLevel, 20),
    stochTolerance: numberParam(params.stochTolerance, 0.06),
    strictStochExtreme: params.strictStochExtreme === true,
    requireStochRsiExtreme: params.requireStochRsiExtreme !== false,
    requireShortStochExtreme: params.requireShortStochExtreme !== false,
    shortFilterMode: String(params.shortFilterMode ?? "filter").toLowerCase(),
    shortMaxHoldBars: numberParam(params.shortMaxHoldBars, 10),
    minShortBandPct: numberParam(params.minShortBandPct, 0),
    allowLong: boolParam(params.allowLong, true),
    allowShort: boolParam(params.allowShort, true),
  };
  let filterSeries = [];
  let highBandSeries = [];
  let lowBandSeries = [];
  let stochKSeries = [];
  let stochDSeries = [];
  let longBreakoutPending = false;
  let shortBreakdownPending = false;
  let shortEntryIndex = null;

  return {
    name: p.title,
    params: p,
    onBar(ctx) {
      if (ctx.index === 0) {
        const stoch = stochRsiSeries(ctx.series.close, p);
        stochKSeries = stoch.k;
        stochDSeries = stoch.d;
        const channel = gaussianChannelSeries(ctx.series, p);
        filterSeries = channel.filter;
        highBandSeries = channel.highBand;
        lowBandSeries = channel.lowBand;
      }

      const i = ctx.index;
      const highBand = highBandSeries[i];
      const lowBand = lowBandSeries[i];
      const filter = filterSeries[i];
      const now = new Date(ctx.bar.timestamp).getTime();
      const inDateRange = now >= new Date(p.startDate).getTime() && now <= new Date(p.endDate).getTime();
      const closeLongCondition = crossunder(ctx.series.close, highBandSeries, i) && inDateRange;
      const closeShortCondition = crossunder(lowBandSeries, ctx.series.close, i) && inDateRange;
      const longBreakoutCondition = crossover(ctx.series.close, highBandSeries, i);
      const shortBreakdownCondition = crossunder(ctx.series.close, lowBandSeries, i);
      const stochExtreme = stochRsiExtreme(stochKSeries[i], stochDSeries[i], p.stochLevel, p.stochTolerance, p.strictStochExtreme);
      const stochLow = stochRsiLowExtreme(stochKSeries[i], stochDSeries[i], p.shortStochLevel, p.stochTolerance, p.strictStochExtreme);
      const priceAboveGaussianBand = Number.isFinite(highBand) && ctx.bar.close > highBand;
      const bandWidthPct = Number.isFinite(highBand) && Number.isFinite(lowBand) && ctx.bar.close > 0
        ? ((highBand - lowBand) / ctx.bar.close) * 100
        : 0;
      const priceBelowGaussianBand = Number.isFinite(lowBand) && ctx.bar.close < lowBand && bandWidthPct >= p.minShortBandPct;
      const shortFilterOk =
        p.shortFilterMode === "none" ||
        (p.shortFilterMode === "band" && priceBelowGaussianBand) ||
        (Number.isFinite(filter) && ctx.bar.close < filter);
      let longCondition = false;
      let shortCondition = false;

      if (longBreakoutCondition && inDateRange) longBreakoutPending = true;
      if (shortBreakdownCondition && inDateRange) shortBreakdownPending = true;

      if (
        p.allowLong &&
        longBreakoutPending &&
        (!p.requireStochRsiExtreme || stochExtreme) &&
        priceAboveGaussianBand &&
        inDateRange
      ) {
        longCondition = true;
        longBreakoutPending = false;
      } else if (closeLongCondition || !priceAboveGaussianBand || !inDateRange) {
        longBreakoutPending = false;
      }

      if (
        p.allowShort &&
        shortBreakdownPending &&
        (!p.requireShortStochExtreme || stochLow) &&
        priceBelowGaussianBand &&
        shortFilterOk &&
        inDateRange
      ) {
        shortCondition = true;
        shortBreakdownPending = false;
      } else if (closeShortCondition || !priceBelowGaussianBand || !inDateRange) {
        shortBreakdownPending = false;
      }

      if (ctx.position.size === 0) {
        if (longCondition) {
          shortEntryIndex = null;
          ctx.orders.entry(p.longEntryId, "long", { qtyPct: p.longQtyPct });
        } else if (shortCondition) {
          shortEntryIndex = i;
          ctx.orders.entry(p.shortEntryId, "short", { qtyPct: p.shortQtyPct });
        }
      }

      if (ctx.position.size > 0 && closeLongCondition) {
        ctx.orders.close(p.longEntryId, { reason: "signal_change" });
      }

      if (ctx.position.size < 0) {
        const held = shortEntryIndex === null ? 0 : i - shortEntryIndex;
        if (closeShortCondition || (p.shortMaxHoldBars > 0 && held >= p.shortMaxHoldBars) || !inDateRange) {
          ctx.orders.close(p.shortEntryId, { reason: closeShortCondition ? "signal_change" : "time_exit" });
        }
      }

      addRisk(ctx, p);
    },
  };
}

function stochRsiLowExtreme(k, d, level = 20, tolerance = 0.06, strict = false) {
  if (!Number.isFinite(k) || !Number.isFinite(d)) return false;
  const lower = Math.max(0, level * (1 + tolerance));
  if (strict) return k <= level && d <= level;
  return k <= lower || d <= lower;
}

function addRisk(ctx, p) {
  if (ctx.position.size === 0 || ctx.position.averagePrice === null) return;
  const entry = ctx.position.averagePrice;
  const isShort = ctx.position.size < 0;
  const stopPrice = p.stopPct > 0
    ? entry * (isShort ? 1 + p.stopPct / 100 : 1 - p.stopPct / 100)
    : undefined;
  const limitPrice = p.takePct > 0
    ? entry * (isShort ? 1 - p.takePct / 100 : 1 + p.takePct / 100)
    : undefined;
  ctx.orders.exit(p.riskExitId ?? "RISK", ctx.position.entryId, { stopPrice, limitPrice });
}

function manageGaussian1hPosition(ctx, p, state) {
  const entry = ctx.position.averagePrice;
  if (![entry, state.currentAtr, state.entryRisk].every(Number.isFinite)) return;
  const isLong = ctx.position.size > 0;
  const barsHeld = state.entryIndex === null ? 0 : state.index - state.entryIndex;
  const highWater = Math.max(state.highWater ?? ctx.bar.high, ctx.bar.high);
  const lowWater = Math.min(state.lowWater ?? ctx.bar.low, ctx.bar.low);
  const favorableMove = isLong ? highWater - entry : entry - lowWater;
  const rawStop = isLong ? entry - state.entryRisk : entry + state.entryRisk;
  const breakEvenActive = p.breakEvenR > 0 && favorableMove >= state.entryRisk * p.breakEvenR;
  const breakEvenStop = entry * (isLong ? 1 + p.breakEvenOffsetPct / 100 : 1 - p.breakEvenOffsetPct / 100);
  const trailActive = p.trailAfterR > 0 && favorableMove >= state.entryRisk * p.trailAfterR;
  const atrTrail = isLong ? highWater - state.currentAtr * p.trailAtr : lowWater + state.currentAtr * p.trailAtr;
  const channelTrail = isLong ? state.lowBand : state.highBand;
  const trailStop = p.channelExit && Number.isFinite(channelTrail)
    ? (isLong ? Math.max(atrTrail, channelTrail) : Math.min(atrTrail, channelTrail))
    : atrTrail;
  const stopPrice = boundIntradayStopToClose(
    isLong
      ? Math.max(rawStop, breakEvenActive ? breakEvenStop : rawStop, trailActive ? trailStop : rawStop)
      : Math.min(rawStop, breakEvenActive ? breakEvenStop : rawStop, trailActive ? trailStop : rawStop),
    isLong,
    ctx.bar.close,
  );
  ctx.orders.exit(p.riskExitId, ctx.position.entryId, { stopPrice });

  const channelInvalid = p.channelExit && (
    (isLong && ctx.bar.close < state.filter) ||
    (!isLong && ctx.bar.close > state.filter)
  );
  if (channelInvalid && barsHeld >= 1) {
    ctx.orders.close(ctx.position.entryId, { reason: "channel_invalidation" });
    return;
  }
  if (p.maxHoldBars > 0 && barsHeld >= p.maxHoldBars) {
    ctx.orders.close(ctx.position.entryId, { reason: "time_exit" });
  }
}

function gaussian1hTriggerOk(mode, bandBreak, rangeBreak, midlineCross) {
  if (mode === "band") return bandBreak;
  if (mode === "range") return rangeBreak;
  if (mode === "midline") return midlineCross;
  if (mode === "band_or_midline") return bandBreak || midlineCross;
  if (mode === "range_or_midline") return rangeBreak || midlineCross;
  return bandBreak || rangeBreak;
}

function gaussian1hRiskDistance(close, atr, p) {
  if (![close, atr].every(Number.isFinite) || close <= 0 || atr <= 0) return null;
  const raw = atr * p.stopAtr;
  const min = close * (p.minStopPct / 100);
  const max = close * (p.maxStopPct / 100);
  return Math.min(Math.max(raw, min), max);
}

function extractStrategyTitle(source) {
  return (
    /strategy\s*\(\s*"([^"]+)"/i.exec(source)?.[1] ??
    /strategy\s*\([\s\S]*?\btitle\s*=\s*"([^"]+)"/i.exec(source)?.[1] ??
    null
  );
}

function extractPineInputs(source = "") {
  const inputs = [];
  for (const line of String(source ?? "").split(/\r?\n/u)) {
    const match = /^\s*(?:varip\s+|var\s+)?(?:(?:series|simple|const)\s+)?(?:(?:int|float|bool|string|color)\s+)?([A-Za-z_]\w*)\s*=\s*input(?:\.(\w+))?\s*\((.*)\)\s*$/iu.exec(line.trim());
    if (!match) continue;
    const kind = match[2] ?? "float";
    inputs.push({
      name: match[1],
      kind,
      defaultValue: cleanLiteral(inputDefaultArg(match[3])),
    });
  }
  return inputs;
}

function inputDefaultArg(argsText) {
  const args = splitTopLevelArgs(argsText);
  const namedDefval = args.find((arg) => /^\s*defval\s*=/iu.test(arg));
  if (namedDefval) return namedDefval.replace(/^\s*defval\s*=\s*/iu, "");
  const firstValue = args.find((arg) => !/^\s*[A-Za-z_]\w*\s*=/u.test(arg));
  return firstValue ?? "";
}

function cleanLiteral(value) {
  return String(value ?? "").trim().replace(/^"|"$/g, "");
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

function pineNamedNumber(source, name) {
  const pattern = new RegExp(`\\b${name}\\s*=\\s*([0-9][0-9_]*(?:\\.[0-9_]+)?)`, "i");
  const match = pattern.exec(String(source ?? ""));
  if (!match) return undefined;
  const value = Number(match[1].replace(/_/g, ""));
  return Number.isFinite(value) ? value : undefined;
}

function pineNamedBool(source, name) {
  const pattern = new RegExp(`\\b${name}\\s*=\\s*(true|false)`, "i");
  const match = pattern.exec(String(source ?? ""));
  return match ? match[1].toLowerCase() === "true" : undefined;
}

function pineNamedEnum(source, name) {
  const pattern = new RegExp(`\\b${name}\\s*=\\s*([A-Za-z_][\\w.]+)`, "i");
  const match = pattern.exec(String(source ?? ""));
  if (!match) return undefined;
  const value = match[1].toLowerCase();
  if (value.includes("fixed")) return "fixed";
  if (value.includes("cash")) return "cash";
  if (value.includes("percent_of_equity")) return "percent_of_equity";
  return undefined;
}

function pineAllowedEntryDirection(source) {
  const match = /\bstrategy\.risk\.allow_entry_in\s*\(\s*strategy\.direction\.(long|short|all)\s*\)/iu.exec(String(source ?? ""));
  return match ? match[1].toLowerCase() : null;
}

function numberParam(value, fallback) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function boolParam(value, fallback) {
  if (value === undefined) return fallback;
  if (typeof value === "boolean") return value;
  if (typeof value === "string") return value.toLowerCase() === "true";
  return Boolean(value);
}

function trueRange(bars) {
  const result = [];
  let previousClose = null;
  for (const bar of bars) {
    if (previousClose === null) {
      result.push(bar.high - bar.low);
    } else {
      result.push(Math.max(
        bar.high - bar.low,
        Math.abs(bar.high - previousClose),
        Math.abs(bar.low - previousClose),
      ));
    }
    previousClose = bar.close;
  }
  return result;
}

function gaussianChannelSeries(series, p) {
  const bars = series.close.map((close, index) => ({
    close,
    high: series.high[index] ?? close,
    low: series.low[index] ?? close,
  }));
  const source = bars.map((bar) => (bar.high + bar.low + bar.close) / 3);
  const trRaw = trueRange(bars);
  const safePoles = Math.max(1, Math.min(9, Math.round(p.poles)));
  const safePeriod = Math.max(2, p.samplingPeriod);
  const beta =
    (1 - Math.cos((4 * Math.asin(1)) / safePeriod)) /
    (Math.pow(1.414, 2 / safePoles) - 1);
  const alpha = -beta + Math.sqrt(beta * beta + 2 * beta);
  const lag = Math.floor((safePeriod - 1) / (2 * safePoles));
  const srcData = lagAdjust(source, lag, p.modeLag);
  const trData = lagAdjust(trRaw, lag, p.modeLag);
  const [filterN, filter1] = gaussianFilterSeries(srcData, alpha, safePoles);
  const [filterTrN, filterTr1] = gaussianFilterSeries(trData, alpha, safePoles);
  const filter = source.map((_, index) => (p.modeFast ? (filterN[index] + filter1[index]) / 2 : filterN[index]));
  const filterTr = source.map((_, index) => (p.modeFast ? (filterTrN[index] + filterTr1[index]) / 2 : filterTrN[index]));
  return {
    filter,
    highBand: filter.map((value, index) => value + filterTr[index] * p.trMult),
    lowBand: filter.map((value, index) => value - filterTr[index] * p.trMult),
  };
}

function jmaSeries(values, length, phase = 50, power = 2) {
  const out = [];
  const phaseRatio = phase < -100 ? 0.5 : phase > 100 ? 2.5 : phase / 100 + 1.5;
  const beta = (0.45 * (length - 1)) / (0.45 * (length - 1) + 2);
  const alpha = Math.pow(beta, power);
  let e0 = null;
  let e1 = 0;
  let e2 = 0;
  let previous = null;
  for (const source of values) {
    e0 = e0 === null ? source : (1 - alpha) * source + alpha * e0;
    e1 = (source - e0) * (1 - beta) + beta * e1;
    e2 = (e0 + phaseRatio * e1 - (previous ?? source)) * Math.pow(1 - alpha, 2) + Math.pow(alpha, 2) * e2;
    previous = e2 + (previous ?? source);
    out.push(previous);
  }
  return out;
}

function htfJmaSeries(closes, hours, length) {
  if (hours <= 1) return jmaSeries(closes, length);
  const htfCloses = [];
  const endIndexes = [];
  for (let i = hours - 1; i < closes.length; i += hours) {
    htfCloses.push(closes[i]);
    endIndexes.push(i);
  }
  const htf = jmaSeries(htfCloses, length);
  const out = new Array(closes.length).fill(null);
  let cursor = 0;
  for (let i = 0; i < htf.length; i += 1) {
    const confirmed = htf[Math.max(0, i - 1)] ?? htf[i];
    for (let j = cursor; j <= endIndexes[i]; j += 1) out[j] = confirmed;
    cursor = endIndexes[i] + 1;
  }
  for (let i = cursor; i < out.length; i += 1) out[i] = out[i - 1] ?? htf.at(-1);
  return out;
}

function triggerOk(mode, breakout, turn, pullback) {
  if (mode === "breakout") return breakout;
  if (mode === "jma_turn") return turn;
  if (mode === "pullback") return pullback;
  return breakout || turn || pullback;
}

function flowTriggerOk(mode, cross, breakout, pullback, trendShift) {
  if (mode === "cross") return cross;
  if (mode === "breakout") return breakout;
  if (mode === "pullback") return pullback;
  if (mode === "trend") return trendShift;
  return cross || breakout || pullback || trendShift;
}

function alphaTriggerOk(mode, breakout, pullback, trend) {
  if (mode === "breakout") return breakout;
  if (mode === "pullback") return pullback;
  if (mode === "trend") return trend;
  if (mode === "breakout_or_pullback") return breakout || pullback;
  return breakout || pullback || trend;
}

function boundStopToCurrentClose(stopPrice, isShort, close) {
  if (!Number.isFinite(stopPrice) || !Number.isFinite(close) || close <= 0) return stopPrice;
  return isShort ? Math.max(stopPrice, close * 1.000001) : Math.min(stopPrice, close * 0.999999);
}

function lagAdjust(series, lag, enabled) {
  if (!enabled || lag <= 0) return [...series];
  return series.map((value, index) => {
    const previous = series[index - lag];
    return Number.isFinite(value) && Number.isFinite(previous) ? value + (value - previous) : null;
  });
}

function gaussianFilterSeries(values, alpha, polesCount) {
  const pole1 = filterPole(values, alpha, 1);
  const poleN = filterPole(values, alpha, polesCount);
  return [poleN, pole1];
}

function filterPole(values, alpha, pole) {
  const out = [];
  const x = 1 - alpha;
  const coeffs = poleCoefficients(pole);
  for (let index = 0; index < values.length; index += 1) {
    let value = Math.pow(alpha, pole) * nz(values[index]);
    value += pole * x * nz(out[index - 1]);
    for (let depth = 2; depth <= 9; depth += 1) {
      if (pole < depth) continue;
      const coeff = coeffs[depth] ?? 0;
      const sign = depth % 2 === 0 ? -1 : 1;
      value += sign * coeff * Math.pow(x, depth) * nz(out[index - depth]);
    }
    out.push(value);
  }
  return out;
}

function poleCoefficients(pole) {
  return {
    2: pole === 9 ? 36 : pole === 8 ? 28 : pole === 7 ? 21 : pole === 6 ? 15 : pole === 5 ? 10 : pole === 4 ? 6 : pole === 3 ? 3 : pole === 2 ? 1 : 0,
    3: pole === 9 ? 84 : pole === 8 ? 56 : pole === 7 ? 35 : pole === 6 ? 20 : pole === 5 ? 10 : pole === 4 ? 4 : pole === 3 ? 1 : 0,
    4: pole === 9 ? 126 : pole === 8 ? 70 : pole === 7 ? 35 : pole === 6 ? 15 : pole === 5 ? 5 : pole === 4 ? 1 : 0,
    5: pole === 9 ? 126 : pole === 8 ? 56 : pole === 7 ? 21 : pole === 6 ? 6 : pole === 5 ? 1 : 0,
    6: pole === 9 ? 84 : pole === 8 ? 28 : pole === 7 ? 7 : pole === 6 ? 1 : 0,
    7: pole === 9 ? 36 : pole === 8 ? 8 : pole === 7 ? 1 : 0,
    8: pole === 9 ? 9 : pole === 8 ? 1 : 0,
    9: pole === 9 ? 1 : 0,
  };
}

function stochRsiSeries(closes, p) {
  const rsi = rsiSeries(closes, p.stochRsiLengthRSI);
  const raw = rsi.map((value, index) => {
    if (!Number.isFinite(value)) return null;
    const window = rsi
      .slice(Math.max(0, index - p.stochRsiLengthStoch + 1), index + 1)
      .filter(Number.isFinite);
    if (window.length === 0) return null;
    const min = Math.min(...window);
    const max = Math.max(...window);
    return max === min ? 0 : ((value - min) / (max - min)) * 100;
  });
  const k = raw.map((_, index) => sma(raw, p.stochRsiSmoothK, index));
  const d = k.map((_, index) => sma(k, p.stochRsiSmoothD, index));
  return { k, d };
}

function stochRsiExtreme(k, d, level, tolerance = 0, strict = false) {
  const lower = 100 - level;
  if (strict) {
    return [k, d].some((value) =>
      Number.isFinite(value) && (value > level || value < lower),
    );
  }
  return [k, d].some((value) =>
    Number.isFinite(value) && (value >= level - tolerance || value <= lower + tolerance),
  );
}

function dmiSeries(bars, diLength = 14, adxLength = 14) {
  const plusDm = new Array(bars.length).fill(null);
  const minusDm = new Array(bars.length).fill(null);
  const tr = new Array(bars.length).fill(0);
  if (bars.length > 0) {
    tr[0] = bars[0].high - bars[0].low;
  }
  for (let i = 1; i < bars.length; i += 1) {
    const upMove = bars[i].high - bars[i - 1].high;
    const downMove = bars[i - 1].low - bars[i].low;
    plusDm[i] = upMove > downMove && upMove > 0 ? upMove : 0;
    minusDm[i] = downMove > upMove && downMove > 0 ? downMove : 0;
    tr[i] = Math.max(
      bars[i].high - bars[i].low,
      Math.abs(bars[i].high - bars[i - 1].close),
      Math.abs(bars[i].low - bars[i - 1].close),
    );
  }

  const smoothedTr = rmaSeries(tr, diLength);
  const smoothedPlus = rmaSeries(plusDm, diLength);
  const smoothedMinus = rmaSeries(minusDm, diLength);
  const plus = bars.map((_, i) => smoothedTr[i] === 0 || !Number.isFinite(smoothedTr[i]) ? null : (100 * smoothedPlus[i]) / smoothedTr[i]);
  const minus = bars.map((_, i) => smoothedTr[i] === 0 || !Number.isFinite(smoothedTr[i]) ? null : (100 * smoothedMinus[i]) / smoothedTr[i]);
  const dx = bars.map((_, i) => {
    if (![plus[i], minus[i]].every(Number.isFinite)) return null;
    return plus[i] + minus[i] === 0 ? 0 : (100 * Math.abs(plus[i] - minus[i])) / (plus[i] + minus[i]);
  });
  const adx = rmaSeries(dx, adxLength);
  return { plus, minus, adx };
}

function rmaSeries(values, length = 14) {
  const out = new Array(values.length).fill(null);
  let sum = 0;
  let count = 0;
  let previous = null;
  for (let i = 0; i < values.length; i += 1) {
    const value = Number(values[i]);
    if (!Number.isFinite(value)) continue;
    if (previous === null) {
      sum += value;
      count += 1;
      if (count === length) {
        previous = sum / length;
        out[i] = previous;
      }
      continue;
    }
    previous = (previous * (length - 1) + value) / length;
    out[i] = previous;
  }
  return out;
}

function adxSeries(bars, length = 14) {
  const plusDm = new Array(bars.length).fill(0);
  const minusDm = new Array(bars.length).fill(0);
  const tr = new Array(bars.length).fill(0);
  for (let i = 1; i < bars.length; i += 1) {
    const upMove = bars[i].high - bars[i - 1].high;
    const downMove = bars[i - 1].low - bars[i].low;
    plusDm[i] = upMove > downMove && upMove > 0 ? upMove : 0;
    minusDm[i] = downMove > upMove && downMove > 0 ? downMove : 0;
    tr[i] = Math.max(
      bars[i].high - bars[i].low,
      Math.abs(bars[i].high - bars[i - 1].close),
      Math.abs(bars[i].low - bars[i - 1].close),
    );
  }

  const dx = new Array(bars.length).fill(null);
  let smoothedTr = 0;
  let smoothedPlus = 0;
  let smoothedMinus = 0;
  for (let i = 1; i < bars.length; i += 1) {
    if (i <= length) {
      smoothedTr += tr[i];
      smoothedPlus += plusDm[i];
      smoothedMinus += minusDm[i];
      if (i < length) continue;
    } else {
      smoothedTr = smoothedTr - smoothedTr / length + tr[i];
      smoothedPlus = smoothedPlus - smoothedPlus / length + plusDm[i];
      smoothedMinus = smoothedMinus - smoothedMinus / length + minusDm[i];
    }
    const plusDi = smoothedTr === 0 ? 0 : (100 * smoothedPlus) / smoothedTr;
    const minusDi = smoothedTr === 0 ? 0 : (100 * smoothedMinus) / smoothedTr;
    dx[i] = plusDi + minusDi === 0 ? 0 : (100 * Math.abs(plusDi - minusDi)) / (plusDi + minusDi);
  }

  const adx = new Array(bars.length).fill(null);
  let current = 0;
  let count = 0;
  for (let i = 1; i < dx.length; i += 1) {
    if (!Number.isFinite(dx[i])) continue;
    if (count < length) {
      current += dx[i];
      count += 1;
      if (count === length) {
        current /= length;
        adx[i] = current;
      }
    } else {
      current = (current * (length - 1) + dx[i]) / length;
      adx[i] = current;
    }
  }
  return adx;
}

function stdev(values, length, index = values.length - 1) {
  const window = [];
  for (let i = index; i >= 0 && window.length < length; i -= 1) {
    const value = values[i];
    if (Number.isFinite(value)) window.push(value);
  }
  if (window.length < length) return null;
  const mean = window.reduce((sum, value) => sum + value, 0) / window.length;
  const variance = window.reduce((sum, value) => sum + Math.pow(value - mean, 2), 0) / window.length;
  return Math.sqrt(variance);
}

function zScoreDistanceSeries(closes, baseline, length) {
  const distance = closes.map((close, index) => Number.isFinite(baseline[index]) ? close - baseline[index] : null);
  return distance.map((value, index) => {
    if (!Number.isFinite(value)) return null;
    const mean = sma(distance, length, index);
    const dev = stdev(distance, length, index);
    return dev > 0 && Number.isFinite(mean) ? (value - mean) / dev : 0;
  });
}

function hullSuiteSeries(values, length, modeSwitch) {
  const mode = String(modeSwitch ?? "Hma").toLowerCase();
  const safeLength = Math.max(1, Math.round(length));
  if (mode === "ehma") return ehma(values, safeLength);
  if (mode === "thma") return thma(values, Math.max(1, Math.round(safeLength / 2)));
  return hma(values, safeLength);
}

function hma(values, length) {
  const half = Math.max(1, Math.floor(length / 2));
  const sqrtLength = Math.max(1, Math.round(Math.sqrt(length)));
  const wmaHalf = wmaSeries(values, half);
  const wmaFull = wmaSeries(values, length);
  const raw = values.map((_, index) =>
    [wmaHalf[index], wmaFull[index]].every(Number.isFinite) ? 2 * wmaHalf[index] - wmaFull[index] : null,
  );
  return wmaSeries(raw, sqrtLength);
}

function ehma(values, length) {
  const half = Math.max(1, Math.floor(length / 2));
  const sqrtLength = Math.max(1, Math.round(Math.sqrt(length)));
  const emaHalf = emaSeries(values, half);
  const emaFull = emaSeries(values, length);
  const raw = values.map((_, index) =>
    [emaHalf[index], emaFull[index]].every(Number.isFinite) ? 2 * emaHalf[index] - emaFull[index] : null,
  );
  return emaSeries(raw, sqrtLength);
}

function thma(values, length) {
  const third = Math.max(1, Math.floor(length / 3));
  const half = Math.max(1, Math.floor(length / 2));
  const wmaThird = wmaSeries(values, third);
  const wmaHalf = wmaSeries(values, half);
  const wmaFull = wmaSeries(values, length);
  const raw = values.map((_, index) =>
    [wmaThird[index], wmaHalf[index], wmaFull[index]].every(Number.isFinite)
      ? wmaThird[index] * 3 - wmaHalf[index] - wmaFull[index]
      : null,
  );
  return wmaSeries(raw, length);
}

function nz(value, fallback = 0) {
  return Number.isFinite(value) ? value : fallback;
}

function last(values) {
  return values.at(-1) ?? 0;
}


