import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { MATCHED_MONTHLY_RULE, MONTHLY_RULE, WEEKLY_RULE, type RuleParams } from "../../src/lib/strategy/rules";
import type { SizingSpec } from "../../src/lib/strategy/sizing";
import { loadUniverse } from "../time-limit/data";
import { installIntlCache } from "../time-limit/intl-cache";
import { indexMarket, simulate, summarize, withSignals, type Market } from "./engine";
import { runMl } from "./ml";
import { writeReport } from "./report";
import { reproduce } from "./repro";
import { completedEvals, originalSignals } from "./signals";
import { confidenceBuckets, FAMILY_HOLD, stageA, stageB, stageC, type AllEvals, type Family } from "./stages";
import { runSuite, scorecard, spyBenchmark, type Candidate, type SuiteResult } from "./suite";

export const OUT = path.join(process.cwd(), "research/strategy-upgrade/out");

async function main() {
  installIntlCache();
  const clock = performance.now();
  const lap = (label: string) => console.log(`[${((performance.now() - clock) / 1000).toFixed(1)}s] ${label}`);
  mkdirSync(OUT, { recursive: true });
  const universe = loadUniverse();
  const dataEnd = universe.lastCandle;
  const market = indexMarket(universe.series);
  lap(`loaded ${universe.series.length} symbols through ${dataEnd}`);

  const only = (p: RuleParams, indicators: RuleParams["indicators"]) => completedEvals(universe.series, { ...p, indicators });
  const all: AllEvals = {
    weekly: completedEvals(universe.series, WEEKLY_RULE),
    monthly: completedEvals(universe.series, MONTHLY_RULE),
    weeklyTsi: only(WEEKLY_RULE, "tsi"),
    weeklyStoch: only(WEEKLY_RULE, "stoch"),
    monthlyTsi: only(MONTHLY_RULE, "tsi"),
    monthlyStoch: only(MONTHLY_RULE, "stoch"),
  };
  const matched = completedEvals(universe.series, MATCHED_MONTHLY_RULE);
  lap("evaluated rules");

  const repro = reproduce(market, { weekly: originalSignals(all.weekly), monthly: originalSignals(all.monthly) }, dataEnd);
  if (repro.some((r) => !r.match)) throw new Error("engine no longer reproduces research/time-limit");
  lap(`reproduced ${repro.length} time-limit runs exactly`);

  const conf: SizingSpec = { kind: "confidence" };
  const baseline = (id: string, label: string, signals: Candidate["signals"], hold: number | null): Candidate => ({
    id, label, signals, holdDays: hold, sizing: conf, reentry: "episode", changes: 0,
  });
  const baselines: SuiteResult[] = [
    runSuite(market, baseline("weekly-baseline", "Weekly 3a47932 (deployed rule, completed bars)", originalSignals(all.weekly), null), dataEnd),
    runSuite(market, baseline("monthly-baseline", "Monthly e1d3863 (previous rule, completed bars)", originalSignals(all.monthly), null), dataEnd),
    runSuite(market, baseline("matched-control", "Matched-lookback monthly (research control)", originalSignals(matched), null), dataEnd),
    runSuite(market, baseline("weekly-8w-baseline", "Weekly with 8-week limit (prior study)", originalSignals(all.weekly), 56), dataEnd),
  ];
  lap("baselines");

  const buckets = { weekly: confidenceBuckets(market, all.weekly, dataEnd), monthly: confidenceBuckets(market, all.monthly, dataEnd) };
  const a = stageA(market, all, dataEnd);
  lap("stage A");
  const sizing = Object.fromEntries(Object.entries(a.chosen).map(([f, s]) => [f, s.spec])) as Record<Family, SizingSpec>;
  const b = stageB(market, all, dataEnd, sizing);
  lap("stage B");
  const c = stageC(market, dataEnd, sizing, b.chosen);
  lap("stage C");

  const finalists: SuiteResult[] = [...baselines.slice(0, 3)];
  const families: Family[] = ["monthly", "weekly", "weekly-8w"];
  for (const family of families) {
    const entry = b.chosen[family];
    const hold = family === "weekly-8w" ? 56 : (c.chosen[family as "weekly" | "monthly"] ?? FAMILY_HOLD[family]);
    const sizingId = a.chosen[family].id;
    const changes = (sizingId === "conf" ? 0 : 1) + entry.changes + (hold !== FAMILY_HOLD[family] ? 1 : 0) + (family === "weekly-8w" ? 1 : 0);
    finalists.push(runSuite(market, {
      id: `${family}-best`,
      label: `${family === "monthly" ? "Monthly" : family === "weekly" ? "Weekly" : "Weekly 8-week family"} best: ${a.chosen[family].label}; ${entry.option}${entry.reentry === "every" ? " (re-entry)" : ""}; ${hold == null ? "no limit" : `${hold / 7}-week limit`}`,
      signals: entry.signals,
      holdDays: hold,
      sizing: sizing[family],
      reentry: entry.reentry,
      changes,
    }, dataEnd));
  }
  lap("finalists");

  const ml = await runMl({ market, universe, all, dataEnd, finalists, sizing, chosen: b.chosen, cHold: c.chosen });
  lap("ML experiment");
  if (ml.candidate) finalists.push(ml.candidate);

  const unique = finalists.filter((s, i) => finalists.findIndex((o) => sameConfig(o, s)) === i);
  const scores = scorecard(unique);
  const spy = spyBenchmark(dataEnd);
  const jitter = startJitter(market, unique, dataEnd);
  lap("start-date jitter");
  writeReport({ universe, dataEnd, repro, baselines, buckets, a, b, c, ml, finalists: unique, scores, spy, jitter, out: OUT });
  lap("report written");
}

/** Same strategy, primary execution, started on the first session of each month of 2020 and run to the end. */
function startJitter(market: Market, suites: SuiteResult[], dataEnd: string) {
  return suites.map((s) => {
    const prepared = withSignals(market, s.candidate.signals);
    const runs = Array.from({ length: 12 }, (_, m) => {
      const from = `2020-${String(m + 1).padStart(2, "0")}-01`;
      const sum = summarize(simulate(prepared, {
        id: `${s.candidate.id}|jitter|${from}`, from, to: dataEnd, holdDays: s.candidate.holdDays, fill: "open", sizing: s.candidate.sizing,
        slippageBp: 5, targetFill: "gap", reentry: s.candidate.reentry, ranker: s.candidate.ranker,
      }));
      return { from, returnPct: sum.totalReturnPct, maxDrawdownPct: sum.maxDrawdownPct };
    });
    const rets = runs.map((r) => r.returnPct).sort((a, b) => a - b);
    return {
      id: s.candidate.id,
      label: s.candidate.label,
      runs,
      minReturn: rets[0],
      medianReturn: (rets[5] + rets[6]) / 2,
      maxReturn: rets[11],
      worstDrawdown: Math.min(...runs.map((r) => r.maxDrawdownPct)),
    };
  });
}

/** Two finalists are the same strategy when every run produced identical books. */
function sameConfig(a: SuiteResult, b: SuiteResult) {
  const key = (s: SuiteResult) => JSON.stringify(s.runs, (k, v) => (k === "run" ? undefined : v));
  return key(a) === key(b);
}

if (require.main === module) void main();
export { writeFileSync };
