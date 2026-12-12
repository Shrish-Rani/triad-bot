import { readFileSync } from "node:fs";
import path from "node:path";
import type { SizingSpec } from "../../src/lib/strategy/sizing";
import { daysBetween, etDate } from "../time-limit/data";
import { maxDrawdown, simulate, summarize, withSignals, type Market, type Ranker, type RunResult, type Signal, type Summary } from "./engine";

export const FULL_FROM = "2019-11-29";
export const FRESH_FROM = "2024-12-11";
export const YEARS = [2020, 2021, 2022, 2023, 2024, 2025, 2026];

export type Exec = { id: string; label: string; fill: "open" | "close"; slippageBp: number; targetFill: "exact" | "gap" };
export const EXECS: Exec[] = [
  { id: "open5", label: "Next open +5 bp (primary)", fill: "open", slippageBp: 5, targetFill: "gap" },
  { id: "open0", label: "Next open, 0 bp", fill: "open", slippageBp: 0, targetFill: "gap" },
  { id: "open25", label: "Next open +25 bp", fill: "open", slippageBp: 25, targetFill: "gap" },
  { id: "close", label: "Same close (prior-report crediting)", fill: "close", slippageBp: 0, targetFill: "exact" },
];
export const PRIMARY = "open5";

export type Candidate = {
  id: string;
  label: string;
  signals: Record<string, Signal[]>;
  holdDays: number | null;
  sizing: SizingSpec;
  reentry: "episode" | "every";
  ranker?: Ranker;
  /** Rule changes relative to the closest original baseline, for the simplicity tie-break. */
  changes: number;
};

export type Window = { id: string; from: string; to: string };
export function windows(dataEnd: string): Window[] {
  return [
    { id: "full", from: FULL_FROM, to: dataEnd },
    { id: "fresh", from: FRESH_FROM, to: dataEnd },
    ...YEARS.map((y) => ({ id: `y${y}`, from: `${y}-01-01`, to: y === 2026 ? dataEnd : `${y}-12-31` })),
  ];
}

export type SuiteResult = {
  candidate: Candidate;
  runs: Record<string, Record<string, Summary>>;
  primaryFull: RunResult;
  primaryFresh: RunResult;
};

export function runSuite(market: Market, candidate: Candidate, dataEnd: string, execs = EXECS): SuiteResult {
  const prepared = withSignals(market, candidate.signals);
  const runs: Record<string, Record<string, Summary>> = {};
  let primaryFull: RunResult | null = null;
  let primaryFresh: RunResult | null = null;
  for (const exec of execs) {
    runs[exec.id] = {};
    for (const w of windows(dataEnd)) {
      const result = simulate(prepared, {
        id: `${candidate.id}|${exec.id}|${w.id}`,
        from: w.from,
        to: w.to,
        holdDays: candidate.holdDays,
        fill: exec.fill,
        sizing: candidate.sizing,
        slippageBp: exec.slippageBp,
        targetFill: exec.targetFill,
        reentry: candidate.reentry,
        ranker: candidate.ranker,
      });
      runs[exec.id][w.id] = summarize(result);
      if (exec.id === PRIMARY && w.id === "full") primaryFull = result;
      if (exec.id === PRIMARY && w.id === "fresh") primaryFresh = result;
    }
  }
  return { candidate, runs, primaryFull: primaryFull!, primaryFresh: primaryFresh! };
}

export function yearly(s: SuiteResult, exec = PRIMARY): number[] {
  return YEARS.map((y) => s.runs[exec][`y${y}`].totalReturnPct);
}

export type Score = {
  id: string;
  label: string;
  metrics: Record<string, number>;
  points: Record<string, number>;
  total: number;
  gated: string | null;
  changes: number;
};

const METRICS: { key: string; weight: number; higher: boolean; get: (s: SuiteResult) => number }[] = [
  { key: "medianYear", weight: 15, higher: true, get: (s) => medianOf(yearly(s)) },
  { key: "worstYear", weight: 15, higher: true, get: (s) => Math.min(...yearly(s)) },
  { key: "maxDrawdown", weight: 20, higher: true, get: (s) => s.runs[PRIMARY].full.maxDrawdownPct },
  { key: "fillRobustness", weight: 15, higher: true, get: (s) => Math.min(...EXECS.map((e) => s.runs[e.id].full.totalReturnPct)) },
  { key: "fullReturn", weight: 10, higher: true, get: (s) => s.runs[PRIMARY].full.totalReturnPct },
  { key: "withoutTop5", weight: 10, higher: true, get: (s) => s.runs[PRIMARY].full.returnWithoutTop5Pct },
  { key: "cashStarvedPct", weight: 5, higher: false, get: (s) => s.runs[PRIMARY].full.cashStarvedPct },
  { key: "maxNamePct", weight: 5, higher: false, get: (s) => s.runs[PRIMARY].full.maxNamePct },
  { key: "entriesPerYear", weight: 5, higher: false, get: (s) => s.runs[PRIMARY].full.entriesPerYear },
];

export function medianOf(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** The pre-registered scorecard (SCORECARD.md), min-max normalized across `suites`. */
export function scorecard(suites: SuiteResult[]): Score[] {
  const values = METRICS.map((m) => suites.map((s) => m.get(s)));
  return suites
    .map((s, n) => {
      const metrics: Record<string, number> = {};
      const points: Record<string, number> = {};
      let total = 0;
      METRICS.forEach((m, k) => {
        const v = values[k][n];
        const lo = Math.min(...values[k]);
        const hi = Math.max(...values[k]);
        const norm = hi === lo ? 1 : m.higher ? (v - lo) / (hi - lo) : (hi - v) / (hi - lo);
        metrics[m.key] = v;
        points[m.key] = norm * m.weight;
        total += norm * m.weight;
      });
      const gated =
        metrics.maxDrawdown < -35 ? "max drawdown worse than -35%" : metrics.medianYear <= 0 ? "median yearly return <= 0" : null;
      return { id: s.candidate.id, label: s.candidate.label, metrics, points, total, gated, changes: s.candidate.changes };
    })
    .sort((a, b) => b.total - a.total);
}

/** Stage adoption rule from SCORECARD.md. */
export function beatsBaseline(candidate: SuiteResult, baseline: SuiteResult, ddSlack: number) {
  const cy = yearly(candidate);
  const by = yearly(baseline);
  const wins = cy.filter((v, i) => v > by[i]).length;
  const median = medianOf(cy) > medianOf(by);
  const dd = candidate.runs[PRIMARY].full.maxDrawdownPct >= baseline.runs[PRIMARY].full.maxDrawdownPct - ddSlack;
  return { wins, median, dd, adopt: median && dd && wins >= 4 };
}

type SpyRow = { time: number; open: number; high: number; low: number; close: number; adjclose: number };
export function spyBenchmark(dataEnd: string) {
  const rows = (JSON.parse(readFileSync(path.join(process.cwd(), "research/strategy-upgrade/data/SPY.json"), "utf8")) as SpyRow[]).map(
    (r) => ({ ...r, date: etDate(r.time) }),
  );
  const out: Record<string, { priceReturnPct: number; totalReturnPct: number; maxDrawdownPct: number }> = {};
  for (const w of windows(dataEnd)) {
    const slice = rows.filter((r) => r.date >= w.from && r.date <= w.to);
    const first = slice[0];
    const last = slice[slice.length - 1];
    const days = slice.map((r) => ({ date: r.date, equity: (r.adjclose / first.adjclose) * 10_000, cash: 0, invested: 0, open: 1, maxName: 1 }));
    out[w.id] = {
      priceReturnPct: (last.close / first.close - 1) * 100,
      totalReturnPct: (last.adjclose / first.adjclose - 1) * 100,
      maxDrawdownPct: maxDrawdown(days) * 100,
    };
  }
  return out;
}

export const yearsBetween = (from: string, to: string) => daysBetween(from, to) / 365.25;
