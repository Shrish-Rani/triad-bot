import { readFileSync } from "node:fs";
import path from "node:path";
import { MONTHLY_RULE, WEEKLY_RULE } from "../../src/lib/strategy/rules";
import { loadUniverse } from "../time-limit/data";
import { installIntlCache } from "../time-limit/intl-cache";
import { indexMarket, simulate, summarize, withSignals, type Market } from "./engine";
import { completedEvals, originalSignals } from "./signals";
import { FRESH_FROM, FULL_FROM } from "./suite";

type Old = { endingEquity: number; maxDrawdownPct: number; filledEntries: number; timeExits: number; skippedCashSignalBars: number };

/** The upgraded engine, configured like the time-limit study, must reproduce all 20 of its runs. */
export function reproduce(market: Market, signals: { weekly: ReturnType<typeof originalSignals>; monthly: ReturnType<typeof originalSignals> }, dataEnd: string) {
  const old = (JSON.parse(readFileSync(path.join(process.cwd(), "research/time-limit/out/summary.json"), "utf8")) as {
    summaries: Record<string, Old>;
  }).summaries;
  const prepared = { weekly: withSignals(market, signals.weekly), monthly: withSignals(market, signals.monthly) };
  const variants = [
    ["weekly-none", "weekly", null],
    ["weekly-2w", "weekly", 14],
    ["weekly-4w", "weekly", 28],
    ["weekly-8w", "weekly", 56],
    ["monthly-none", "monthly", null],
  ] as const;
  const rows: { id: string; old: number; now: number; match: boolean }[] = [];
  for (const [win, from] of [["full", FULL_FROM], ["fresh", FRESH_FROM]] as const) {
    for (const fill of ["close", "open"] as const) {
      for (const [vid, rule, hold] of variants) {
        const id = `${win}-${vid}-${fill === "close" ? "same-close" : "next-open"}`;
        const s = summarize(simulate(prepared[rule], {
          id, from, to: dataEnd, holdDays: hold, fill, sizing: { kind: "confidence" }, slippageBp: 0, targetFill: "exact", reentry: "episode",
        }));
        const o = old[id];
        const match =
          Math.abs(o.endingEquity - s.endingEquity) < 1e-6 &&
          Math.abs(o.maxDrawdownPct - s.maxDrawdownPct) < 1e-9 &&
          o.filledEntries === s.entries &&
          o.timeExits === s.timeExits &&
          o.skippedCashSignalBars === s.skippedCashBars;
        rows.push({ id, old: o.endingEquity, now: s.endingEquity, match });
      }
    }
  }
  return rows;
}

if (require.main === module) {
  installIntlCache();
  let t = performance.now();
  const universe = loadUniverse();
  const market = indexMarket(universe.series);
  console.log(`load+index ${((performance.now() - t) / 1000).toFixed(1)}s`);
  t = performance.now();
  const signals = {
    weekly: originalSignals(completedEvals(universe.series, WEEKLY_RULE)),
    monthly: originalSignals(completedEvals(universe.series, MONTHLY_RULE)),
  };
  console.log(`signals ${((performance.now() - t) / 1000).toFixed(1)}s`);
  t = performance.now();
  const rows = reproduce(market, signals, universe.lastCandle);
  console.log(`20 runs ${((performance.now() - t) / 1000).toFixed(1)}s`);
  for (const r of rows) console.log(r.match ? "ok  " : "DIFF", r.id, r.old.toFixed(2), r.now.toFixed(2));
  if (rows.some((r) => !r.match)) process.exit(1);
}
