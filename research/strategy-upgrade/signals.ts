import { evaluateBars, type BarEval, type RuleParams } from "../../src/lib/strategy/rules";
import { etDate, type Series } from "../time-limit/data";
import type { Signal } from "./engine";

export type Evals = Record<string, BarEval[]>;

/** Completed bars only: each symbol's latest bar is dropped as unfinished. */
export function completedEvals(series: Series[], rule: RuleParams): Evals {
  return Object.fromEntries(series.map((s) => [s.symbol, evaluateBars(s.daily, rule).slice(0, -1)]));
}

function toSignal(symbol: string, e: BarEval, buy: boolean, confidence = e.confidence): Signal {
  return {
    id: `${symbol}@${e.index}`,
    date: etDate(e.time),
    index: e.index,
    buy,
    confidence,
    rsi: e.rsi,
    tsi: e.tsi,
    stoch: e.stoch,
  };
}

export function originalSignals(evals: Evals): Record<string, Signal[]> {
  return Object.fromEntries(Object.entries(evals).map(([symbol, list]) => [symbol, list.map((e) => toSignal(symbol, e, e.buy))]));
}

export type ConfirmKind = "stoch-turn" | "tsi-rising";
export type ConfirmStats = { setups: number; confirmed: number; expired: number; openAtEnd: number };

/**
 * Flags the first buy bar of each signal episode, then enters on the first of the next `expiry`
 * completed bars whose indicator is above the prior bar's (Stoch RSI %K, or signed TSI).
 * Unconfirmed flags expire. Each confirmation is a single entry signal carrying the setup's
 * confidence; every other bar is a non-buy bar.
 */
export function confirmedSignals(evals: Evals, kind: ConfirmKind, expiry = 3) {
  const stats: ConfirmStats = { setups: 0, confirmed: 0, expired: 0, openAtEnd: 0 };
  const signals: Record<string, Signal[]> = {};
  for (const [symbol, list] of Object.entries(evals)) {
    const out: Signal[] = [];
    let flag: { at: number; confidence: number } | null = null;
    let prevBuy = false;
    list.forEach((e, n) => {
      const prev = list[n - 1];
      let fire = false;
      if (flag && n > flag.at) {
        const value = kind === "stoch-turn" ? e.stoch : e.tsi;
        const before = kind === "stoch-turn" ? prev?.stoch : prev?.tsi;
        if (value != null && before != null && value > before) fire = true;
      }
      if (fire && flag) {
        out.push(toSignal(symbol, e, true, flag.confidence));
        stats.confirmed++;
        flag = null;
      } else {
        out.push(toSignal(symbol, e, false));
        if (flag && n - flag.at >= expiry) {
          stats.expired++;
          flag = null;
        }
      }
      if (e.buy && !prevBuy && !flag && !fire) {
        flag = { at: n, confidence: e.confidence };
        stats.setups++;
      }
      prevBuy = e.buy;
    });
    if (flag) stats.openAtEnd++;
    signals[symbol] = out;
  }
  return { signals, stats };
}

/** Keeps only bars on or after `from` (the date the portfolio windows can start reading them). */
export function since(signals: Record<string, Signal[]>, from: string): Record<string, Signal[]> {
  return Object.fromEntries(Object.entries(signals).map(([s, list]) => [s, list.filter((x) => x.date >= from)]));
}
