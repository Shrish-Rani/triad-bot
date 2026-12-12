import { readFileSync } from "node:fs";
import path from "node:path";
import { etMonthKey, etParts, etWeekKey } from "../../src/lib/time";
import { evaluateBars, MATCHED_MONTHLY_RULE, MONTHLY_RULE, WEEKLY_RULE, type RuleParams } from "../../src/lib/strategy/rules";
import { etDate, loadUniverse } from "../time-limit/data";
import { MATCHED_PARAMS, paramSignals, SIGNAL_FROM, type SignalBar } from "../time-limit/signals";
import * as original from "../time-limit/strategies/weekly-3a47932/time";

/**
 * Proves the shared rule module and the cached time helpers reproduce the commits' own code:
 * every completed bar's buy, confidence, signed TSI, Stoch RSI and RSI must match the real
 * liveSetup output cached by research/time-limit.
 */
export function verifyRules() {
  const universe = loadUniverse();
  const times = new Set<number>();
  for (const s of universe.series) for (const d of s.daily) times.add(d.time);
  for (let t = Date.UTC(2016, 0, 1); t < Date.UTC(2027, 0, 1); t += 3_600_000 * 7) times.add(t);
  let timeMismatches = 0;
  for (const t of times) {
    if (
      etWeekKey(t) !== original.etWeekKey(t) ||
      etMonthKey(t) !== original.etMonthKey(t) ||
      JSON.stringify(etParts(t)) !== JSON.stringify(original.etParts(t))
    ) timeMismatches++;
  }

  const real = (name: string) =>
    (JSON.parse(readFileSync(path.join(process.cwd(), "research/time-limit/out/signals", `${name}.json`), "utf8")) as {
      signals: Record<string, SignalBar[]>;
    }).signals;
  const compare = (rule: RuleParams, expected: Record<string, SignalBar[]>, allFields: boolean) => {
    let bars = 0;
    let buys = 0;
    const problems: string[] = [];
    for (const s of universe.series) {
      const evals = evaluateBars(s.daily, rule).slice(0, -1);
      const byDate = new Map(evals.map((e) => [etDate(e.time), e]));
      for (const want of expected[s.symbol] ?? []) {
        if (want.date < SIGNAL_FROM) continue;
        bars++;
        const got = byDate.get(want.date);
        if (!got) {
          problems.push(`${s.symbol} ${want.date} missing`);
          continue;
        }
        if (got.buy !== want.buy) problems.push(`${s.symbol} ${want.date} buy ${got.buy} vs ${want.buy}`);
        if (want.buy) buys++;
        if (!allFields && !want.buy) continue;
        for (const field of ["confidence", "tsi", "stoch", "rsi"] as const) {
          const g = got[field];
          const w = want[field];
          if (!(g === w || (g == null && w == null) || (allFields && !want.buy && field !== "confidence" && w == null)))
            problems.push(`${s.symbol} ${want.date} ${field} ${g} vs ${w}`);
        }
        if (got.index !== want.index) problems.push(`${s.symbol} ${want.date} index ${got.index} vs ${want.index}`);
      }
    }
    return { bars, buys, mismatches: problems.length, examples: problems.slice(0, 5) };
  };
  const matchedExpected = Object.fromEntries(universe.series.map((s) => [s.symbol, paramSignals(MATCHED_PARAMS, s.daily)]));
  return {
    timesChecked: times.size,
    timeMismatches,
    weekly: compare(WEEKLY_RULE, real("weekly"), true),
    monthly: compare(MONTHLY_RULE, real("monthly"), true),
    matched: compare(MATCHED_MONTHLY_RULE, matchedExpected, false),
  };
}

if (require.main === module) {
  const started = performance.now();
  const result = verifyRules();
  console.log(JSON.stringify(result, null, 2));
  console.log(`verified in ${((performance.now() - started) / 1000).toFixed(1)}s`);
  const bad = result.timeMismatches + result.weekly.mismatches + result.monthly.mismatches + result.matched.mismatches;
  if (bad) process.exit(1);
}
