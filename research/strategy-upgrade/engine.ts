import { positionDollars, type SizingSpec } from "../../src/lib/strategy/sizing";
import type { Candle } from "../../src/lib/types";
import { addDays, daysBetween, etDate } from "../time-limit/data";

export type Fill = "close" | "open";
export type Signal = {
  /** Unique per symbol and bar, used by rankers. */
  id: string;
  date: string;
  index: number;
  buy: boolean;
  confidence: number;
  rsi: number | null;
  tsi: number | null;
  stoch: number | null;
};
export type EngineSymbol = { symbol: string; daily: Candle[]; signals: Signal[] };
export type Ranker = (a: { symbol: string; signal: Signal }, b: { symbol: string; signal: Signal }) => number;

export type RunSpec = {
  id: string;
  from: string;
  to: string;
  holdDays: number | null;
  fill: Fill;
  sizing: SizingSpec;
  /** Applied against the trade on market fills (entries, time exits). Limit target fills get none. */
  slippageBp: number;
  /** "exact" credits the target price even on a gap (prior reports); "gap" fills at the open when it gaps through. */
  targetFill: "exact" | "gap";
  /** "episode": no re-entry until a non-buy bar; "every": any buy bar while not held (live desk). */
  reentry: "episode" | "every";
  ranker?: Ranker;
  startCash?: number;
  maxOpen?: number;
  targetPct?: number;
};

export type ExitReason = "target" | "target-gap" | "time" | "open at end";
export type Trade = {
  run: string;
  ticker: string;
  signalId: string;
  signalDate: string;
  confidence: number;
  signalTsi: number | null;
  signalStoch: number | null;
  signalRsi: number | null;
  entryDate: string;
  entryPrice: number;
  quantity: number;
  cost: number;
  allocationPct: number;
  deadline: string | null;
  exitDate: string;
  exitPrice: number;
  exitReason: ExitReason;
  proceeds: number;
  pnl: number;
  returnPct: number;
  daysHeld: number;
};
export type DayRow = {
  date: string;
  equity: number;
  cash: number;
  invested: number;
  open: number;
  /** Largest single position as a share of equity. */
  maxName: number;
};
export type Skip = { date: string; ticker: string; reason: "cash" | "slots"; confidence: number; episode: number };
export type RunResult = { spec: RunSpec; trades: Trade[]; days: DayRow[]; skips: Skip[]; unfilledAtEnd: string[] };

type Lot = {
  symbol: string;
  shares: number;
  entryPrice: number;
  target: number;
  entryDate: string;
  deadline: string | null;
  cost: number;
  allocationPct: number;
  signal: Signal;
};
type Candidate = { symbol: string; signal: Signal; episode: number };

const EPS = 0.005 + 1e-9;

export const confidenceRanker: Ranker = (a, b) =>
  b.signal.confidence - a.signal.confidence ||
  (a.signal.rsi ?? 50) - (b.signal.rsi ?? 50) ||
  a.symbol.localeCompare(b.symbol);

export type Market = { candles: Map<string, Map<string, Candle>>; sessions: string[] };
export type Prepared = Market & { signalsByDate: Map<string, { symbol: string; signal: Signal }[]> };

/** Index the frozen candles once; every run and variant reuses it. */
export function indexMarket(series: { symbol: string; daily: Candle[] }[]): Market {
  const candles = new Map<string, Map<string, Candle>>();
  const sessions = new Set<string>();
  for (const { symbol, daily } of series) {
    const map = new Map<string, Candle>();
    for (const day of daily) {
      const date = etDate(day.time);
      map.set(date, day);
      sessions.add(date);
    }
    candles.set(symbol, map);
  }
  return { candles, sessions: [...sessions].sort() };
}

export function withSignals(market: Market, signals: Record<string, Signal[]>): Prepared {
  const signalsByDate = new Map<string, { symbol: string; signal: Signal }[]>();
  for (const symbol of market.candles.keys()) {
    for (const signal of signals[symbol] ?? []) {
      const bucket = signalsByDate.get(signal.date) ?? [];
      bucket.push({ symbol, signal });
      signalsByDate.set(signal.date, bucket);
    }
  }
  return { ...market, signalsByDate };
}

export function prepare(symbols: EngineSymbol[]): Prepared {
  return withSignals(indexMarket(symbols), Object.fromEntries(symbols.map((s) => [s.symbol, s.signals])));
}

export function simulate(prepared: Prepared, spec: RunSpec): RunResult {
  const startCash = spec.startCash ?? 10_000;
  const maxOpen = spec.maxOpen ?? 10;
  const targetMult = 1 + (spec.targetPct ?? 5) / 100;
  const slip = spec.slippageBp / 10_000;
  const ranker = spec.ranker ?? confidenceRanker;
  const { candles, signalsByDate } = prepared;
  const calendar = prepared.sessions.filter((d) => d >= spec.from && d <= spec.to);

  let cash = startCash;
  const open: Lot[] = [];
  const trades: Trade[] = [];
  const days: DayRow[] = [];
  const skips: Skip[] = [];
  const lastClose = new Map<string, number>();
  const armed = new Map<string, boolean>();
  const episode = new Map<string, number>();
  const lastWasBuy = new Map<string, boolean>();
  let pending: Candidate[] = [];
  let costIn = 0;
  let proceedsOut = 0;

  const marketValue = (priceOf: (symbol: string) => number | undefined) =>
    open.reduce((sum, lot) => sum + lot.shares * (priceOf(lot.symbol) ?? lastClose.get(lot.symbol) ?? lot.entryPrice), 0);

  const close = (lot: Lot, date: string, price: number, reason: ExitReason) => {
    const proceeds = lot.shares * price;
    trades.push({
      run: spec.id,
      ticker: lot.symbol,
      signalId: lot.signal.id,
      signalDate: lot.signal.date,
      confidence: lot.signal.confidence,
      signalTsi: lot.signal.tsi,
      signalStoch: lot.signal.stoch,
      signalRsi: lot.signal.rsi,
      entryDate: lot.entryDate,
      entryPrice: lot.entryPrice,
      quantity: lot.shares,
      cost: lot.cost,
      allocationPct: lot.allocationPct,
      deadline: lot.deadline,
      exitDate: date,
      exitPrice: price,
      exitReason: reason,
      proceeds,
      pnl: proceeds - lot.cost,
      returnPct: (price / lot.entryPrice - 1) * 100,
      daysHeld: daysBetween(lot.entryDate, date),
    });
    if (reason !== "open at end") {
      cash += proceeds;
      proceedsOut += proceeds;
      open.splice(open.indexOf(lot), 1);
    }
  };

  const exits = (date: string, sameSessionEntries: boolean) => {
    for (const lot of [...open].sort((a, b) => a.symbol.localeCompare(b.symbol))) {
      const day = candles.get(lot.symbol)!.get(date);
      if (!day) continue;
      const entered = lot.entryDate === date;
      if (entered && !sameSessionEntries) continue;
      if (spec.targetFill === "gap" && !entered && day.open >= lot.target) close(lot, date, day.open, "target-gap");
      else if (day.high >= lot.target) close(lot, date, lot.target, "target");
      else if (!entered && lot.deadline != null && date >= lot.deadline) close(lot, date, day.close * (1 - slip), "time");
    }
  };

  const enter = (date: string, ranked: Candidate[], priceOf: (symbol: string) => number) => {
    for (const candidate of ranked) {
      if (open.some((lot) => lot.symbol === candidate.symbol)) continue;
      const skip = (reason: Skip["reason"]) =>
        skips.push({ date, ticker: candidate.symbol, reason, confidence: candidate.signal.confidence, episode: candidate.episode });
      if (open.length >= maxOpen) {
        skip("slots");
        continue;
      }
      const equity = cash + marketValue((symbol) => (candles.get(symbol)!.has(date) ? priceOf(symbol) : undefined));
      const dollars = positionDollars(spec.sizing, candidate.signal.confidence, equity, cash);
      if (dollars <= 0) {
        skip("cash");
        continue;
      }
      const price = priceOf(candidate.symbol) * (1 + slip);
      cash -= dollars;
      costIn += dollars;
      open.push({
        symbol: candidate.symbol,
        shares: dollars / price,
        entryPrice: price,
        target: price * targetMult,
        entryDate: date,
        deadline: spec.holdDays == null ? null : addDays(date, spec.holdDays),
        cost: dollars,
        allocationPct: (dollars / equity) * 100,
        signal: candidate.signal,
      });
      armed.set(candidate.symbol, false);
    }
  };

  const readSignals = (date: string): Candidate[] => {
    const out: Candidate[] = [];
    for (const { symbol, signal } of signalsByDate.get(date) ?? []) {
      if (!signal.buy) {
        armed.set(symbol, true);
        lastWasBuy.set(symbol, false);
        continue;
      }
      if (!lastWasBuy.get(symbol)) episode.set(symbol, (episode.get(symbol) ?? 0) + 1);
      lastWasBuy.set(symbol, true);
      if (spec.reentry === "episode" && armed.get(symbol) === false) continue;
      if (open.some((lot) => lot.symbol === symbol)) continue;
      out.push({ symbol, signal, episode: episode.get(symbol)! });
    }
    return out;
  };
  const rank = (list: Candidate[]) => [...list].sort(ranker);

  for (const date of calendar) {
    if (spec.fill === "open") {
      const ready = pending.filter((c) => candles.get(c.symbol)!.has(date));
      pending = pending.filter((c) => !candles.get(c.symbol)!.has(date));
      enter(date, rank(ready), (symbol) => candles.get(symbol)!.get(date)!.open);
      exits(date, true);
      for (const [symbol, map] of candles) {
        const day = map.get(date);
        if (day) lastClose.set(symbol, day.close);
      }
      for (const candidate of readSignals(date)) {
        pending = pending.filter((c) => c.symbol !== candidate.symbol);
        pending.push(candidate);
      }
    } else {
      for (const [symbol, map] of candles) {
        const day = map.get(date);
        if (day) lastClose.set(symbol, day.close);
      }
      exits(date, false);
      enter(date, rank(readSignals(date)), (symbol) => candles.get(symbol)!.get(date)!.close);
    }

    let invested = 0;
    let biggest = 0;
    for (const lot of open) {
      const value = lot.shares * (lastClose.get(lot.symbol) ?? lot.entryPrice);
      invested += value;
      biggest = Math.max(biggest, value);
    }
    const equity = cash + invested;
    if (cash < -EPS) throw new Error(`${spec.id}: negative cash ${cash} on ${date}`);
    if (open.length > maxOpen) throw new Error(`${spec.id}: ${open.length} open on ${date}`);
    if (new Set(open.map((lot) => lot.symbol)).size !== open.length) throw new Error(`${spec.id}: duplicate lot on ${date}`);
    days.push({ date, equity, cash, invested, open: open.length, maxName: equity > 0 ? biggest / equity : 0 });
  }

  const final = calendar[calendar.length - 1];
  for (const lot of [...open].sort((a, b) => a.symbol.localeCompare(b.symbol))) {
    close(lot, final, lastClose.get(lot.symbol) ?? lot.entryPrice, "open at end");
  }
  const reconciled = startCash - costIn + proceedsOut;
  if (Math.abs(reconciled - cash) > 0.01) throw new Error(`${spec.id}: cash ${cash} does not reconcile to ${reconciled}`);
  return { spec, trades, days, skips, unfilledAtEnd: pending.map((c) => c.symbol) };
}

export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export function maxDrawdown(days: DayRow[]): number {
  let peak = -Infinity;
  let worst = 0;
  for (const day of days) {
    peak = Math.max(peak, day.equity);
    if (peak > 0) worst = Math.min(worst, day.equity / peak - 1);
  }
  return worst;
}

export type Summary = {
  run: string;
  endingEquity: number;
  totalReturnPct: number;
  maxDrawdownPct: number;
  entries: number;
  closed: number;
  medianClosedHold: number | null;
  targetExits: number;
  gapTargetExits: number;
  headlineExits: "N/A";
  timeExits: number;
  openAtEnd: number;
  avgCashPct: number;
  cashStarvedDays: number;
  cashStarvedPct: number;
  sessions: number;
  skippedCashBars: number;
  skippedSlotBars: number;
  skippedCashEpisodes: number;
  skippedSlotEpisodes: number;
  maxNamePct: number;
  avgPositionPct: number;
  entriesPerYear: number;
  /** Return if the five largest winning trades had made nothing. */
  returnWithoutTop5Pct: number;
  /** Share of total P&L from the three most profitable tickers. */
  top3TickerPnlShare: number | null;
};

export function summarize(result: RunResult): Summary {
  const { trades, days, skips, spec } = result;
  const start = spec.startCash ?? 10_000;
  const closed = trades.filter((t) => t.exitReason !== "open at end");
  const last = days[days.length - 1];
  const episodes = (reason: Skip["reason"]) =>
    new Set(skips.filter((s) => s.reason === reason).map((s) => `${s.ticker}#${s.episode}`)).size;
  const years = Math.max(daysBetween(days[0].date, last.date) / 365.25, 1 / 365.25);
  const top5 = [...trades].sort((a, b) => b.pnl - a.pnl).slice(0, 5).filter((t) => t.pnl > 0).reduce((s, t) => s + t.pnl, 0);
  const byTicker = new Map<string, number>();
  for (const t of trades) byTicker.set(t.ticker, (byTicker.get(t.ticker) ?? 0) + t.pnl);
  const totalPnl = last.equity - start;
  const top3 = [...byTicker.values()].sort((a, b) => b - a).slice(0, 3).reduce((s, v) => s + v, 0);
  return {
    run: spec.id,
    endingEquity: last.equity,
    totalReturnPct: (last.equity / start - 1) * 100,
    maxDrawdownPct: maxDrawdown(days) * 100,
    entries: trades.length,
    closed: closed.length,
    medianClosedHold: median(closed.map((t) => t.daysHeld)),
    targetExits: closed.filter((t) => t.exitReason === "target" || t.exitReason === "target-gap").length,
    gapTargetExits: closed.filter((t) => t.exitReason === "target-gap").length,
    headlineExits: "N/A",
    timeExits: closed.filter((t) => t.exitReason === "time").length,
    openAtEnd: trades.length - closed.length,
    avgCashPct: (days.reduce((s, d) => s + (d.equity > 0 ? d.cash / d.equity : 1), 0) / days.length) * 100,
    cashStarvedDays: days.filter((d) => d.cash < 50).length,
    cashStarvedPct: (days.filter((d) => d.cash < 50).length / days.length) * 100,
    sessions: days.length,
    skippedCashBars: skips.filter((s) => s.reason === "cash").length,
    skippedSlotBars: skips.filter((s) => s.reason === "slots").length,
    skippedCashEpisodes: episodes("cash"),
    skippedSlotEpisodes: episodes("slots"),
    maxNamePct: Math.max(0, ...days.map((d) => d.maxName)) * 100,
    avgPositionPct: trades.length ? trades.reduce((s, t) => s + t.allocationPct, 0) / trades.length : 0,
    entriesPerYear: trades.length / years,
    returnWithoutTop5Pct: ((last.equity - top5) / start - 1) * 100,
    top3TickerPnlShare: totalPnl > 0 ? top3 / totalPnl : null,
  };
}
