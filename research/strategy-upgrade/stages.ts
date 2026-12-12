import type { SizingSpec } from "../../src/lib/strategy/sizing";
import { addDays, daysBetween } from "../time-limit/data";
import type { Market, Signal, Trade } from "./engine";
import { labelSignal, sessionIndex } from "./labels";
import type { Evals } from "./signals";
import { confirmedSignals, originalSignals, type ConfirmStats } from "./signals";
import { beatsBaseline, medianOf, PRIMARY, runSuite, scorecard, yearly, YEARS, type Candidate, type SuiteResult } from "./suite";

export const SIZINGS: { id: string; label: string; spec: SizingSpec }[] = [
  { id: "conf", label: "Confidence sizing (deployed, up to 62%)", spec: { kind: "confidence" } },
  { id: "fix10", label: "Fixed 10% of equity", spec: { kind: "fixed", fraction: 0.1 } },
  { id: "fix20", label: "Fixed 20% of equity", spec: { kind: "fixed", fraction: 0.2 } },
  { id: "cap20", label: "Confidence sizing capped at 20%", spec: { kind: "confidence-capped", cap: 0.2 } },
];

export type Family = "weekly" | "weekly-8w" | "monthly";
export const FAMILY_LABEL: Record<Family, string> = { weekly: "Weekly", "weekly-8w": "Weekly, 8-week limit", monthly: "Monthly" };
export const FAMILY_HOLD: Record<Family, number | null> = { weekly: null, "weekly-8w": 56, monthly: null };

export type StageRow = {
  stage: string;
  family: string;
  option: string;
  suite: SuiteResult;
  vsBase: ReturnType<typeof beatsBaseline> | null;
  extra?: Record<string, unknown>;
};

export type AllEvals = { weekly: Evals; monthly: Evals; weeklyTsi: Evals; weeklyStoch: Evals; monthlyTsi: Evals; monthlyStoch: Evals };

function famEvals(all: AllEvals, family: Family, variant: "both" | "tsi" | "stoch" = "both"): Evals {
  const monthly = family === "monthly";
  if (variant === "tsi") return monthly ? all.monthlyTsi : all.weeklyTsi;
  if (variant === "stoch") return monthly ? all.monthlyStoch : all.weeklyStoch;
  return monthly ? all.monthly : all.weekly;
}

/** Confidence buckets against the 8-week next-open +5% label, on every eligible buy bar. */
export function confidenceBuckets(market: Market, evals: Evals, dataEnd: string) {
  const index = sessionIndex(market);
  const buckets = [
    { id: "78-84", lo: 78, hi: 84 },
    { id: "85-91", lo: 85, hi: 91 },
    { id: "92-100", lo: 92, hi: 100 },
  ];
  const signals = originalSignals(evals);
  const rows = buckets.map((b) => ({ ...b, n: 0, hits: 0, censored: 0, ret: [] as number[], episodes: 0, episodeHits: 0 }));
  for (const [symbol, list] of Object.entries(signals)) {
    let prevBuy = false;
    for (const s of list) {
      if (!s.buy || s.date < "2019-11-29") {
        prevBuy = s.buy;
        continue;
      }
      const label = labelSignal(market, symbol, s, dataEnd, index);
      const row = rows.find((r) => s.confidence >= r.lo && s.confidence <= r.hi)!;
      if (label.hit == null) row.censored++;
      else {
        row.n++;
        if (label.hit) row.hits++;
        if (label.return56 != null) row.ret.push(label.return56 * 100);
        if (!prevBuy) {
          row.episodes++;
          if (label.hit) row.episodeHits++;
        }
      }
      prevBuy = true;
    }
  }
  const out = rows.map((r) => ({
    bucket: r.id,
    labeledBars: r.n,
    censoredBars: r.censored,
    hitRate: r.n ? r.hits / r.n : null,
    episodes: r.episodes,
    episodeHitRate: r.episodes ? r.episodeHits / r.episodes : null,
    medianReturn56: r.ret.length ? medianOf(r.ret) : null,
  }));
  const rates = out.map((r) => r.hitRate ?? 0);
  return { rows: out, monotonic: rates[0] < rates[1] && rates[1] < rates[2] };
}

function candidate(id: string, label: string, signals: Record<string, Signal[]>, hold: number | null, sizing: SizingSpec, reentry: "episode" | "every", changes: number): Candidate {
  return { id, label, signals, holdDays: hold, sizing, reentry, changes };
}

export function stageA(market: Market, all: AllEvals, dataEnd: string) {
  const rows: StageRow[] = [];
  const chosen: Record<Family, (typeof SIZINGS)[number]> = {} as never;
  for (const family of ["monthly", "weekly", "weekly-8w"] as Family[]) {
    const signals = originalSignals(famEvals(all, family));
    const suites = SIZINGS.map((s) =>
      runSuite(market, candidate(`${family}:${s.id}`, `${FAMILY_LABEL[family]}, ${s.label}`, signals, FAMILY_HOLD[family], s.spec, "episode", s.id === "conf" ? 0 : 1), dataEnd),
    );
    const base = suites[0];
    const scores = scorecard(suites);
    let pick = SIZINGS[0];
    let best = -Infinity;
    suites.forEach((suite, n) => {
      const vs = n === 0 ? null : beatsBaseline(suite, base, 0);
      rows.push({ stage: "A", family, option: SIZINGS[n].id, suite, vsBase: vs });
      const total = scores.find((s) => s.id === suite.candidate.id)!.total;
      if (vs?.adopt && total > best) {
        best = total;
        pick = SIZINGS[n];
      }
    });
    chosen[family] = pick;
  }
  return { rows, chosen };
}

export function stageB(market: Market, all: AllEvals, dataEnd: string, sizing: Record<Family, SizingSpec>) {
  const rows: StageRow[] = [];
  const chosen: Record<Family, { option: string; signals: Record<string, Signal[]>; reentry: "episode" | "every"; changes: number }> = {} as never;
  const confirmStats: Record<string, ConfirmStats> = {};
  for (const family of ["monthly", "weekly", "weekly-8w"] as Family[]) {
    const hold = FAMILY_HOLD[family];
    const evals = famEvals(all, family);
    const stoch = confirmedSignals(evals, "stoch-turn", 3);
    const tsi = confirmedSignals(evals, "tsi-rising", 3);
    confirmStats[`${family}:stoch-turn`] = stoch.stats;
    confirmStats[`${family}:tsi-rising`] = tsi.stats;
    const options: { option: string; label: string; signals: Record<string, Signal[]>; reentry: "episode" | "every" }[] = [
      { option: "original", label: "Original setup, one entry per episode", signals: originalSignals(evals), reentry: "episode" },
      { option: "reenter", label: "Original setup, re-enter any buy bar while flat (live desk)", signals: originalSignals(evals), reentry: "every" },
      { option: "stoch-turn", label: "Wait for Stoch RSI to turn up (3-bar expiry)", signals: stoch.signals, reentry: "episode" },
      { option: "tsi-rising", label: "Wait for TSI to rise (3-bar expiry)", signals: tsi.signals, reentry: "episode" },
      { option: "tsi-only", label: "TSI-only setup", signals: originalSignals(famEvals(all, family, "tsi")), reentry: "episode" },
      { option: "stoch-only", label: "Stoch RSI-only setup", signals: originalSignals(famEvals(all, family, "stoch")), reentry: "episode" },
    ];
    const suites = options.map((o) =>
      runSuite(market, candidate(`${family}:${o.option}`, `${FAMILY_LABEL[family]}, ${o.label}`, o.signals, hold, sizing[family], o.reentry, o.option === "original" ? 0 : 1), dataEnd),
    );
    const base = suites[0];
    const scores = scorecard(suites);
    let pick = { ...options[0], changes: 0 };
    let best = -Infinity;
    suites.forEach((suite, n) => {
      const vs = n === 0 ? null : beatsBaseline(suite, base, 5);
      rows.push({ stage: "B", family, option: options[n].option, suite, vsBase: vs, extra: { repeat: repeatEntries(suite.primaryFull.trades) } });
      const total = scores.find((s) => s.id === suite.candidate.id)!.total;
      if (vs?.adopt && total > best) {
        best = total;
        pick = { ...options[n], changes: 1 };
      }
    });
    chosen[family] = { option: pick.option, signals: pick.signals, reentry: pick.reentry, changes: pick.changes };
  }
  return { rows, chosen, confirmStats };
}

export function repeatEntries(trades: Trade[]) {
  const byTicker = new Map<string, { entries: number; pnl: number }>();
  for (const t of trades) {
    const row = byTicker.get(t.ticker) ?? { entries: 0, pnl: 0 };
    row.entries++;
    row.pnl += t.pnl;
    byTicker.set(t.ticker, row);
  }
  const list = [...byTicker].map(([ticker, v]) => ({ ticker, ...v })).sort((a, b) => b.entries - a.entries || b.pnl - a.pnl);
  return { tickers: list.length, maxEntriesOneTicker: list[0]?.entries ?? 0, top: list.slice(0, 5) };
}

/** Opportunity cost of time exits, using only prices after each exit. */
export function timeExitCost(market: Market, trades: Trade[], dataEnd: string, observeDays = 182) {
  const timed = trades.filter((t) => t.exitReason === "time");
  let reached = 0;
  let notReached = 0;
  let tooLittle = 0;
  let released = 0;
  let realized = 0;
  let forgone = 0;
  for (const t of timed) {
    released += t.proceeds;
    realized += t.pnl;
    const target = t.entryPrice * 1.05;
    const end = addDays(t.exitDate, observeDays);
    const map = market.candles.get(t.ticker)!;
    let hit = false;
    for (const [date, day] of map) {
      if (date > t.exitDate && date <= end && day.high >= target) {
        hit = true;
        break;
      }
    }
    if (hit) {
      reached++;
      forgone += t.quantity * (target - t.exitPrice);
    } else if (end > dataEnd) tooLittle++;
    else notReached++;
  }
  return {
    timeExits: timed.length,
    cashReleased: released,
    realizedPnl: realized,
    reachedTargetWithin182d: reached,
    notReachedWithin182d: notReached,
    tooLittleFollowUp: tooLittle,
    forgoneIfHeldToTarget: forgone,
  };
}

export function stageC(market: Market, dataEnd: string, sizing: Record<Family, SizingSpec>, entry: ReturnType<typeof stageB>["chosen"]) {
  const rows: StageRow[] = [];
  const holds: { family: Family; options: (number | null)[] }[] = [
    { family: "weekly", options: [null, 14, 28, 56] },
    { family: "monthly", options: [null, 56] },
  ];
  const chosen: Partial<Record<Family, number | null>> = {};
  for (const { family, options } of holds) {
    const pick = entry[family];
    const suites = options.map((h) =>
      runSuite(market, candidate(`${family}:hold-${h ?? "none"}`, `${FAMILY_LABEL[family]} (${pick.option}), ${h == null ? "no limit" : `${h / 7}-week limit`}`, pick.signals, h, sizing[family], pick.reentry, pick.changes + (h == null ? 0 : 1)), dataEnd),
    );
    const base = suites[0];
    let best: number | null = null;
    suites.forEach((suite, n) => {
      const vs = n === 0 ? null : beatsBaseline(suite, base, 5);
      rows.push({ stage: "C", family, option: `hold-${options[n] ?? "none"}`, suite, vsBase: vs, extra: { timeExitCost: timeExitCost(market, suite.primaryFull.trades, dataEnd) } });
      if (vs?.adopt && options[n] === 56) best = 56;
    });
    chosen[family] = best;
  }
  return { rows, chosen };
}

export function periodDependence(s: SuiteResult) {
  return Object.fromEntries(YEARS.map((y, i) => [y, yearly(s)[i]]));
}

export const primaryFull = (s: SuiteResult) => s.runs[PRIMARY].full;
export const yearsSpan = (from: string, to: string) => daysBetween(from, to) / 365.25;
