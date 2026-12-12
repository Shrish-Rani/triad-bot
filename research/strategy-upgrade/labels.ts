import { addDays } from "../time-limit/data";
import type { Market, Signal } from "./engine";

export type Label = {
  entryDate: string | null;
  entryOpen: number | null;
  /** Did any session from the entry session through entry + 56 days reach entry open × 1.05? */
  hit: boolean | null;
  /** Close of the first session on or after entry + 56 days, versus the entry open. */
  return56: number | null;
  /** Last date whose prices the label depends on. */
  labelEnd: string | null;
  censored: boolean;
};

export const LABEL_DAYS = 56;

/** Next-session-open entry label for one completed-bar signal. */
export function labelSignal(market: Market, symbol: string, signal: Signal, dataEnd: string, sessionIndex: Map<string, string[]>): Label {
  const dates = sessionIndex.get(symbol)!;
  const candles = market.candles.get(symbol)!;
  let lo = 0;
  let hi = dates.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (dates[mid] <= signal.date) lo = mid + 1;
    else hi = mid;
  }
  if (lo >= dates.length) return { entryDate: null, entryOpen: null, hit: null, return56: null, labelEnd: null, censored: true };
  const entryDate = dates[lo];
  const entryOpen = candles.get(entryDate)!.open;
  const deadline = addDays(entryDate, LABEL_DAYS);
  const target = entryOpen * 1.05;
  let hit = false;
  let return56: number | null = null;
  let labelEnd = entryDate;
  for (let i = lo; i < dates.length; i++) {
    const day = candles.get(dates[i])!;
    if (dates[i] > deadline) {
      return56 = day.close / entryOpen - 1;
      labelEnd = dates[i];
      break;
    }
    if (day.high >= target) hit = true;
    labelEnd = dates[i];
    if (dates[i] === deadline) {
      return56 = day.close / entryOpen - 1;
      break;
    }
  }
  const censored = deadline > dataEnd;
  return { entryDate, entryOpen, hit: censored && !hit ? null : hit, return56, labelEnd, censored: censored && !hit };
}

export function sessionIndex(market: Market): Map<string, string[]> {
  return new Map([...market.candles].map(([symbol, map]) => [symbol, [...map.keys()].sort()]));
}
