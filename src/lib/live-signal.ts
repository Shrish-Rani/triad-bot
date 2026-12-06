import { calcRsi, calcStochRsi, calcTsi } from "./indicators";
import { MIN_CONFIDENCE } from "./sizing";
import { etMonthKey } from "./time";
import type { Candle } from "./types";

export type LiveSetup = {
  buy: boolean;
  confidence: number;
  rsi: number | null;
  tsi: number | null;
  stoch: number | null;
  monthTsi: number | null;
  monthStoch: number | null;
  yearTsiLow: number | null;
  yearStochLow: number | null;
  reason: string;
};

type Bar = { time: number; close: number };

function monthlyCloses(daily: Candle[]): Bar[] {
  const now = Date.now() + 60_000;
  const bars: Bar[] = [];
  let key = "";
  for (const day of daily) {
    if (day.time > now) continue;
    const next = etMonthKey(day.time);
    if (next !== key) {
      key = next;
      bars.push({ time: day.time, close: day.close });
    } else {
      const last = bars[bars.length - 1];
      last.close = day.close;
      last.time = day.time;
    }
  }
  return bars;
}

function finite(values: (number | null)[]): number[] {
  return values.filter((v): v is number => v != null && Number.isFinite(v));
}

/** 1 when current is the low, 0 when it is the high. */
function extremity(current: number, values: number[]): number {
  const low = Math.min(...values);
  const high = Math.max(...values);
  if (high === low) return 1;
  return Math.min(1, Math.max(0, (high - current) / (high - low)));
}

/**
 * Absolute low: the latest print is the minimum of the window,
 * allowing only a sliver of the historical range above that minimum.
 */
function nearLow(current: number | null, window: number[], fraction: number): boolean {
  if (current == null || window.length < 8) return false;
  const low = Math.min(...window);
  const high = Math.max(...window);
  const span = high - low;
  const slack = Math.max(span * fraction, 0.75);
  return current <= low + slack;
}

export function liveSetup(daily: Candle[]): LiveSetup {
  const months = monthlyCloses(daily);
  const closes = months.map((bar) => bar.close);
  const empty: LiveSetup = {
    buy: false,
    confidence: 0,
    rsi: null,
    tsi: null,
    stoch: null,
    monthTsi: null,
    monthStoch: null,
    yearTsiLow: null,
    yearStochLow: null,
    reason: "Not enough monthly history to judge an absolute low.",
  };
  if (closes.length < 36) return empty;

  const rsi = calcRsi(closes, 14);
  const { tsi } = calcTsi(closes, 25, 13, 7);
  const { k } = calcStochRsi(closes, 14, 14, 3, 3);
  const last = closes.length - 1;
  const tsiNow = tsi[last];
  const stochNow = k[last];
  const rsiNow = rsi[last];

  const tsiAll = finite(tsi);
  const stochAll = finite(k);
  const rsiAll = finite(rsi);
  const tsiYear = finite(tsi.slice(-12));
  const stochYear = finite(k.slice(-12));
  const rsiYear = finite(rsi.slice(-12));

  const tsiMonthOk = nearLow(tsiNow, tsiAll, 0.2);
  const stochMonthOk = nearLow(stochNow, stochAll, 0.2);
  const tsiYearOk = nearLow(tsiNow, tsiYear, 0.15);
  const stochYearOk = nearLow(stochNow, stochYear, 0.15);
  const washed =
    tsiNow != null && tsiNow <= 0 && stochNow != null && stochNow <= 25;
  const linedUp =
    washed && tsiMonthOk && stochMonthOk && tsiYearOk && stochYearOk;

  const tsiScore = tsiNow == null || tsiAll.length < 8 ? 0 : extremity(tsiNow, tsiAll);
  const stochScore = stochNow == null || stochAll.length < 8 ? 0 : extremity(stochNow, stochAll);
  const rsiScore = rsiNow == null || rsiAll.length < 8 ? 0 : extremity(rsiNow, rsiAll);
  const yearScore =
    tsiYearOk && stochYearOk ? 1 : (tsiYearOk ? 0.5 : 0) + (stochYearOk ? 0.5 : 0);

  const confidence = Math.max(
    0,
    Math.min(100, Math.round(tsiScore * 40 + stochScore * 40 + yearScore * 12 + rsiScore * 8)),
  );

  const yearTsiLow = tsiYear.length ? Math.min(...tsiYear) : null;
  const yearStochLow = stochYear.length ? Math.min(...stochYear) : null;

  const parts = [
    tsiNow == null
      ? "Monthly True Strength Index is not ready."
      : `Monthly True Strength Index ${tsiNow.toFixed(1)} versus its year low ${yearTsiLow?.toFixed(1) ?? "—"} and its history low ${tsiAll.length ? Math.min(...tsiAll).toFixed(1) : "—"}.`,
    stochNow == null
      ? "Monthly Stoch RSI is not ready."
      : `Monthly Stoch RSI ${stochNow.toFixed(1)} versus its year low ${yearStochLow?.toFixed(1) ?? "—"} and its history low ${stochAll.length ? Math.min(...stochAll).toFixed(1) : "—"}.`,
    rsiNow == null ? "" : `Monthly RSI ${rsiNow.toFixed(1)} (year low ${rsiYear.length ? Math.min(...rsiYear).toFixed(1) : "—"}).`,
  ].filter(Boolean);

  const reason = linedUp
    ? `Confidence ${confidence}. True Strength Index and Stoch RSI are both at their absolute lows on the month and the year. ${parts.join(" ")}`
    : `Confidence ${confidence}. No buy — True Strength Index and Stoch RSI are not both sitting on their month and year lows. ${parts.join(" ")}`;

  return {
    buy: linedUp && confidence >= MIN_CONFIDENCE,
    confidence,
    rsi: rsiNow,
    tsi: tsiNow,
    stoch: stochNow,
    monthTsi: tsiNow,
    monthStoch: stochNow,
    yearTsiLow,
    yearStochLow,
    reason,
  };
}

export type ReplayTrade = {
  entryTime: number;
  entryPrice: number;
  exitTime: number | null;
  exitPrice: number | null;
  pnlPct: number | null;
  closed: boolean;
  tsi: number;
  stoch: number;
  rsi: number | null;
  confidence: number;
};

function scoreAt(
  tsiNow: number,
  stochNow: number,
  rsiNow: number | null,
  tsiPast: number[],
  stochPast: number[],
  rsiPast: number[],
  tsiYearOk: boolean,
  stochYearOk: boolean,
): number {
  const yearScore = tsiYearOk && stochYearOk ? 1 : (tsiYearOk ? 0.5 : 0) + (stochYearOk ? 0.5 : 0);
  const rsiScore = rsiNow == null || rsiPast.length < 8 ? 0 : extremity(rsiNow, rsiPast);
  return Math.max(
    0,
    Math.min(
      100,
      Math.round(
        extremity(tsiNow, tsiPast) * 40 +
          extremity(stochNow, stochPast) * 40 +
          yearScore * 12 +
          rsiScore * 8,
      ),
    ),
  );
}

/** Past months where the live buy rule fired, using only data known that month. */
export function replaySignals(daily: Candle[]): ReplayTrade[] {
  const months = monthlyCloses(daily);
  if (months.length < 48) return [];
  const closes = months.map((bar) => bar.close);
  const rsi = calcRsi(closes, 14);
  const { tsi } = calcTsi(closes, 25, 13, 7);
  const { k } = calcStochRsi(closes, 14, 14, 3, 3);
  const trades: ReplayTrade[] = [];
  let armed = true;

  for (let i = 36; i < months.length; i++) {
    const tsiNow = tsi[i];
    const stochNow = k[i];
    const rsiNow = rsi[i];
    if (tsiNow == null || stochNow == null) continue;
    const tsiPast = finite(tsi.slice(0, i + 1));
    const stochPast = finite(k.slice(0, i + 1));
    const rsiPast = finite(rsi.slice(0, i + 1));
    const tsiYear = finite(tsi.slice(Math.max(0, i - 11), i + 1));
    const stochYear = finite(k.slice(Math.max(0, i - 11), i + 1));
    if (tsiYear.length < 8 || stochYear.length < 8) continue;
    const washed = tsiNow <= 0 && stochNow <= 25;
    const lined =
      washed &&
      nearLow(tsiNow, tsiPast, 0.2) &&
      nearLow(stochNow, stochPast, 0.2) &&
      nearLow(tsiNow, tsiYear, 0.15) &&
      nearLow(stochNow, stochYear, 0.15);
    if (!lined) {
      armed = true;
      continue;
    }
    if (!armed) continue;
    const confidence = scoreAt(
      tsiNow,
      stochNow,
      rsiNow,
      tsiPast,
      stochPast,
      rsiPast,
      true,
      true,
    );
    if (confidence < MIN_CONFIDENCE) continue;
    armed = false;

    const entryPrice = months[i].close;
    const entryTime = months[i].time;
    const target = entryPrice * 1.05;
    let exitTime: number | null = null;
    let exitPrice: number | null = null;
    for (const day of daily) {
      if (day.time <= entryTime) continue;
      if (day.high >= target) {
        exitPrice = target;
        exitTime = day.time;
        break;
      }
    }
    const last = daily[daily.length - 1];
    const closed = exitPrice != null;
    trades.push({
      entryTime,
      entryPrice,
      exitTime,
      exitPrice,
      pnlPct: closed ? 5 : last ? (last.close / entryPrice - 1) * 100 : null,
      closed,
      tsi: tsiNow,
      stoch: stochNow,
      rsi: rsiNow,
      confidence,
    });
  }
  return trades.slice(-8);
}
