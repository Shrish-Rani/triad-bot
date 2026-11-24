import type { NewsRead } from "./headlines";
import { calcRsi, calcStochRsi, calcTsi } from "./indicators";
import { etMonthKey, etWeekKey, sessionCloseEt } from "./time";
import type { Candle } from "./types";

export type BookParams = {
  profitPct: number;
  stopPct: number | null;
};

export type BookTrade = {
  entryTime: number;
  exitTime: number;
  entryPrice: number;
  exitPrice: number;
  pnlPct: number;
  pnl: number;
  closed: boolean;
  exitReason: "profit" | "stop" | "news" | "open";
};

export type OscPoint = {
  time: number;
  close: number;
  rsi: number | null;
  tsi: number | null;
  tsiSignal: number | null;
  stochK: number | null;
  stochD: number | null;
};

export type BookResult = {
  trades: BookTrade[];
  weekly: OscPoint[];
  monthly: OscPoint[];
  totalReturnPct: number;
  endingValue: number;
  winRate: number | null;
  maxDrawdownPct: number;
  action: "buy" | "sell" | "hold" | "avoid";
  reasons: string[];
  openPnlPct: number | null;
  lastSignalTime: number | null;
  thresholds: {
    rsi: number | null;
    tsi: number | null;
    stochK: number | null;
  };
};

const STARTING = 1000;

type Bar = Candle & { startIndex: number; endIndex: number };

function percentile(sorted: number[], p: number): number {
  const i = (sorted.length - 1) * p;
  const lo = Math.floor(i);
  const hi = Math.ceil(i);
  if (lo === hi) return sorted[lo];
  return sorted[lo] * (hi - i) + sorted[hi] * (i - lo);
}

function jointGates(
  weekly: OscPoint[],
  end: number,
): { rsi: number; tsi: number; stochK: number } | null {
  const samples: { rsi: number; tsi: number; k: number }[] = [];
  const last = Math.min(end, weekly.length) - 8;
  for (let i = 1; i < last; i++) {
    const prev = weekly[i - 1]?.close;
    const close = weekly[i]?.close;
    const next = weekly[i + 1]?.close;
    if (prev == null || close == null || next == null) continue;
    if (!(close <= prev && close <= next)) continue;
    let peak = close;
    const stop = Math.min(weekly.length - 1, end - 1, i + 12);
    for (let j = i + 1; j <= stop; j++) peak = Math.max(peak, weekly[j].close);
    if (!(close > 0 && peak / close - 1 >= 0.08)) continue;
    const rsi = weekly[i].rsi;
    const tsi = weekly[i].tsi;
    const k = weekly[i].stochK;
    if (rsi == null || tsi == null || k == null) continue;
    samples.push({ rsi, tsi, k });
  }
  if (samples.length < 4) return null;
  const median = (xs: number[]) => {
    const sorted = [...xs].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)];
  };
  return {
    rsi: Math.min(35, median(samples.map((s) => s.rsi))),
    tsi: Math.min(0, median(samples.map((s) => s.tsi))),
    stochK: Math.min(20, median(samples.map((s) => s.k))),
  };
}

function band(
  values: (number | null)[],
  end: number,
  p: number,
): number | null {
  const pool: number[] = [];
  for (let i = 0; i < end && i < values.length; i++) {
    const v = values[i];
    if (v != null && Number.isFinite(v)) pool.push(v);
  }
  if (pool.length < 18) return null;
  pool.sort((a, b) => a - b);
  return percentile(pool, p);
}

function fold(
  daily: Candle[],
  keyOf: (time: number) => string,
): Bar[] {
  const out: Bar[] = [];
  let current: Bar | null = null;
  let key = "";
  for (let i = 0; i < daily.length; i++) {
    const bar = daily[i];
    const nextKey = keyOf(bar.time);
    if (!current || nextKey !== key) {
      if (current) out.push(current);
      key = nextKey;
      current = {
        ...bar,
        volume: bar.volume,
        startIndex: i,
        endIndex: i,
      };
      continue;
    }
    current.high = Math.max(current.high, bar.high);
    current.low = Math.min(current.low, bar.low);
    current.close = bar.close;
    current.time = bar.time;
    current.volume += bar.volume;
    current.endIndex = i;
  }
  if (current) out.push(current);
  return out;
}

function series(bars: Bar[]): OscPoint[] {
  const closes = bars.map((b) => b.close);
  const rsi = calcRsi(closes, 14);
  const { tsi, signal } = calcTsi(closes, 25, 13, 7);
  const { k, d } = calcStochRsi(closes, 14, 14, 3, 3);
  return bars.map((b, i) => ({
    time: b.time,
    close: b.close,
    rsi: rsi[i],
    tsi: tsi[i],
    tsiSignal: signal[i],
    stochK: k[i],
    stochD: d[i],
  }));
}

function monthIndexAt(months: Bar[], time: number): number {
  let idx = -1;
  for (let i = 0; i < months.length; i++) {
    if (months[i].time <= time) idx = i;
    else break;
  }
  return idx;
}

export function analyzeBook(
  daily: Candle[],
  news: NewsRead,
  params: BookParams,
  live?: { price: number; time: number },
): BookResult {
  const weeks = fold(daily, etWeekKey);
  const months = fold(daily, etMonthKey);
  const weekly = series(weeks);
  const monthly = series(months);
  const calibEnd = Math.max(60, weeks.length - 8);
  const joint = jointGates(weekly, calibEnd);
  const rsiGate = joint?.rsi ?? null;
  const tsiGate = joint?.tsi ?? null;
  const kGate = joint?.stochK ?? null;
  const monthCalib = Math.max(18, months.length - 2);
  const monthRsiBand = band(monthly.map((p) => p.rsi), monthCalib, 0.5);
  const monthTsiBand = band(monthly.map((p) => p.tsi), monthCalib, 0.5);
  const monthKBand = band(monthly.map((p) => p.stochK), monthCalib, 0.5);

  const empty: BookResult = {
    trades: [],
    weekly,
    monthly,
    totalReturnPct: 0,
    endingValue: STARTING,
    winRate: null,
    maxDrawdownPct: 0,
    action: "hold",
    reasons: ["Not enough weekly history to judge a relative low."],
    openPnlPct: null,
    lastSignalTime: null,
    thresholds: { rsi: null, tsi: null, stochK: null },
  };
  if (weeks.length < 60) return empty;

  let equity = STARTING;
  let peak = STARTING;
  let maxDd = 0;
  let armed = true;
  const trades: BookTrade[] = [];
  let open:
    | {
        entryPrice: number;
        entryTime: number;
        shares: number;
        equityBefore: number;
      }
    | null = null;

  const mark = (value: number) => {
    if (value > peak) peak = value;
    const dd = peak > 0 ? ((peak - value) / peak) * 100 : 0;
    if (dd > maxDd) maxDd = dd;
  };

  let lastBuyable = false;

  for (let i = 50; i < weeks.length; i++) {
    const week = weeks[i];
    const point = weekly[i];
    const prev = weekly[i - 1];
    const m = monthIndexAt(months, week.time);
    const mPoint = m >= 0 ? monthly[m] : null;
    const monthlyOk =
      mPoint != null &&
      monthRsiBand != null &&
      monthTsiBand != null &&
      monthKBand != null &&
      mPoint.rsi != null &&
      mPoint.tsi != null &&
      mPoint.stochK != null &&
      mPoint.rsi <= Math.min(monthRsiBand, 50) &&
      mPoint.tsi <= Math.min(monthTsiBand, 5) &&
      mPoint.stochK <= Math.min(monthKBand, 50);
    const atLow = (p: OscPoint | undefined) =>
      !!p &&
      rsiGate != null &&
      tsiGate != null &&
      kGate != null &&
      p.rsi != null &&
      p.tsi != null &&
      p.stochK != null &&
      p.rsi <= rsiGate &&
      p.tsi <= tsiGate &&
      p.stochK <= kGate;
    const clustered = atLow(point) || atLow(prev) || atLow(weekly[i - 2]);
    const stillBased =
      point.rsi != null &&
      point.tsi != null &&
      point.stochK != null &&
      point.rsi <= Math.min(45, (rsiGate ?? 35) + 8) &&
      point.tsi <= Math.min(8, (tsiGate ?? 0) + 8) &&
      point.stochK <= Math.min(40, (kGate ?? 20) + 15);
    const turned =
      (point.rsi != null && prev.rsi != null && point.rsi > prev.rsi) ||
      (point.tsi != null && prev.tsi != null && point.tsi > prev.tsi) ||
      (point.stochK != null && prev.stochK != null && point.stochK > prev.stochK);
    const buySignal = clustered && stillBased && turned && monthlyOk;
    lastBuyable = buySignal;

    const dayStart = week.startIndex;
    const dayEnd = week.endIndex;
    for (let d = dayStart; d <= dayEnd; d++) {
      const day = daily[d];
      const isLast = d === daily.length - 1;
      const priceNow = isLast && live ? live.price : day.close;
      const timeNow = isLast && live ? live.time : sessionCloseEt(day.time);

      if (open) {
        const target = open.entryPrice * (1 + params.profitPct / 100);
        const stop =
          params.stopPct != null
            ? open.entryPrice * (1 - params.stopPct / 100)
            : null;
        let exitPrice: number | null = null;
        let exitTime = sessionCloseEt(day.time);
        let exitReason: BookTrade["exitReason"] | null = null;

        if (stop != null && day.open <= stop) {
          exitPrice = day.open;
          exitReason = "stop";
        } else if (stop != null && day.low <= stop) {
          exitPrice = stop;
          exitReason = "stop";
        } else if (day.open >= target) {
          exitPrice = day.open;
          exitReason = "profit";
        } else if (day.high >= target) {
          exitPrice = target;
          exitReason = "profit";
        } else if (isLast && live && live.price >= target) {
          exitPrice = live.price;
          exitTime = live.time;
          exitReason = "profit";
        } else if (isLast && news.status === "adverse") {
          exitPrice = priceNow;
          exitTime = timeNow;
          exitReason = "news";
        }

        if (exitPrice != null && exitReason) {
          const proceeds = open.shares * exitPrice;
          trades.push({
            entryTime: open.entryTime,
            exitTime,
            entryPrice: open.entryPrice,
            exitPrice,
            pnlPct: (exitPrice / open.entryPrice - 1) * 100,
            pnl: proceeds - open.equityBefore,
            closed: true,
            exitReason,
          });
          equity = proceeds;
          open = null;
          armed = false;
          mark(equity);
          continue;
        }
        mark(open.shares * priceNow);
      }

      const weekClosedToday = d === dayEnd;
      const blocked = isLast && news.status === "adverse";
      if (!open && armed && weekClosedToday && buySignal && !blocked) {
        const entryPrice = isLast && live ? live.price : day.close;
        const entryTime = isLast && live ? live.time : sessionCloseEt(day.time);
        const shares = equity / entryPrice;
        open = {
          entryPrice,
          entryTime,
          shares,
          equityBefore: equity,
        };
        equity = 0;
        mark(shares * entryPrice);
      }
    }

    if (!open && !armed && point.rsi != null && point.rsi >= 50) {
      armed = true;
    }
  }

  const lastPrice = live?.price ?? daily[daily.length - 1].close;
  const held = open as {
    entryPrice: number;
    entryTime: number;
    shares: number;
    equityBefore: number;
  } | null;
  if (held) {
    const pnlPct = (lastPrice / held.entryPrice - 1) * 100;
    trades.push({
      entryTime: held.entryTime,
      exitTime: live?.time ?? sessionCloseEt(daily[daily.length - 1].time),
      entryPrice: held.entryPrice,
      exitPrice: lastPrice,
      pnlPct,
      pnl: held.shares * lastPrice - held.equityBefore,
      closed: false,
      exitReason: "open",
    });
    equity = held.shares * lastPrice;
  }
  mark(equity);

  const last = weekly[weekly.length - 1];
  const closedTrades = trades.filter((t) => t.closed);
  const wins = closedTrades.filter((t) => t.pnl > 0);
  const openTrade = trades.find((t) => !t.closed) ?? null;

  let action: BookResult["action"] = "hold";
  const reasons: string[] = [];
  const justClosed = trades.filter((t) => t.closed).at(-1);
  const justNow =
    justClosed != null &&
    Math.abs(justClosed.exitTime - (live?.time ?? daily[daily.length - 1].time)) <
      36 * 60 * 60 * 1000 &&
    (justClosed.exitReason === "profit" || justClosed.exitReason === "news");

  if (justNow && justClosed?.exitReason === "news" && news.headline) {
    action = "sell";
    reasons.push(
      `Adverse headline — ${news.headline.title}. Exit so the position does not sit through a news shock.`,
    );
  } else if (justNow && justClosed) {
    action = "sell";
    reasons.push(
      `Up ${justClosed.pnlPct.toFixed(1)}% from $${justClosed.entryPrice.toFixed(2)}. Taking the gain instead of waiting for a peak.`,
    );
  } else if (openTrade && news.status === "adverse" && news.headline) {
    action = "sell";
    reasons.push(
      `Adverse headline — ${news.headline.title}. Exit so the position does not sit through a news shock.`,
    );
  } else if (openTrade && openTrade.pnlPct >= params.profitPct) {
    action = "sell";
    reasons.push(
      `Up ${openTrade.pnlPct.toFixed(1)}% on a $${STARTING.toLocaleString()} book. Taking the gain instead of waiting for a peak.`,
    );
  } else if (
    openTrade &&
    Math.abs(openTrade.entryTime - (live?.time ?? daily[daily.length - 1].time)) <
      7 * 24 * 60 * 60 * 1000
  ) {
    action = "buy";
    reasons.push(
      `Entered $${openTrade.entryPrice.toFixed(2)} this week. Weekly RSI, True Strength Index, and Stoch RSI were all on historical lows. Holding for a ${params.profitPct}% gain.`,
    );
  } else if (openTrade) {
    action = "hold";
    reasons.push(
      `Open from $${openTrade.entryPrice.toFixed(2)}. Unrealized ${openTrade.pnlPct.toFixed(1)}% — waiting for ${params.profitPct}% or a damaging headline.`,
    );
  } else if (lastBuyable && news.status === "adverse" && news.headline) {
    action = "avoid";
    reasons.push(
      `Weekly RSI, True Strength Index, and Stoch RSI are at historical lows, but this headline blocks the buy: ${news.headline.title}`,
    );
  } else if (lastBuyable) {
    action = "buy";
    reasons.push(
      `Weekly RSI ${fmt(last.rsi)} is at or under its pre-surge low ${fmt(rsiGate)}.`,
      `True Strength Index ${fmt(last.tsi)} is at or under its pre-surge low ${fmt(tsiGate)}.`,
      `Stoch RSI ${fmt(last.stochK)} is at or under its pre-surge low ${fmt(kGate)}.`,
      "Monthly RSI, True Strength Index, and Stoch RSI are also in their lower band, and at least one weekly oscillator has turned up.",
    );
  } else {
    reasons.push(
      "Weekly RSI, True Strength Index, and Stoch RSI are not all sitting on historical relative lows together.",
    );
  }

  return {
    trades,
    weekly,
    monthly,
    totalReturnPct: ((equity - STARTING) / STARTING) * 100,
    endingValue: equity,
    winRate: closedTrades.length ? (wins.length / closedTrades.length) * 100 : null,
    maxDrawdownPct: maxDd,
    action,
    reasons,
    openPnlPct: openTrade ? openTrade.pnlPct : null,
    lastSignalTime: trades.length ? trades[trades.length - 1].entryTime : null,
    thresholds: { rsi: rsiGate, tsi: tsiGate, stochK: kGate },
  };
}

function fmt(n: number | null): string {
  return n == null ? "—" : n.toFixed(1);
}

export function refineTradesWithHourly(
  trades: BookTrade[],
  hourly: Candle[],
): BookTrade[] {
  if (!hourly.length) return trades;
  return trades.map((trade) => {
    let entryTime = trade.entryTime;
    let exitTime = trade.exitTime;
    let bestEntry: Candle | null = null;
    for (const bar of hourly) {
      if (bar.time <= trade.entryTime) bestEntry = bar;
      else break;
    }
    if (bestEntry && trade.entryTime - bestEntry.time < 18 * 60 * 60 * 1000) {
      entryTime = bestEntry.time;
    }
    if (trade.closed && trade.exitReason !== "news") {
      const hit = hourly.find(
        (bar) => bar.time >= entryTime && bar.high >= trade.exitPrice - 1e-6,
      );
      if (hit && hit.time <= trade.exitTime + 5 * 24 * 60 * 60 * 1000) {
        exitTime = hit.time;
      }
    }
    return { ...trade, entryTime, exitTime };
  });
}
