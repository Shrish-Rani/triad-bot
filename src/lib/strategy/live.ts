import type { LiveSetup, ReplayTrade } from "../live-signal";
import { etMonthKey, etParts, etWallTime, etWeekKey, formatDayEt } from "../time";
import { etDate } from "./market-time";
import type { Candle } from "../types";
import type { StrategyDef } from "./registry";
import { evaluateBars, type BarEval, type Timeframe } from "./rules";

const KEY: Record<Timeframe, (ms: number) => string> = { week: etWeekKey, month: etMonthKey };
/** A finished bar older than this is a halted or delisted series, not a live signal. */
const STALE_MS: Record<Timeframe, number> = { week: 12 * 86_400_000, month: 45 * 86_400_000 };
const QUOTE_FRESH_MS = 15 * 60_000;

/** Daily candles of finished bars only: drops every candle in the week or month that contains `now`. */
export function completedDaily(daily: Candle[], timeframe: Timeframe, now: number): Candle[] {
  const keyOf = KEY[timeframe];
  const current = keyOf(now);
  let end = daily.length;
  while (end > 0 && keyOf(daily[end - 1].time) === current) end--;
  return end === daily.length ? daily : daily.slice(0, end);
}

type Cached = { last: BarEval | null; recent: { time: number; buy: boolean }[] };
const cache = new Map<string, Cached>();
const CACHE_LIMIT = 6_000;
export const evalCacheStats = { hits: 0, misses: 0 };

/** Cheap content hash so a corrected candle anywhere in the history invalidates the entry. */
export function fingerprint(candles: Candle[]): string {
  let h = 2166136261;
  const mix = (v: number) => {
    h = Math.imul(h ^ (Math.round(v * 10_000) | 0), 16777619);
    h = Math.imul(h ^ Math.floor(v / 4294967296), 16777619);
  };
  for (const c of candles) {
    mix(c.time / 1000);
    mix(c.open);
    mix(c.high);
    mix(c.low);
    mix(c.close);
  }
  return (h >>> 0).toString(36);
}

export function clearEvalCache() {
  cache.clear();
  evalCacheStats.hits = 0;
  evalCacheStats.misses = 0;
}

function evaluateCached(strategy: StrategyDef, symbol: string, candles: Candle[]): Cached {
  const last = candles[candles.length - 1];
  const key = `${strategy.id}|${symbol}|${candles.length}|${last?.time ?? 0}|${fingerprint(candles)}`;
  const hit = cache.get(key);
  if (hit) {
    evalCacheStats.hits++;
    return hit;
  }
  evalCacheStats.misses++;
  const bars = candles.length ? evaluateBars(candles, strategy.rule) : [];
  const value: Cached = {
    last: bars[bars.length - 1] ?? null,
    recent: bars.slice(-36).map((b) => ({ time: b.time, buy: b.buy })),
  };
  if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value!);
  cache.set(key, value);
  return value;
}

const one = (v: number | null | undefined) => (v == null ? "—" : v.toFixed(1));

function describe(strategy: StrategyDef, bar: BarEval): string {
  const tf = strategy.rule.timeframe === "week" ? "Weekly" : "Monthly";
  const window = strategy.rule.longWindow == null ? "history" : `${strategy.rule.longWindow}-${strategy.rule.timeframe} `;
  return [
    `${tf} Stoch RSI ${one(bar.stoch)} versus its ${window.trim()} low ${one(bar.stochLongLow)}.`,
    `${tf} True Strength Index ${one(bar.tsi)} versus its ${window.trim()} low ${one(bar.tsiLongLow)}.`,
    `${tf} RSI ${one(bar.rsi)}.`,
  ].join(" ");
}

export type LiveEval = {
  setup: LiveSetup;
  strategyId: string;
  /** End of the bar the setup was read from. */
  barTime: number | null;
  signalBuy: boolean;
  armed: boolean;
  /** Finished-bar strategies enter only on the first session after the bar, as in the backtest. */
  entryDay: boolean;
};

/**
 * The live buy decision for one symbol under `strategy`. `lastEntryTime` is the most recent paper
 * entry in this ticker, used by episode re-entry.
 */
export function evaluateLive(
  strategy: StrategyDef,
  symbol: string,
  daily: Candle[],
  now: number,
  lastEntryTime: number | null = null,
): LiveEval {
  const tf = strategy.rule.timeframe;
  const candles = strategy.signalBar === "completed" ? completedDaily(daily, tf, now) : daily;
  const { last, recent } = evaluateCached(strategy, symbol, candles);
  const empty: LiveSetup = {
    buy: false, confidence: 0, rsi: null, tsi: null, stoch: null, monthTsi: null, monthStoch: null,
    yearTsiLow: null, yearStochLow: null,
    reason: `Not enough ${tf === "week" ? "weekly" : "monthly"} history for ${strategy.label}.`,
  };
  if (!last || last.index + 1 < strategy.rule.minBars) {
    return { setup: empty, strategyId: strategy.id, barTime: last?.time ?? null, signalBuy: false, armed: true, entryDay: false };
  }
  const stale = strategy.signalBar === "completed" && now - last.time > STALE_MS[tf];
  const armed =
    strategy.reentry === "every" || lastEntryTime == null || recent.some((b) => b.time >= lastEntryTime && !b.buy);
  const signalBuy = last.buy && !stale;
  const today = etDate(now);
  const entryDay =
    strategy.signalBar === "in-progress" || daily.slice(candles.length).every((c) => etDate(c.time) === today);
  const buy = signalBuy && armed && entryDay;
  const barNote =
    strategy.signalBar === "completed" ? `Finished ${tf === "week" ? "week" : "month"} ending ${formatDayEt(last.time)}. ` : "";
  const verdict = buy
    ? `${strategy.label} buy.`
    : signalBuy && !armed
      ? `${strategy.label} signal is still on, but this ticker was already bought in this signal run.`
      : signalBuy
        ? `${strategy.label} signal is on. Finished-bar buys happen only on the first session after the bar closes, so this waits for the next bar.`
        : stale
        ? "The latest finished bar is too old to trade."
        : `No ${strategy.label} buy.`;
  return {
    setup: {
      buy,
      confidence: last.confidence,
      rsi: last.rsi,
      tsi: last.tsi,
      stoch: last.stoch,
      monthTsi: last.tsi,
      monthStoch: last.stoch,
      yearTsiLow: last.tsiLongLow,
      yearStochLow: last.stochLongLow,
      reason: `Confidence ${last.confidence}. ${verdict} ${barNote}${describe(strategy, last)}`,
    },
    strategyId: strategy.id,
    barTime: last.time,
    signalBuy,
    armed,
    entryDay,
  };
}

/** Finished-bar strategies only buy during the regular session on a quote from the last 15 minutes. */
export function entryWindowOpen(strategy: StrategyDef, now: number, quoteTime: number | null): boolean {
  if (strategy.signalBar === "in-progress") return true;
  if (quoteTime == null || now - quoteTime > QUOTE_FRESH_MS) return false;
  const { year, month, day } = etParts(now);
  const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  if (weekday === 0 || weekday === 6) return false;
  return now >= etWallTime(year, month, day, 9, 30) && now < etWallTime(year, month, day, 16, 0);
}

/** Past signals under `strategy`, one per episode, each taken to +5% or still open. Last eight. */
export function replayTrades(strategy: StrategyDef, daily: Candle[], now: number): ReplayTrade[] {
  const candles = completedDaily(daily, strategy.rule.timeframe, now);
  const bars = evaluateBars(candles, strategy.rule);
  const trades: ReplayTrade[] = [];
  let armed = true;
  for (const bar of bars) {
    if (!bar.buy) {
      armed = true;
      continue;
    }
    if (!armed) continue;
    armed = false;
    const nextOpen = strategy.signalBar === "completed";
    const entryIndex = nextOpen ? bar.lastDaily + 1 : bar.lastDaily;
    const entryDay = daily[entryIndex];
    if (!entryDay) continue;
    const entryPrice = nextOpen ? entryDay.open : entryDay.close;
    const target = entryPrice * (1 + strategy.targetPct / 100);
    let exitTime: number | null = null;
    let exitPrice: number | null = null;
    for (let i = nextOpen ? entryIndex : entryIndex + 1; i < daily.length; i++) {
      if (daily[i].high >= target) {
        exitPrice = i > entryIndex && daily[i].open >= target ? daily[i].open : target;
        exitTime = daily[i].time;
        break;
      }
    }
    const lastDay = daily[daily.length - 1];
    trades.push({
      entryTime: entryDay.time,
      entryPrice,
      exitTime,
      exitPrice,
      pnlPct: exitPrice != null ? (exitPrice / entryPrice - 1) * 100 : (lastDay.close / entryPrice - 1) * 100,
      closed: exitPrice != null,
      tsi: bar.tsi ?? 0,
      stoch: bar.stoch ?? 0,
      rsi: bar.rsi,
      confidence: bar.confidence,
    });
  }
  return trades.slice(-8);
}
