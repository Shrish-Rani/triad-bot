import { addDays, daysBetween, etDate } from "./data";
import type { SignalBar } from "./signals";
import { dollarsForConfidence } from "./strategies/weekly-3a47932/sizing";
import type { Candle } from "./strategies/weekly-3a47932/types";

export type Fill = "close" | "open";
export type EngineSymbol = { symbol: string; daily: Candle[]; signals: SignalBar[] };
export type RunSpec = {
  id: string;
  /** Inclusive New York dates. Signals and sessions before `from` are warm-up only. */
  from: string;
  to: string;
  /** Calendar days after the entry date; null means no limit. */
  holdDays: number | null;
  fill: Fill;
  startCash?: number;
  maxOpen?: number;
  targetPct?: number;
};

export type ExitReason = "target" | "time" | "open at end";
export type Trade = {
  run: string;
  ticker: string;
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
  /** Market value of lots held more than 56 calendar days. */
  stale: number;
};
export const STALE_DAYS = 56;
export type Skip = {
  date: string;
  ticker: string;
  reason: "cash" | "slots";
  confidence: number;
  /** Consecutive buy bars on one symbol share an episode number. */
  episode: number;
};
export type RunResult = {
  spec: Required<RunSpec>;
  trades: Trade[];
  days: DayRow[];
  skips: Skip[];
  unfilledAtEnd: string[];
};

type Lot = {
  symbol: string;
  shares: number;
  entryPrice: number;
  target: number;
  entryDate: string;
  deadline: string | null;
  cost: number;
  allocationPct: number;
  signal: SignalBar;
};
type Candidate = { symbol: string; signal: SignalBar; episode: number };

/** dollarsForConfidence rounds to the nearest cent, so a full-cash buy can overshoot by half a cent. */
const EPS = 0.005 + 1e-9;

function rankCandidates(list: Candidate[]): Candidate[] {
  return [...list].sort(
    (a, b) =>
      b.signal.confidence - a.signal.confidence ||
      (a.signal.rsi ?? 50) - (b.signal.rsi ?? 50) ||
      a.symbol.localeCompare(b.symbol),
  );
}

/**
 * One paper book over one window.
 *
 * Same-close fill, per session:
 *   1. Mark every symbol at today's close.
 *   2. Exits for lots entered before today: +target when the high reaches it, credited at the
 *      exact target; otherwise a time exit at today's close once today is on or after the
 *      deadline. Target wins when both apply. Proceeds go to cash immediately.
 *   3. Entries for bars that completed today, ranked by confidence desc, RSI asc, symbol,
 *      sized from the cash left after step 2 and equity at today's close, filled at the close.
 *
 * Next-open fill: a signal at today's close is queued and filled at the symbol's next
 * session open, ranked and sized at that open. The same-session target can then fire when the
 * high reaches open x 1.05, which the daily bar can only print after the open.
 */
export function simulate(symbols: EngineSymbol[], input: RunSpec): RunResult {
  const spec: Required<RunSpec> = { startCash: 10_000, maxOpen: 10, targetPct: 5, ...input };
  const targetMult = 1 + spec.targetPct / 100;
  const candles = new Map<string, Map<string, Candle>>();
  const sessions = new Set<string>();
  const signalsByDate = new Map<string, { symbol: string; signal: SignalBar }[]>();
  for (const { symbol, daily, signals } of symbols) {
    const map = new Map<string, Candle>();
    for (const day of daily) {
      const date = etDate(day.time);
      map.set(date, day);
      if (date >= spec.from && date <= spec.to) sessions.add(date);
    }
    candles.set(symbol, map);
    for (const signal of signals) {
      if (signal.date < spec.from || signal.date > spec.to) continue;
      const bucket = signalsByDate.get(signal.date) ?? [];
      bucket.push({ symbol, signal });
      signalsByDate.set(signal.date, bucket);
    }
  }
  const calendar = [...sessions].sort();

  let cash = spec.startCash;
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
      if (day.high >= lot.target) close(lot, date, lot.target, "target");
      else if (!entered && lot.deadline != null && date >= lot.deadline) close(lot, date, day.close, "time");
    }
  };

  const enter = (date: string, ranked: Candidate[], priceOf: (symbol: string) => number) => {
    for (const candidate of ranked) {
      if (open.some((lot) => lot.symbol === candidate.symbol)) continue;
      const skip = (reason: Skip["reason"]) =>
        skips.push({ date, ticker: candidate.symbol, reason, confidence: candidate.signal.confidence, episode: candidate.episode });
      if (open.length >= spec.maxOpen) {
        skip("slots");
        continue;
      }
      const equity = cash + marketValue((symbol) => (candles.get(symbol)!.has(date) ? priceOf(symbol) : undefined));
      const dollars = dollarsForConfidence(candidate.signal.confidence, equity, cash);
      if (dollars <= 0) {
        skip("cash");
        continue;
      }
      const price = priceOf(candidate.symbol);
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

  /** Applies today's completed bars to the armed state and returns the entries they trigger. */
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
      if (armed.get(symbol) === false) continue;
      if (open.some((lot) => lot.symbol === symbol)) continue;
      out.push({ symbol, signal, episode: episode.get(symbol)! });
    }
    return out;
  };

  for (const date of calendar) {
    if (spec.fill === "open") {
      const ready = pending.filter((c) => candles.get(c.symbol)!.has(date));
      pending = pending.filter((c) => !candles.get(c.symbol)!.has(date));
      enter(date, rankCandidates(ready), (symbol) => candles.get(symbol)!.get(date)!.open);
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
      enter(date, rankCandidates(readSignals(date)), (symbol) => candles.get(symbol)!.get(date)!.close);
    }

    const invested = marketValue(() => undefined);
    if (cash < -EPS) throw new Error(`${spec.id}: negative cash ${cash} on ${date}`);
    if (open.length > spec.maxOpen) throw new Error(`${spec.id}: ${open.length} open on ${date}`);
    if (new Set(open.map((lot) => lot.symbol)).size !== open.length) throw new Error(`${spec.id}: duplicate lot on ${date}`);
    const stale = open
      .filter((lot) => daysBetween(lot.entryDate, date) > STALE_DAYS)
      .reduce((sum, lot) => sum + lot.shares * (lastClose.get(lot.symbol) ?? lot.entryPrice), 0);
    days.push({ date, equity: cash + invested, cash, invested, open: open.length, stale });
  }

  const final = calendar[calendar.length - 1];
  for (const lot of [...open].sort((a, b) => a.symbol.localeCompare(b.symbol))) {
    close(lot, final, lastClose.get(lot.symbol) ?? lot.entryPrice, "open at end");
  }
  const reconciled = spec.startCash - costIn + proceedsOut;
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
  filledEntries: number;
  closedTrades: number;
  medianDaysHeldClosed: number | null;
  targetExits: number;
  headlineExits: "N/A";
  timeExits: number;
  openAtEnd: number;
  avgCashPctOfEquity: number;
  avgStalePctOfEquity: number;
  daysCashUnder50: number;
  sessions: number;
  skippedCashSignalBars: number;
  skippedSlotSignalBars: number;
  skippedCashEpisodes: number;
  skippedSlotEpisodes: number;
  unfilledAtEnd: number;
};

export function summarize(result: RunResult): Summary {
  const { trades, days, skips, spec } = result;
  const closed = trades.filter((t) => t.exitReason !== "open at end");
  const last = days[days.length - 1];
  const episodes = (reason: Skip["reason"]) =>
    new Set(skips.filter((s) => s.reason === reason).map((s) => `${s.ticker}#${s.episode}`)).size;
  return {
    run: spec.id,
    endingEquity: last.equity,
    totalReturnPct: (last.equity / spec.startCash - 1) * 100,
    maxDrawdownPct: maxDrawdown(days) * 100,
    filledEntries: trades.length,
    closedTrades: closed.length,
    medianDaysHeldClosed: median(closed.map((t) => t.daysHeld)),
    targetExits: closed.filter((t) => t.exitReason === "target").length,
    headlineExits: "N/A",
    timeExits: closed.filter((t) => t.exitReason === "time").length,
    openAtEnd: trades.length - closed.length,
    avgCashPctOfEquity: (days.reduce((sum, d) => sum + (d.equity > 0 ? d.cash / d.equity : 1), 0) / days.length) * 100,
    avgStalePctOfEquity: (days.reduce((sum, d) => sum + (d.equity > 0 ? d.stale / d.equity : 0), 0) / days.length) * 100,
    daysCashUnder50: days.filter((d) => d.cash < 50).length,
    sessions: days.length,
    skippedCashSignalBars: skips.filter((s) => s.reason === "cash").length,
    skippedSlotSignalBars: skips.filter((s) => s.reason === "slots").length,
    skippedCashEpisodes: episodes("cash"),
    skippedSlotEpisodes: episodes("slots"),
    unfilledAtEnd: result.unfilledAtEnd.length,
  };
}
