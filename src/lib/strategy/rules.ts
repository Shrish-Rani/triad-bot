import { calcRsi, calcStochRsi, calcTsi } from "../indicators";
import { MIN_CONFIDENCE } from "../sizing";
import { etMonthKey, etWeekKey } from "../time";
import type { Candle } from "../types";

export type Timeframe = "week" | "month";

/**
 * One low-reversion rule. Both deployed rules (weekly 3a47932, monthly e1d3863) are instances.
 * A null window means the full history up to the bar.
 */
export type RuleParams = {
  timeframe: Timeframe;
  minBars: number;
  longWindow: number | null;
  longFraction: number;
  shortWindow: number;
  shortFraction: number;
  shortMinLength: number;
  rsiWindow: number | null;
  /** Which window pair earns the 12-point "both near the low" bonus. */
  bonusWindow: "long" | "short";
  indicators: "both" | "tsi" | "stoch";
};

export type BarEval = {
  /** Time of the bar's last daily candle. */
  time: number;
  /** Index of the bar's last daily candle in the input. */
  lastDaily: number;
  index: number;
  close: number;
  rsi: number | null;
  /** Signed: negative means downside momentum. */
  tsi: number | null;
  tsiSignal: number | null;
  stoch: number | null;
  lined: boolean;
  buy: boolean;
  confidence: number;
  rsiLow: number | null;
  tsiLongLow: number | null;
  stochLongLow: number | null;
  /** Highest value that still passes each near-low test. */
  tsiLongLimit: number | null;
  stochLongLimit: number | null;
  tsiShortLimit: number | null;
  stochShortLimit: number | null;
  longOk: boolean;
};

const KEY: Record<Timeframe, (ms: number) => string> = { week: etWeekKey, month: etMonthKey };

export type Bar = { time: number; close: number; lastDaily: number };

/** Groups daily candles into New York weeks (Monday start) or months; the last bar may be in progress. */
export function aggregate(daily: Candle[], timeframe: Timeframe): Bar[] {
  const keyOf = KEY[timeframe];
  const bars: Bar[] = [];
  let key = "";
  daily.forEach((day, i) => {
    const next = keyOf(day.time);
    if (next !== key) {
      key = next;
      bars.push({ time: day.time, close: day.close, lastDaily: i });
    } else {
      const last = bars[bars.length - 1];
      last.close = day.close;
      last.time = day.time;
      last.lastDaily = i;
    }
  });
  return bars;
}

function finite(values: (number | null)[]): number[] {
  return values.filter((v): v is number => v != null && Number.isFinite(v));
}

function minMax(values: number[]): [number, number] {
  let low = Infinity;
  let high = -Infinity;
  for (const v of values) {
    if (v < low) low = v;
    if (v > high) high = v;
  }
  return [low, high];
}

/** 1 when current is the window low, 0 at the high. */
function extremity(current: number, values: number[]): number {
  const [low, high] = minMax(values);
  if (high === low) return 1;
  return Math.min(1, Math.max(0, (high - current) / (high - low)));
}

/** Passes when current sits within max(range × fraction, 0.75) of the window low. */
function nearLimit(window: number[], fraction: number, minLength: number): number | null {
  if (window.length < minLength) return null;
  const [low, high] = minMax(window);
  return low + Math.max((high - low) * fraction, 0.75);
}

const tail = <T,>(values: T[], end: number, size: number | null) =>
  values.slice(size == null ? 0 : Math.max(0, end + 1 - size), end + 1);

/**
 * Evaluates every bar as if it were the latest one. The indicators are causal, so bar i
 * matches the rule run on history truncated at bar i.
 */
export function evaluateBars(daily: Candle[], params: RuleParams, fromTime = -Infinity): BarEval[] {
  const bars = aggregate(daily, params.timeframe);
  const closes = bars.map((bar) => bar.close);
  const rsi = calcRsi(closes, 14);
  const { tsi, signal } = calcTsi(closes, 25, 13, 7);
  const { k } = calcStochRsi(closes, 14, 14, 3, 3);
  const out: BarEval[] = [];
  const useTsi = params.indicators !== "stoch";
  const useStoch = params.indicators !== "tsi";
  for (let i = 0; i < bars.length; i++) {
    if (bars[i].time < fromTime) continue;
    const base = { time: bars[i].time, lastDaily: bars[i].lastDaily, index: i, close: closes[i] };
    if (i + 1 < params.minBars) {
      out.push({
        ...base, rsi: null, tsi: null, tsiSignal: null, stoch: null, lined: false, buy: false, confidence: 0,
        rsiLow: null, tsiLongLow: null, stochLongLow: null, tsiLongLimit: null, stochLongLimit: null,
        tsiShortLimit: null, stochShortLimit: null, longOk: false,
      });
      continue;
    }
    const tsiNow = tsi[i];
    const stochNow = k[i];
    const rsiNow = rsi[i];
    const longTsi = finite(tail(tsi, i, params.longWindow));
    const longStoch = finite(tail(k, i, params.longWindow));
    const rsiWindow = finite(tail(rsi, i, params.rsiWindow));
    const shortTsi = finite(tail(tsi, i, params.shortWindow));
    const shortStoch = finite(tail(k, i, params.shortWindow));
    const tsiLongLimit = nearLimit(longTsi, params.longFraction, 8);
    const stochLongLimit = nearLimit(longStoch, params.longFraction, 8);
    const tsiShortLimit = nearLimit(shortTsi, params.shortFraction, params.shortMinLength);
    const stochShortLimit = nearLimit(shortStoch, params.shortFraction, params.shortMinLength);
    const ok = (now: number | null, limit: number | null) => now != null && limit != null && now <= limit;
    const tsiLongOk = ok(tsiNow, tsiLongLimit);
    const stochLongOk = ok(stochNow, stochLongLimit);
    const tsiShortOk = ok(tsiNow, tsiShortLimit);
    const stochShortOk = ok(stochNow, stochShortLimit);
    const tsiWashed = tsiNow != null && tsiNow <= 0;
    const stochWashed = stochNow != null && stochNow <= 25;
    const lined =
      (!useTsi || (tsiWashed && tsiLongOk && tsiShortOk)) &&
      (!useStoch || (stochWashed && stochLongOk && stochShortOk));

    const tsiScore = tsiNow == null || longTsi.length < 8 ? 0 : extremity(tsiNow, longTsi);
    const stochScore = stochNow == null || longStoch.length < 8 ? 0 : extremity(stochNow, longStoch);
    const rsiScore = rsiNow == null || rsiWindow.length < 8 ? 0 : extremity(rsiNow, rsiWindow);
    const [tsiBonusOk, stochBonusOk] =
      params.bonusWindow === "long" ? [tsiLongOk, stochLongOk] : [tsiShortOk, stochShortOk];
    let raw: number;
    if (params.indicators === "both") {
      const bonus = tsiBonusOk && stochBonusOk ? 1 : (tsiBonusOk ? 0.5 : 0) + (stochBonusOk ? 0.5 : 0);
      raw = tsiScore * 40 + stochScore * 40 + bonus * 12 + rsiScore * 8;
    } else if (params.indicators === "tsi") {
      raw = tsiScore * 80 + (tsiBonusOk ? 12 : 0) + rsiScore * 8;
    } else {
      raw = stochScore * 80 + (stochBonusOk ? 12 : 0) + rsiScore * 8;
    }
    const confidence = Math.max(0, Math.min(100, Math.round(raw)));
    out.push({
      ...base,
      rsi: rsiNow,
      tsi: tsiNow,
      tsiSignal: signal[i],
      stoch: stochNow,
      lined,
      buy: lined && confidence >= MIN_CONFIDENCE,
      confidence,
      rsiLow: rsiWindow.length ? minMax(rsiWindow)[0] : null,
      tsiLongLow: longTsi.length ? minMax(longTsi)[0] : null,
      stochLongLow: longStoch.length ? minMax(longStoch)[0] : null,
      tsiLongLimit,
      stochLongLimit,
      tsiShortLimit,
      stochShortLimit,
      longOk: tsiLongOk && stochLongOk,
    });
  }
  return out;
}

export const WEEKLY_RULE: RuleParams = {
  timeframe: "week", minBars: 90, longWindow: 52, longFraction: 0.15, shortWindow: 12,
  shortFraction: 0.2, shortMinLength: 8, rsiWindow: 52, bonusWindow: "long", indicators: "both",
};

export const MONTHLY_RULE: RuleParams = {
  timeframe: "month", minBars: 36, longWindow: null, longFraction: 0.2, shortWindow: 12,
  shortFraction: 0.15, shortMinLength: 8, rsiWindow: null, bonusWindow: "short", indicators: "both",
};

/** Research control from the prior report; never deployed. */
export const MATCHED_MONTHLY_RULE: RuleParams = {
  timeframe: "month", minBars: 36, longWindow: 12, longFraction: 0.15, shortWindow: 3,
  shortFraction: 0.2, shortMinLength: 3, rsiWindow: 12, bonusWindow: "long", indicators: "both",
};
