import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { daysBetween, etDate, loadUniverse, OUT_DIR, STUDY_DIR, type Series } from "./data";
import { installIntlCache } from "./intl-cache";
import { simulate, summarize, type EngineSymbol, type Fill, type RunResult, type Summary, type Trade } from "./engine";
import {
  loadRealSignals,
  MATCHED_PARAMS,
  MONTHLY_PARAMS,
  paramSignals,
  WEEKLY_PARAMS,
  type SignalBar,
  type SignalSet,
} from "./signals";

const COMMITS = { weekly: "3a47932", monthly: "e1d3863" } as const;
const FILES = ["live-signal", "indicators", "sizing", "time", "types"];
const FULL_FROM = "2019-11-29";
const FRESH_FROM = "2024-12-11";
const PRIOR_JSON = "/tmp/triad-compare.json";

type VariantId = "weekly-none" | "weekly-2w" | "weekly-4w" | "weekly-8w" | "monthly-none";
const VARIANTS: { id: VariantId; label: string; strategy: "weekly" | "monthly"; holdDays: number | null }[] = [
  { id: "weekly-none", label: "Weekly, no limit", strategy: "weekly", holdDays: null },
  { id: "weekly-2w", label: "Weekly, 2-week limit", strategy: "weekly", holdDays: 14 },
  { id: "weekly-4w", label: "Weekly, 4-week limit", strategy: "weekly", holdDays: 28 },
  { id: "weekly-8w", label: "Weekly, 8-week limit", strategy: "weekly", holdDays: 56 },
  { id: "monthly-none", label: "Monthly, no limit", strategy: "monthly", holdDays: null },
];

function verifyExports() {
  const rows: string[] = [];
  for (const [strategy, commit] of Object.entries(COMMITS)) {
    for (const file of FILES) {
      const original = execFileSync("git", ["show", `${commit}:src/lib/${file}.ts`], { encoding: "utf8" });
      const copy = readFileSync(path.join(STUDY_DIR, "strategies", `${strategy}-${commit}`, `${file}.ts`), "utf8");
      if (original !== copy) throw new Error(`${strategy}-${commit}/${file}.ts differs from git`);
      rows.push(`${commit}:src/lib/${file}.ts`);
    }
  }
  const deployed = readFileSync(path.join(process.cwd(), "src/lib/live-signal.ts"), "utf8");
  const weeklyCopy = readFileSync(path.join(STUDY_DIR, "strategies/weekly-3a47932/live-signal.ts"), "utf8");
  return { identicalToGit: rows, workingTreeLiveSignalIsWeekly: deployed === weeklyCopy };
}

type Mismatch = { symbol: string; date: string; field: string; real: unknown; extracted: unknown };
function compareSignals(real: SignalSet, extracted: SignalSet) {
  const mismatches: Mismatch[] = [];
  let bars = 0;
  let buys = 0;
  for (const [symbol, list] of Object.entries(real)) {
    const other = new Map(extracted[symbol].map((bar) => [bar.date, bar]));
    for (const bar of list) {
      bars++;
      const copy = other.get(bar.date);
      if (!copy) {
        mismatches.push({ symbol, date: bar.date, field: "missing", real: bar.buy, extracted: null });
        continue;
      }
      if (bar.buy !== copy.buy) mismatches.push({ symbol, date: bar.date, field: "buy", real: bar.buy, extracted: copy.buy });
      if (!bar.buy) continue;
      buys++;
      for (const field of ["confidence", "tsi", "stoch", "rsi", "index"] as const) {
        if (bar[field] !== copy[field]) mismatches.push({ symbol, date: bar.date, field, real: bar[field], extracted: copy[field] });
      }
    }
  }
  return { bars, buys, mismatches: mismatches.length, examples: mismatches.slice(0, 5) };
}

function engineInput(series: Series[], signals: SignalSet, minIndex = 0): EngineSymbol[] {
  return series.map(({ symbol, daily }) => ({
    symbol,
    daily,
    signals: (signals[symbol] ?? []).filter((bar) => bar.index >= minIndex),
  }));
}

const money = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;
const pct = (n: number, digits = 1) => `${n >= 0 ? "+" : ""}${n.toFixed(digits)}%`;
const csvCell = (v: unknown) => {
  if (v == null) return "";
  const s = typeof v === "number" ? (Number.isInteger(v) ? String(v) : v.toFixed(6)) : String(v);
  return /[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
};
function toCsv<T extends Record<string, unknown>>(rows: T[], columns: (keyof T)[]): string {
  return [columns.join(","), ...rows.map((row) => columns.map((c) => csvCell(row[c])).join(","))].join("\n") + "\n";
}

/** Post-exit follow-up only: did a later session's high reach the trade's +5% target? */
function timeoutFollowUp(trades: Trade[], dailyBySymbol: Map<string, Series["daily"]>, dataEnd: string) {
  return trades
    .filter((t) => t.exitReason === "time")
    .map((t) => {
      const target = t.entryPrice * 1.05;
      const later = dailyBySymbol.get(t.ticker)!.filter((day) => etDate(day.time) > t.exitDate);
      const hit = later.find((day) => day.high >= target);
      return {
        run: t.run,
        ticker: t.ticker,
        entryDate: t.entryDate,
        exitDate: t.exitDate,
        exitReturnPct: t.returnPct,
        target,
        reachedTargetLater: hit != null,
        reachedOn: hit ? etDate(hit.time) : null,
        calendarDaysAfterExit: hit ? daysBetween(t.exitDate, etDate(hit.time)) : null,
        followUpDaysAvailable: daysBetween(t.exitDate, dataEnd),
      };
    });
}

function summaryTable(rows: { label: string; s: Summary }[]): string {
  const header = [
    "Variant", "Ending equity", "Return", "Max DD", "Entries", "Closed", "Median days held",
    "Target exits", "Headline exits", "Time exits", "Open at end", "Avg cash % equity",
    "Avg % equity in lots held > 8 wks", "Days cash < $50", "Skipped: cash (bars / episodes)", "Skipped: slots (bars / episodes)",
  ];
  const lines = rows.map(({ label, s }) => [
    label, money(s.endingEquity), pct(s.totalReturnPct), pct(s.maxDrawdownPct), s.filledEntries, s.closedTrades,
    s.medianDaysHeldClosed ?? "—", s.targetExits, s.headlineExits, s.timeExits, s.openAtEnd,
    `${s.avgCashPctOfEquity.toFixed(1)}%`, `${s.avgStalePctOfEquity.toFixed(1)}%`, `${s.daysCashUnder50} / ${s.sessions}`,
    `${s.skippedCashSignalBars} / ${s.skippedCashEpisodes}`, `${s.skippedSlotSignalBars} / ${s.skippedSlotEpisodes}`,
  ]);
  return [`| ${header.join(" | ")} |`, `| ${header.map(() => "---").join(" | ")} |`, ...lines.map((l) => `| ${l.join(" | ")} |`)].join("\n");
}

async function main() {
  installIntlCache();
  const started = performance.now();
  mkdirSync(OUT_DIR, { recursive: true });
  const report: string[] = [];
  const log = (line = "") => {
    console.log(line);
    report.push(line);
  };

  const exportsCheck = verifyExports();
  const universe = loadUniverse();
  const dataEnd = universe.lastCandle;
  const dailyBySymbol = new Map(universe.series.map((s) => [s.symbol, s.daily]));

  log("# Weekly holding-limit study (offline, price-only)");
  log();
  log("**PRICE-ONLY. No authentic historical headline archive exists (production reads live Google News RSS for the last 16 hours), so headline exits are N/A in every run.**");
  log();
  log(`Snapshot ${universe.snapshotHash}: ${universe.series.length} of ${universe.listed} listed symbols priced, daily candles through ${dataEnd}.`);
  log(`Strategy files identical to git: ${exportsCheck.identicalToGit.length}/10. Working-tree src/lib/live-signal.ts equals the 3a47932 copy: ${exportsCheck.workingTreeLiveSignalIsWeekly}.`);
  log(`Not traded (survivorship and coverage): ${universe.missing.map((m) => `${m.symbol} (${m.reason})`).join("; ")}.`);
  log();

  console.log("Replaying the real liveSetup on every completed bar (cached after the first run)...");
  const real = {
    weekly: await loadRealSignals("weekly", universe.snapshotHash),
    monthly: await loadRealSignals("monthly", universe.snapshotHash),
  };
  const extracted = {
    weekly: Object.fromEntries(universe.series.map((s) => [s.symbol, paramSignals(WEEKLY_PARAMS, s.daily)])) as SignalSet,
    monthly: Object.fromEntries(universe.series.map((s) => [s.symbol, paramSignals(MONTHLY_PARAMS, s.daily)])) as SignalSet,
  };
  const matched = Object.fromEntries(universe.series.map((s) => [s.symbol, paramSignals(MATCHED_PARAMS, s.daily)])) as SignalSet;
  const extractionCheck = { weekly: compareSignals(real.weekly, extracted.weekly), monthly: compareSignals(real.monthly, extracted.monthly) };
  log("## Signal verification");
  log();
  for (const key of ["weekly", "monthly"] as const) {
    const c = extractionCheck[key];
    log(`- ${key} (${COMMITS[key]}): real liveSetup evaluated on ${c.bars.toLocaleString()} completed bars, ${c.buys.toLocaleString()} buy bars. Parameterized copy mismatches: ${c.mismatches}.`);
  }
  log("- Monthly matched-lookback (replication only) uses the parameterized copy with 12-month long, 3-month short, 12-month RSI windows. It is a modification, not a deployed rule.");
  log();

  const fullTo = dataEnd;
  const runs: RunResult[] = [];
  const summaries: Record<string, Summary> = {};

  log("## Replication of the prior no-limit report (full window, same-close fill)");
  log();
  const prior = existsSync(PRIOR_JSON)
    ? (JSON.parse(readFileSync(PRIOR_JSON, "utf8")) as Record<string, { endingEquity: number; totalReturn: number; maxDrawdown: number; entries: number; closed: number; stillOpen: number }>)
    : null;
  const replication: { label: string; key: string; signals: SignalSet; priorMin: number }[] = [
    { label: "Weekly", key: "weekly", signals: real.weekly, priorMin: 90 },
    { label: "Monthly", key: "monthly", signals: real.monthly, priorMin: 36 },
    { label: "Matched monthly", key: "matched", signals: matched, priorMin: 36 },
  ];
  log("| Rule | Prior report | Prior warm-up (first signal bar 90 / 36) | Real liveSetup warm-up (89 / 35) |");
  log("| --- | --- | --- | --- |");
  const replicationRows: Record<string, unknown>[] = [];
  for (const row of replication) {
    const cells: string[] = [];
    const p = prior?.[row.key];
    cells.push(p ? `${money(p.endingEquity)}, ${pct(p.totalReturn * 100)}, DD ${pct(p.maxDrawdown * 100)}, ${p.entries} entries` : "prior file not found");
    for (const [mode, minIndex] of [["prior", row.priorMin], ["real", 0]] as const) {
      const result = simulate(engineInput(universe.series, row.signals, minIndex), {
        id: `replication-${row.key}-${mode}-warmup`, from: FULL_FROM, to: fullTo, holdDays: null, fill: "close",
      });
      const s = summarize(result);
      runs.push(result);
      summaries[result.spec.id] = s;
      replicationRows.push({ rule: row.label, warmup: mode, ...s });
      cells.push(`${money(s.endingEquity)}, ${pct(s.totalReturnPct)}, DD ${pct(s.maxDrawdownPct)}, ${s.filledEntries} entries`);
    }
    log(`| ${row.label} | ${cells.join(" | ")} |`);
  }
  log();

  const windows = [
    { id: "full", label: `Full window, ${FULL_FROM} to ${fullTo}`, from: FULL_FROM },
    { id: "fresh", label: `Fresh start, ${FRESH_FROM} to ${fullTo} (new $10,000, no carried positions)`, from: FRESH_FROM },
  ];
  const fills: Fill[] = ["close", "open"];
  const matrix: Record<string, Record<Fill, { label: string; s: Summary }[]>> = {};
  for (const window of windows) {
    matrix[window.id] = { close: [], open: [] };
    for (const fill of fills) {
      for (const variant of VARIANTS) {
        const id = `${window.id}-${variant.id}-${fill === "close" ? "same-close" : "next-open"}`;
        const result = simulate(engineInput(universe.series, real[variant.strategy]), {
          id, from: window.from, to: fullTo, holdDays: variant.holdDays, fill,
        });
        const s = summarize(result);
        runs.push(result);
        summaries[id] = s;
        matrix[window.id][fill].push({ label: variant.label, s });
      }
    }
  }

  for (const window of windows) {
    log(`## ${window.label} — same-close fill (main run, price-only)`);
    log();
    log(summaryTable(matrix[window.id].close));
    log();
  }

  log("## Fill-timing sensitivity: entries at the next session's open");
  log();
  const rankOf = (rows: { label: string; s: Summary }[]) =>
    [...rows].sort((a, b) => b.s.totalReturnPct - a.s.totalReturnPct).map((r) => r.label);
  const rankings: Record<string, { close: string[]; open: string[] }> = {};
  for (const window of windows) {
    const close = matrix[window.id].close;
    const open = matrix[window.id].open;
    rankings[window.id] = { close: rankOf(close), open: rankOf(open) };
    log(`### ${window.label}`);
    log();
    log("| Variant | Same-close return | Same-close DD | Next-open return | Next-open DD | Next-open entries | Next-open avg cash % | Rank close → open |");
    log("| --- | --- | --- | --- | --- | --- | --- | --- |");
    close.forEach((row, n) => {
      const o = open[n].s;
      log(`| ${row.label} | ${pct(row.s.totalReturnPct)} | ${pct(row.s.maxDrawdownPct)} | ${pct(o.totalReturnPct)} | ${pct(o.maxDrawdownPct)} | ${o.filledEntries} | ${o.avgCashPctOfEquity.toFixed(1)}% | ${rankings[window.id].close.indexOf(row.label) + 1} → ${rankings[window.id].open.indexOf(row.label) + 1} |`);
    });
    log();
  }

  log("## FIS and PYPL under each variant (same-close fill)");
  log();
  log("| Window | Variant | Ticker | Entry | Entry price | Exit | Exit price | Reason | Days | Realized P&L | Cash freed at exit |");
  log("| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |");
  const focusRows: Record<string, unknown>[] = [];
  for (const window of windows) {
    for (const variant of VARIANTS) {
      const id = `${window.id}-${variant.id}-same-close`;
      const result = runs.find((r) => r.spec.id === id)!;
      for (const ticker of ["FIS", "PYPL"]) {
        const trades = result.trades.filter((t) => t.ticker === ticker);
        if (trades.length === 0) {
          log(`| ${window.id} | ${variant.label} | ${ticker} | never opened | | | | | | | |`);
          focusRows.push({ window: window.id, variant: variant.label, ticker, note: "never opened" });
          continue;
        }
        for (const t of trades) {
          const realized = t.exitReason === "open at end" ? `unrealized ${money(t.pnl)}` : money(t.pnl);
          const freed = t.exitReason === "open at end" ? "$0 (still open)" : money(t.proceeds);
          log(`| ${window.id} | ${variant.label} | ${ticker} | ${t.entryDate} | ${t.entryPrice.toFixed(2)} | ${t.exitDate} | ${t.exitPrice.toFixed(2)} | ${t.exitReason} | ${t.daysHeld} | ${realized} | ${freed} |`);
          focusRows.push({ window: window.id, variant: variant.label, ...t });
        }
      }
    }
  }
  log();

  log("## Timed-out trades: did the +5% target print after the exit? (diagnostic only, not in returns)");
  log();
  log("| Run | Time exits | Reached target later | Not reached, ≥ 180 days of follow-up | Not reached, < 180 days of follow-up | Median days exit → touch |");
  log("| --- | --- | --- | --- | --- | --- |");
  const followUps = runs
    .filter((r) => r.spec.holdDays != null)
    .flatMap((r) => timeoutFollowUp(r.trades, dailyBySymbol, dataEnd));
  for (const r of runs.filter((r) => r.spec.holdDays != null)) {
    const rows = followUps.filter((f) => f.run === r.spec.id);
    const hit = rows.filter((f) => f.reachedTargetLater);
    const miss = rows.filter((f) => !f.reachedTargetLater);
    const days = hit.map((f) => f.calendarDaysAfterExit!).sort((a, b) => a - b);
    const med = days.length ? (days.length % 2 ? days[(days.length - 1) / 2] : (days[days.length / 2 - 1] + days[days.length / 2]) / 2) : null;
    log(`| ${r.spec.id} | ${rows.length} | ${hit.length} | ${miss.filter((f) => f.followUpDaysAvailable >= 180).length} | ${miss.filter((f) => f.followUpDaysAvailable < 180).length} | ${med ?? "—"} |`);
  }
  log();

  const ixic = runs.flatMap((r) => r.trades).filter((t) => t.ticker === "^IXIC");
  log(`^IXIC (an index, not directly tradable) is in the scanner list and was entered ${ixic.length} times across all runs.`);
  log();

  const trades = runs.flatMap((r) => r.trades);
  writeFileSync(path.join(OUT_DIR, "trades.csv"), toCsv(trades, [
    "run", "ticker", "signalDate", "confidence", "signalTsi", "signalStoch", "signalRsi", "entryDate", "entryPrice",
    "quantity", "cost", "allocationPct", "deadline", "exitDate", "exitPrice", "exitReason", "proceeds", "pnl", "returnPct", "daysHeld",
  ]));
  writeFileSync(path.join(OUT_DIR, "daily-equity.csv"), toCsv(
    runs.flatMap((r) => r.days.map((d) => ({ run: r.spec.id, ...d }))),
    ["run", "date", "equity", "cash", "invested", "open", "stale"],
  ));
  writeFileSync(path.join(OUT_DIR, "skips.csv"), toCsv(
    runs.flatMap((r) => r.skips.map((s) => ({ run: r.spec.id, ...s }))),
    ["run", "date", "ticker", "reason", "confidence", "episode"],
  ));
  writeFileSync(path.join(OUT_DIR, "timeouts-followup.csv"), toCsv(followUps, [
    "run", "ticker", "entryDate", "exitDate", "exitReturnPct", "target", "reachedTargetLater", "reachedOn",
    "calendarDaysAfterExit", "followUpDaysAvailable",
  ]));
  writeFileSync(path.join(OUT_DIR, "fis-pypl.json"), JSON.stringify(focusRows, null, 2));
  writeFileSync(path.join(OUT_DIR, "summary.json"), JSON.stringify({
    snapshot: universe.snapshotHash,
    dataEnd,
    priced: universe.series.length,
    listed: universe.listed,
    missing: universe.missing,
    exportsCheck,
    extractionCheck,
    replication: replicationRows,
    rankings,
    summaries,
  }, null, 2));
  writeFileSync(path.join(OUT_DIR, "report.md"), report.join("\n") + "\n");
  console.log(`\nWrote ${path.relative(process.cwd(), OUT_DIR)}/{report.md,summary.json,trades.csv,daily-equity.csv,skips.csv,timeouts-followup.csv,fis-pypl.json} in ${((performance.now() - started) / 1000).toFixed(0)}s`);
}

void main();
