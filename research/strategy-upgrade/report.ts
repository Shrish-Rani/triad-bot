import { writeFileSync } from "node:fs";
import path from "node:path";
import type { Universe } from "../time-limit/data";
import type { Summary, Trade } from "./engine";
import type { MlTarget } from "./ml";
import type { confidenceBuckets, stageA, stageB, stageC, StageRow } from "./stages";
import { EXECS, medianOf, PRIMARY, YEARS, yearly, type Score, type SuiteResult } from "./suite";

const pct = (n: number | null | undefined, d = 1) => (n == null || !Number.isFinite(n) ? "—" : `${n >= 0 ? "+" : ""}${n.toFixed(d)}%`);
const num = (n: number | null | undefined, d = 1) => (n == null || !Number.isFinite(n) ? "—" : n.toFixed(d));
const money = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;
const table = (header: string[], rows: (string | number)[][]) =>
  [`| ${header.join(" | ")} |`, `| ${header.map(() => "---").join(" | ")} |`, ...rows.map((r) => `| ${r.join(" | ")} |`)].join("\n");

export type ReportInput = {
  universe: Universe;
  dataEnd: string;
  repro: { id: string; match: boolean }[];
  baselines: SuiteResult[];
  buckets: Record<string, ReturnType<typeof confidenceBuckets>>;
  a: ReturnType<typeof stageA>;
  b: ReturnType<typeof stageB>;
  c: ReturnType<typeof stageC>;
  ml: { targets: MlTarget[]; candidate: SuiteResult | null };
  finalists: SuiteResult[];
  scores: Score[];
  spy: Record<string, { priceReturnPct: number; totalReturnPct: number; maxDrawdownPct: number }>;
  jitter: { id: string; label: string; runs: { from: string; returnPct: number; maxDrawdownPct: number }[]; minReturn: number; medianReturn: number; maxReturn: number; worstDrawdown: number }[];
  out: string;
};

function stageTable(rows: StageRow[]) {
  return table(
    ["Family", "Option", "Full return", "Max DD", "Median year", "Worst year", "Years beating base", "Avg position", "Max single name", "Avg cash", "Cash-starved days", "Skipped episodes (cash / slots)", "Entries", "Adopt"],
    rows.map((r) => {
      const f = r.suite.runs[PRIMARY].full;
      const y = yearly(r.suite);
      return [
        r.family, r.option, pct(f.totalReturnPct), pct(f.maxDrawdownPct), pct(medianOf(y)), pct(Math.min(...y)),
        r.vsBase ? `${r.vsBase.wins}/7` : "base", pct(f.avgPositionPct).replace("+", ""), pct(f.maxNamePct).replace("+", ""),
        pct(f.avgCashPct).replace("+", ""), `${f.cashStarvedDays} (${f.cashStarvedPct.toFixed(0)}%)`,
        `${f.skippedCashEpisodes} / ${f.skippedSlotEpisodes}`, f.entries, r.vsBase ? (r.vsBase.adopt ? "yes" : "no") : "—",
      ];
    }),
  );
}

function compact(suites: SuiteResult[], exec = PRIMARY, win = "full") {
  return table(
    ["Strategy", "Ending equity", "Return", "Max DD", "Entries", "Median closed hold (days)", "Target (gap) / time / open", "Avg cash", "Cash-starved days", "Skipped episodes cash / slots", "Max single name", "Return without top 5 winners"],
    suites.map((s) => {
      const f = s.runs[exec][win];
      return [
        s.candidate.label, money(f.endingEquity), pct(f.totalReturnPct), pct(f.maxDrawdownPct), f.entries, num(f.medianClosedHold, 1),
        `${f.targetExits} (${f.gapTargetExits}) / ${f.timeExits} / ${f.openAtEnd}`, pct(f.avgCashPct).replace("+", ""),
        `${f.cashStarvedDays} / ${f.sessions}`, `${f.skippedCashEpisodes} / ${f.skippedSlotEpisodes}`, pct(f.maxNamePct).replace("+", ""),
        pct(f.returnWithoutTop5Pct),
      ];
    }),
  );
}

export function pickWinner(scores: Score[]) {
  const eligible = scores.filter((s) => !s.gated);
  if (!eligible.length) return { winner: null, reason: "every finalist failed a gate" };
  const top = eligible[0];
  const close = eligible.filter((s) => top.total - s.total <= 5);
  const simplest = [...close].sort((a, b) => a.changes - b.changes || b.total - a.total)[0];
  return {
    winner: simplest,
    reason: simplest.id === top.id
      ? `highest score among finalists that pass the gates (${top.total.toFixed(1)})`
      : `within 5 points of ${top.id} (${top.total.toFixed(1)} vs ${simplest.total.toFixed(1)}) with fewer rule changes (${simplest.changes} vs ${top.changes})`,
  };
}

export function writeReport(r: ReportInput) {
  const L: string[] = [];
  const add = (...lines: string[]) => L.push(...lines, "");
  add("# TRIAD strategy upgrade study");
  add("**PRICE-ONLY.** No point-in-time headline archive exists; historical headline exits are N/A. The production 16-hour headline block and exit stay active live and are tested with fixtures.");
  add(`Data: frozen Yahoo daily candles (split-adjusted, not dividend-adjusted) through ${r.dataEnd}; ${r.universe.series.length} of ${r.universe.listed} symbols in the current S&P 500 list plus QQQ and ^IXIC. Fixed current list, not historical membership: survivorship bias favours a buy-the-low rule. Missing: ${r.universe.missing.map((m) => m.symbol).join(", ")}. Delisted former members are absent entirely.`);
  add(`Engine reproduces all ${r.repro.length} runs of research/time-limit exactly: ${r.repro.every((x) => x.match)}.`);
  add("Primary execution: completed-bar signal, fill at next session open + 5 bp; +5% resting limit fills at the open on a gap, otherwise at the target; time exits at the close − 5 bp.");

  add("## Baselines and SPY (primary execution)");
  add(compact(r.baselines));
  add(table(["Window", "SPY price return", "SPY total return (dividends)", "SPY max DD"], Object.entries(r.spy).map(([w, s]) => [w, pct(s.priceReturnPct), pct(s.totalReturnPct), pct(s.maxDrawdownPct)])));

  add("## Does higher confidence predict better outcomes? (every eligible buy bar, next-open entry, +5% within 8 weeks)");
  for (const [family, b] of Object.entries(r.buckets)) {
    add(`### ${family} — monotonic: ${b.monotonic ? "yes" : "no"}`);
    add(table(["Confidence", "Labeled bars", "Hit rate", "Episodes", "Episode hit rate", "Median 8-week return", "Censored"], b.rows.map((x) => [x.bucket, x.labeledBars, pct((x.hitRate ?? 0) * 100), x.episodes, pct((x.episodeHitRate ?? 0) * 100), pct(x.medianReturn56), x.censoredBars])));
  }

  add("## Stage A — sizing");
  add(stageTable(r.a.rows));
  add(`Chosen: ${Object.entries(r.a.chosen).map(([f, s]) => `${f} → ${s.label}`).join("; ")}.`);

  add("## Stage B — entry quality and repeat signals");
  add(stageTable(r.b.rows));
  add(table(["Variant", "Setups flagged", "Confirmed", "Expired", "Pending at end"], Object.entries(r.b.confirmStats).map(([k, s]) => [k, s.setups, s.confirmed, s.expired, s.openAtEnd])));
  add(table(["Family", "Option", "Tickers traded", "Most entries in one ticker", "Top tickers by entries (entries, P&L)", "Top-3 ticker share of P&L"],
    r.b.rows.map((x) => {
      const rep = x.extra?.repeat as { tickers: number; maxEntriesOneTicker: number; top: { ticker: string; entries: number; pnl: number }[] };
      return [x.family, x.option, rep.tickers, rep.maxEntriesOneTicker, rep.top.map((t) => `${t.ticker} ${t.entries}, ${money(t.pnl)}`).join("; "), num((x.suite.runs[PRIMARY].full.top3TickerPnlShare ?? NaN) * 100, 0) + "%"];
    })));
  add(`Chosen: ${Object.entries(r.b.chosen).map(([f, c]) => `${f} → ${c.option}`).join("; ")}.`);

  add("## Stage C — holding period");
  add(stageTable(r.c.rows));
  add(table(["Family", "Option", "Time exits", "Cash released", "Realized P&L on time exits", "Reached target within 182 days after exit", "Did not", "Too little follow-up", "P&L forgone vs holding to target"],
    r.c.rows.map((x) => {
      const t = x.extra?.timeExitCost as Record<string, number>;
      return [x.family, x.option, t.timeExits, money(t.cashReleased), money(t.realizedPnl), t.reachedTargetWithin182d, t.notReachedWithin182d, t.tooLittleFollowUp, money(t.forgoneIfHeldToTarget)];
    })));
  add(`Chosen: ${Object.entries(r.c.chosen).map(([f, h]) => `${f} → ${h == null ? "no limit" : `${h / 7} weeks`}`).join("; ")}.`);

  add("## ML ranking layer (walk-forward, ranking only)");
  for (const t of r.ml.targets) {
    add(`### ${t.family} best — episodes ${t.episodes}, labeled bars ${t.labeledRows}, censored ${t.censoredRows}, pooled forward AUC ${num(t.walk.pooledAuc, 3)}, calibrated (all quintile gaps ≤ 5 pts): ${t.walk.calibrated ? "yes" : "no"} (max gap ${num(t.walk.maxCalibrationGap * 100, 1)} pts)`);
    add(table(["Fold", "Training rows", "Training positives", "Lambda", "Test rows", "Labeled", "AUC", "Brier", "Base-rate Brier"], t.walk.folds.map((f) => [f.year, f.trainRows, f.trainPositives, num(f.lambda, 0), f.testRows, f.testLabeled, num(f.auc, 3), num(f.brier, 4), num(f.baseBrier, 4)])));
    add(table(["Quintile", "Rows", "Mean predicted", "Observed"], t.walk.calibration.map((b) => [b.bin, b.n, pct(b.meanPredicted * 100), pct(b.observedRate * 100)])));
    add(table(["Year", "Confidence ranking", "Model ranking"], t.forwardYears.map((y) => [y.year, pct(y.confidence), pct(y.model)])));
    add(table(["Execution (2021-01-01 → end)", "Confidence: return / DD / avg cash", "Model: return / DD / avg cash"], EXECS.map((e) => {
      const s = t.span[e.id];
      return [e.label, `${pct(s.confidence.totalReturnPct)} / ${pct(s.confidence.maxDrawdownPct)} / ${num(s.confidence.avgCashPct)}%`, `${pct(s.model.totalReturnPct)} / ${pct(s.model.maxDrawdownPct)} / ${num(s.model.avgCashPct)}%`];
    })));
    add(`Target-hit share of closed trades (primary, 2021→): confidence ${pct((t.hitRate.confidence ?? 0) * 100)}, model ${pct((t.hitRate.model ?? 0) * 100)}. Decision: median ${t.decision.median}, drawdown ${t.decision.dd}, wins ${t.decision.wins}/6, AUC ≥ 0.55 ${t.decision.auc} → adopt ${t.decision.adopt}.`);
  }

  add("## Finalists — full window, primary execution");
  add(compact(r.finalists));
  add("## Finalists — fresh start (2024-12-11), primary execution");
  add(compact(r.finalists, PRIMARY, "fresh"));
  add("## Yearly books (independent $10,000 each, primary execution)");
  add(table(["Strategy", ...YEARS.map(String), "Median", "Worst"], r.finalists.map((s) => {
    const y = yearly(s);
    return [s.candidate.label, ...y.map((v) => pct(v)), pct(medianOf(y)), pct(Math.min(...y))];
  })));
  add("## Execution sensitivity (full window return / median yearly return / max DD)");
  add(table(["Strategy", ...EXECS.map((e) => e.label)], r.finalists.map((s) => [s.candidate.label, ...EXECS.map((e) => `${pct(s.runs[e.id].full.totalReturnPct)} / ${pct(medianOf(yearly(s, e.id)))} / ${pct(s.runs[e.id].full.maxDrawdownPct)}`)])));
  const rank = (key: (s: SuiteResult) => number) => [...r.finalists].sort((a, b) => key(b) - key(a)).map((s) => s.candidate.id);
  add(table(["Execution", "Ranking by median yearly return", "Ranking by full-window return"], EXECS.map((e) => [e.label, rank((s) => medianOf(yearly(s, e.id))).join(" > "), rank((s) => s.runs[e.id].full.totalReturnPct).join(" > ")])));

  add("## Start-date jitter (not in the scorecard): primary execution, started on the first session of each month of 2020, run to the end");
  add(table(["Strategy", "Lowest return", "Median return", "Highest return", "Worst drawdown across starts"], r.jitter.map((j) => [j.label, pct(j.minReturn), pct(j.medianReturn), pct(j.maxReturn), pct(j.worstDrawdown)])));

  add("## Scorecard (pre-registered in SCORECARD.md)");
  add(table(["Strategy", "Total", "Gate", "Rule changes", "Median year", "Worst year", "Max DD", "Fill robustness", "Full return", "Without top 5", "Cash-starved %", "Max name %", "Entries / year"],
    r.scores.map((s) => [s.label, s.total.toFixed(1), s.gated ?? "pass", s.changes, pct(s.metrics.medianYear), pct(s.metrics.worstYear), pct(s.metrics.maxDrawdown), pct(s.metrics.fillRobustness), pct(s.metrics.fullReturn), pct(s.metrics.withoutTop5), num(s.metrics.cashStarvedPct, 0), num(s.metrics.maxNamePct, 0), num(s.metrics.entriesPerYear, 1)])));
  const pick = pickWinner(r.scores);
  add(`**Winner: ${pick.winner?.label ?? "none"}** — ${pick.reason}.`);

  writeFileSync(path.join(r.out, "report.md"), L.join("\n"));
  const strip = (s: SuiteResult) => ({ id: s.candidate.id, label: s.candidate.label, holdDays: s.candidate.holdDays, sizing: s.candidate.sizing, reentry: s.candidate.reentry, changes: s.candidate.changes, runs: s.runs });
  writeFileSync(path.join(r.out, "summary.json"), JSON.stringify({
    dataEnd: r.dataEnd,
    universe: { priced: r.universe.series.length, listed: r.universe.listed, missing: r.universe.missing, snapshot: r.universe.snapshotHash },
    baselines: r.baselines.map(strip),
    buckets: r.buckets,
    stageA: { rows: r.a.rows.map((x) => ({ family: x.family, option: x.option, vsBase: x.vsBase, ...strip(x.suite) })), chosen: r.a.chosen },
    stageB: { rows: r.b.rows.map((x) => ({ family: x.family, option: x.option, vsBase: x.vsBase, extra: x.extra, ...strip(x.suite) })), chosen: Object.fromEntries(Object.entries(r.b.chosen).map(([f, c]) => [f, { option: c.option, reentry: c.reentry }])), confirmStats: r.b.confirmStats },
    stageC: { rows: r.c.rows.map((x) => ({ family: x.family, option: x.option, vsBase: x.vsBase, extra: x.extra, ...strip(x.suite) })), chosen: r.c.chosen },
    ml: r.ml.targets.map((t) => ({ ...t, walk: { ...t.walk, preds: undefined } })),
    finalists: r.finalists.map(strip),
    scores: r.scores,
    winner: pick,
    spy: r.spy,
    jitter: r.jitter,
  }, null, 2));
  const tradeCols: (keyof Trade)[] = ["run", "ticker", "signalId", "signalDate", "confidence", "signalTsi", "signalStoch", "signalRsi", "entryDate", "entryPrice", "quantity", "cost", "allocationPct", "deadline", "exitDate", "exitPrice", "exitReason", "proceeds", "pnl", "returnPct", "daysHeld"];
  const cell = (v: unknown) => (v == null ? "" : typeof v === "number" ? (Number.isInteger(v) ? String(v) : v.toFixed(6)) : String(v).includes(",") ? `"${v}"` : String(v));
  const trades = r.finalists.flatMap((s) => [...s.primaryFull.trades, ...s.primaryFresh.trades]);
  writeFileSync(path.join(r.out, "finalist-trades.csv"), [tradeCols.join(","), ...trades.map((t) => tradeCols.map((c) => cell(t[c])).join(","))].join("\n") + "\n");
  const days = r.finalists.flatMap((s) => [s.primaryFull, s.primaryFresh].flatMap((run) => run.days.map((d) => ({ run: run.spec.id, ...d }))));
  writeFileSync(path.join(r.out, "finalist-daily-equity.csv"), ["run,date,equity,cash,invested,open,max_name", ...days.map((d) => `${d.run},${d.date},${d.equity.toFixed(2)},${d.cash.toFixed(2)},${d.invested.toFixed(2)},${d.open},${d.maxName.toFixed(4)}`)].join("\n") + "\n");
}

export type { Summary };
