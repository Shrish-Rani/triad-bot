import { calcRsi, calcStochRsi, calcTsi } from "./indicators";
import { dollarsForConfidence } from "./sizing";
import { etMonthKey } from "./time";
import type { Candle } from "./types";

/** Large, long-history names. The route does not accept a visitor's list. */
export const STUDY_BASKET = [
  "AAPL", "MSFT", "AMZN", "GOOGL", "JPM", "JNJ", "XOM", "UNH",
  "V", "PG", "HD", "MA", "WMT", "KO", "PEP", "CSCO",
  "MRK", "DIS", "MCD", "NKE", "CAT", "IBM", "CVX", "PFE",
] as const;

const START = 10_000;
const MAX_OPEN = 10;
const WARMUP = 36;

export type VariantId = "triad" | "trend" | "bollinger" | "rsi";

export type CurvePoint = { time: number; equity: number };

export type StudyRow = {
  id: VariantId | "spy";
  label: string;
  rule: string;
  cagr: number | null;
  sharpe: number | null;
  maxDrawdown: number | null;
  winRate: number | null;
  entries: number;
  endingEquity: number;
  curve: CurvePoint[];
};

export type StudyReport = {
  start: number;
  end: number;
  years: number;
  priced: string[];
  missing: string[];
  startingCash: number;
  bestId: StudyRow["id"];
  rows: StudyRow[];
  note: string;
};

type Month = { key: string; time: number; close: number };

type Prepared = {
  symbol: string;
  months: Month[];
  byKey: Map<string, number>;
  daily: Candle[];
  rsi: (number | null)[];
  tsi: (number | null)[];
  stoch: (number | null)[];
  sma10: (number | null)[];
  lower: (number | null)[];
};

function finite(values: (number | null)[]): number[] {
  return values.filter((v): v is number => v != null && Number.isFinite(v));
}

function extremity(current: number, values: number[]): number {
  const low = Math.min(...values);
  const high = Math.max(...values);
  if (high === low) return 1;
  return Math.min(1, Math.max(0, (high - current) / (high - low)));
}

/** Same slack the live book uses: 20% of the full range, 15% of the last year. */
function nearLow(current: number | null, window: number[], fraction: number): boolean {
  if (current == null || window.length < 8) return false;
  const low = Math.min(...window);
  const high = Math.max(...window);
  const slack = Math.max((high - low) * fraction, 0.75);
  return current <= low + slack;
}

function monthly(daily: Candle[]): Month[] {
  const bars: Month[] = [];
  let key = "";
  for (const day of daily) {
    const next = etMonthKey(day.time);
    if (next !== key) {
      key = next;
      bars.push({ key, time: day.time, close: day.close });
    } else {
      const last = bars[bars.length - 1];
      last.close = day.close;
      last.time = day.time;
    }
  }
  return bars;
}

function sma(closes: number[], period: number): (number | null)[] {
  const out: (number | null)[] = Array(closes.length).fill(null);
  let sum = 0;
  for (let i = 0; i < closes.length; i++) {
    sum += closes[i];
    if (i >= period) sum -= closes[i - period];
    if (i >= period - 1) out[i] = sum / period;
  }
  return out;
}

/** Lower Bollinger band: 20-month average minus two population standard deviations. */
function lowerBand(closes: number[], period = 20, width = 2): (number | null)[] {
  const out: (number | null)[] = Array(closes.length).fill(null);
  for (let i = period - 1; i < closes.length; i++) {
    let sum = 0;
    for (let j = i - period + 1; j <= i; j++) sum += closes[j];
    const mean = sum / period;
    let acc = 0;
    for (let j = i - period + 1; j <= i; j++) {
      const d = closes[j] - mean;
      acc += d * d;
    }
    out[i] = mean - width * Math.sqrt(acc / period);
  }
  return out;
}

function prepare(symbol: string, daily: Candle[]): Prepared | null {
  const ordered = [...daily].sort((a, b) => a.time - b.time);
  const months = monthly(ordered);
  if (months.length < WARMUP + 12) return null;
  const closes = months.map((bar) => bar.close);
  const byKey = new Map<string, number>();
  months.forEach((bar, index) => byKey.set(bar.key, index));
  return {
    symbol,
    months,
    byKey,
    daily: ordered,
    rsi: calcRsi(closes, 14),
    tsi: calcTsi(closes, 25, 13, 7).tsi,
    stoch: calcStochRsi(closes, 14, 14, 3, 3).k,
    sma10: sma(closes, 10),
    lower: lowerBand(closes),
  };
}

function triadConfidence(series: Prepared, i: number): number | null {
  const tsiNow = series.tsi[i];
  const stochNow = series.stoch[i];
  const rsiNow = series.rsi[i];
  if (tsiNow == null || stochNow == null || i < WARMUP) return null;
  const tsiPast = finite(series.tsi.slice(0, i + 1));
  const stochPast = finite(series.stoch.slice(0, i + 1));
  const rsiPast = finite(series.rsi.slice(0, i + 1));
  const tsiYear = finite(series.tsi.slice(Math.max(0, i - 11), i + 1));
  const stochYear = finite(series.stoch.slice(Math.max(0, i - 11), i + 1));
  if (tsiYear.length < 8 || stochYear.length < 8) return null;
  const lined =
    tsiNow <= 0 &&
    stochNow <= 25 &&
    nearLow(tsiNow, tsiPast, 0.2) &&
    nearLow(stochNow, stochPast, 0.2) &&
    nearLow(tsiNow, tsiYear, 0.15) &&
    nearLow(stochNow, stochYear, 0.15);
  if (!lined) return null;
  const yearScore = 1;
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

function signalAt(
  series: Prepared,
  i: number,
  variant: VariantId,
): { confidence: number; rsi: number } | null {
  const rsiNow = series.rsi[i];
  if (variant === "rsi") {
    if (rsiNow == null || rsiNow > 30 || i < WARMUP) return null;
    return { confidence: 78, rsi: rsiNow };
  }
  const confidence = triadConfidence(series, i);
  if (confidence == null || confidence < 78) return null;
  const close = series.months[i].close;
  if (variant === "trend") {
    const avg = series.sma10[i];
    if (avg == null || close <= avg) return null;
  }
  if (variant === "bollinger") {
    const band = series.lower[i];
    if (band == null || close > band) return null;
  }
  return { confidence, rsi: rsiNow ?? 50 };
}

export function performanceStats(curve: CurvePoint[]): {
  cagr: number | null;
  sharpe: number | null;
  maxDrawdown: number | null;
  endingEquity: number;
} {
  if (curve.length < 2) {
    return {
      cagr: null,
      sharpe: null,
      maxDrawdown: null,
      endingEquity: curve[0]?.equity ?? START,
    };
  }
  const first = curve[0];
  const last = curve[curve.length - 1];
  const years = (last.time - first.time) / (365.25 * 24 * 60 * 60 * 1000);
  const cagr =
    years > 0.5 && first.equity > 0 ? (last.equity / first.equity) ** (1 / years) - 1 : null;
  const returns: number[] = [];
  for (let i = 1; i < curve.length; i++) {
    const prev = curve[i - 1].equity;
    if (prev <= 0) continue;
    returns.push(curve[i].equity / prev - 1);
  }
  let sharpe: number | null = null;
  if (returns.length >= 12) {
    const mean = returns.reduce((sum, value) => sum + value, 0) / returns.length;
    const variance =
      returns.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (returns.length - 1);
    const deviation = Math.sqrt(variance);
    sharpe = deviation === 0 ? null : (mean / deviation) * Math.sqrt(12);
  }
  let peak = first.equity;
  let maxDrawdown = 0;
  for (const point of curve) {
    if (point.equity > peak) peak = point.equity;
    if (peak > 0) maxDrawdown = Math.min(maxDrawdown, point.equity / peak - 1);
  }
  return { cagr, sharpe, maxDrawdown, endingEquity: last.equity };
}

function priceAt(series: Prepared, key: string): number {
  const index = series.byKey.get(key);
  if (index != null) return series.months[index].close;
  let price = series.months[0].close;
  for (const month of series.months) {
    if (month.key > key) break;
    price = month.close;
  }
  return price;
}

type OpenLot = {
  symbol: string;
  shares: number;
  entry: number;
  target: number;
  entryTime: number;
};

function runVariant(names: Prepared[], clock: Month[], variant: VariantId): StudyRow {
  const bySymbol = new Map(names.map((series) => [series.symbol, series]));
  let cash = START;
  const open: OpenLot[] = [];
  const armed = new Map(names.map((series) => [series.symbol, true]));
  let wins = 0;
  const curve: CurvePoint[] = [];

  for (const month of clock) {
    for (let n = open.length - 1; n >= 0; n--) {
      const lot = open[n];
      const series = bySymbol.get(lot.symbol);
      if (!series) continue;
      for (const day of series.daily) {
        if (day.time <= lot.entryTime) continue;
        if (etMonthKey(day.time) > month.key) break;
        if (day.high >= lot.target) {
          cash += lot.shares * lot.target;
          wins += 1;
          open.splice(n, 1);
          break;
        }
      }
    }

    const candidates: { symbol: string; confidence: number; rsi: number; price: number; time: number }[] = [];
    for (const series of names) {
      const index = series.byKey.get(month.key);
      if (index == null) continue;
      const signal = signalAt(series, index, variant);
      if (!signal) {
        armed.set(series.symbol, true);
        continue;
      }
      if (!armed.get(series.symbol)) continue;
      if (open.some((lot) => lot.symbol === series.symbol)) continue;
      candidates.push({
        symbol: series.symbol,
        confidence: signal.confidence,
        rsi: signal.rsi,
        price: series.months[index].close,
        time: series.months[index].time,
      });
    }
    candidates.sort(
      (a, b) => b.confidence - a.confidence || a.rsi - b.rsi || a.symbol.localeCompare(b.symbol),
    );

    for (const candidate of candidates) {
      if (open.length >= MAX_OPEN) break;
      const market = open.reduce(
        (sum, lot) => sum + lot.shares * priceAt(bySymbol.get(lot.symbol)!, month.key),
        0,
      );
      const dollars = dollarsForConfidence(candidate.confidence, cash + market, cash);
      if (dollars <= 0) continue;
      cash -= dollars;
      open.push({
        symbol: candidate.symbol,
        shares: dollars / candidate.price,
        entry: candidate.price,
        target: candidate.price * 1.05,
        entryTime: candidate.time,
      });
      armed.set(candidate.symbol, false);
    }

    const market = open.reduce(
      (sum, lot) => sum + lot.shares * priceAt(bySymbol.get(lot.symbol)!, month.key),
      0,
    );
    curve.push({ time: month.time, equity: cash + market });
  }

  const entries = wins + open.length;
  const stats = performanceStats(curve);
  return {
    id: variant,
    label: LABEL[variant],
    rule: RULE[variant],
    ...stats,
    winRate: entries === 0 ? null : wins / entries,
    entries,
    curve,
  };
}

const LABEL: Record<VariantId, string> = {
  triad: "TRIAD",
  trend: "TRIAD + trend",
  bollinger: "TRIAD + band",
  rsi: "RSI ≤ 30",
};

const RULE: Record<VariantId, string> = {
  triad: "Monthly True Strength Index and Stoch RSI near their lows, confidence at least 78. Stake scales from 12% to 62%.",
  trend: "The TRIAD buy, and only when the monthly close is still above its 10-month average.",
  bollinger: "The TRIAD buy, and only when the monthly close is at or below the lower Bollinger band.",
  rsi: "Monthly RSI at or below 30, with no other oscillator. Every buy uses the 12% stake.",
};

function buyAndHold(spy: Prepared, clock: Month[]): StudyRow {
  const first = spy.months[spy.byKey.get(clock[0].key)!];
  const shares = START / first.close;
  const curve = clock.map((month) => ({
    time: month.time,
    equity: shares * priceAt(spy, month.key),
  }));
  const stats = performanceStats(curve);
  return {
    id: "spy",
    label: "Buy and hold SPY",
    rule: "The whole $10,000 buys SPY at the first month of the test and never sells.",
    ...stats,
    winRate: null,
    entries: 1,
    curve,
  };
}

function money(value: number): string {
  return `$${Math.round(value).toLocaleString("en-US")}`;
}

function loss(value: number | null): string {
  if (value == null) return "n/a";
  return `${(-value * 100).toFixed(1)}%`;
}

function rate(value: number | null): string {
  if (value == null) return "n/a";
  return `${(value * 100).toFixed(1)}%`;
}

function countPhrase(count: number): string {
  return count === 1 ? "1 entry" : `${count} entries`;
}

function sharpeText(value: number | null): string {
  return value == null ? "n/a" : value.toFixed(2);
}

function writeNote(rows: StudyRow[]): string {
  const spy = rows.find((row) => row.id === "spy");
  const base = rows.find((row) => row.id === "triad");
  const trend = rows.find((row) => row.id === "trend");
  const band = rows.find((row) => row.id === "bollinger");
  const rsi = rows.find((row) => row.id === "rsi");
  if (!spy || !base || !trend || !band || !rsi || base.sharpe == null) {
    return "The sample did not produce enough monthly returns to rank the rules.";
  }
  const active = [base, trend, band, rsi];
  const best = rows.reduce((lead, row) =>
    (row.sharpe ?? -Infinity) > (lead.sharpe ?? -Infinity) ? row : lead,
  );
  const bestActive = active.reduce((lead, row) =>
    (row.sharpe ?? -Infinity) > (lead.sharpe ?? -Infinity) ? row : lead,
  );
  const headline =
    best.id === "spy"
      ? `Buying and holding SPY had the highest Sharpe ratio, ${sharpeText(spy.sharpe)}. Unmodified TRIAD was ${sharpeText(base.sharpe)}, compounding at ${rate(base.cagr)} a year against ${rate(spy.cagr)} for SPY. The $10,000 book ended at ${money(base.endingEquity)} versus ${money(spy.endingEquity)}. The worst loss from a peak was ${loss(base.maxDrawdown)} for TRIAD and ${loss(spy.maxDrawdown)} for SPY. TRIAD stays in cash unless both oscillators are near a low, so the shallower loss is mostly money that was never invested.`
      : `${best.label} had the highest Sharpe ratio, ${sharpeText(best.sharpe)}, against ${sharpeText(base.sharpe)} for unmodified TRIAD and ${sharpeText(spy.sharpe)} for SPY. It compounded at ${rate(best.cagr)} a year and ended at ${money(best.endingEquity)}, against ${money(base.endingEquity)} and ${money(spy.endingEquity)}. The worst loss from a peak was ${loss(best.maxDrawdown)}, against ${loss(base.maxDrawdown)} for TRIAD and ${loss(spy.maxDrawdown)} for SPY.`;

  const mechanism =
    bestActive.id === "bollinger"
      ? `Among the rules that can sit in cash, the Bollinger filter had the highest Sharpe, ${sharpeText(band.sharpe)}, on ${countPhrase(band.entries)}. It keeps a TRIAD buy only when the monthly close is also about two standard deviations under its 20-month average, so a low oscillator in an ordinary month is skipped.`
      : bestActive.id === "trend"
        ? `Among the rules that can sit in cash, the 10-month trend filter had the highest Sharpe, ${sharpeText(trend.sharpe)}, on ${countPhrase(trend.entries)}. It keeps a TRIAD buy only when the close is still above that average.`
        : bestActive.id === "rsi"
          ? `Among the rules that can sit in cash, monthly RSI at or below 30 had the highest Sharpe, ${sharpeText(rsi.sharpe)}, on ${countPhrase(rsi.entries)}. It does not wait for True Strength Index and Stoch RSI to agree, and every buy is the same 12% stake.`
          : `Among the rules that can sit in cash, unmodified TRIAD had the highest Sharpe, ${sharpeText(base.sharpe)}, on ${countPhrase(base.entries)}. The price filters removed entries without improving the monthly path.`;
  const thin =
    bestActive.entries < 3
      ? " That Sharpe ratio rests on too few trades to treat as a stable estimate."
      : "";

  const rest = active
    .filter((row) => row.id !== bestActive.id)
    .map((row) =>
      row.entries < 3
        ? `${row.label} took ${countPhrase(row.entries)}. An oscillator low and that extra test rarely happen together, so the line is almost entirely cash.`
        : `${row.label} took ${countPhrase(row.entries)}, Sharpe ${sharpeText(row.sharpe)}, worst loss ${loss(row.maxDrawdown)}, ending ${money(row.endingEquity)}.`,
    )
    .join(" ");

  return [
    headline,
    mechanism + thin,
    rest,
    "Win rate is the share of entries that reached the +5% sale before the sample ended. It stays high if losers are never stopped and simply remain open, so the drawdown is the figure that shows those losers.",
    "The 10-month average is about 200 trading days, the band is the usual two standard deviations, and RSI 30 is the usual oversold line. Those settings were fixed before this run. The ranking is inside one window, the same window the rules are scored on. It explains the sample. It is not a forecast.",
  ].join(" ");
}

export function runStudy(input: {
  spy: Candle[];
  names: { symbol: string; daily: Candle[] }[];
}): StudyReport {
  const spy = prepare("SPY", input.spy);
  if (!spy) throw new Error("SPY history is too short for a 36-month warmup.");
  const names = input.names
    .map((row) => prepare(row.symbol, row.daily))
    .filter((row): row is Prepared => row != null);
  if (names.length < 8) throw new Error("Fewer than 8 names had enough monthly history.");
  const clock = spy.months.slice(WARMUP);
  const variants: VariantId[] = ["triad", "trend", "bollinger", "rsi"];
  const rows = [buyAndHold(spy, clock), ...variants.map((variant) => runVariant(names, clock, variant))];
  const best = rows.reduce((lead, row) =>
    (row.sharpe ?? -Infinity) > (lead.sharpe ?? -Infinity) ? row : lead,
  );
  const priced = names.map((series) => series.symbol);
  const missing = input.names.map((row) => row.symbol).filter((symbol) => !priced.includes(symbol));
  return {
    start: clock[0].time,
    end: clock[clock.length - 1].time,
    years: (clock[clock.length - 1].time - clock[0].time) / (365.25 * 24 * 60 * 60 * 1000),
    priced,
    missing,
    startingCash: START,
    bestId: best.id,
    rows,
    note: writeNote(rows),
  };
}
