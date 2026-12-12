import { readFileSync } from "node:fs";
import path from "node:path";
import { addDays, etDate, loadUniverse } from "../time-limit/data";
import { installIntlCache } from "../time-limit/intl-cache";

const OUT = path.join(process.cwd(), "research/strategy-upgrade/out");

/** Re-derives every exported finalist trade from raw candles, independently of the engine. */
function main() {
  installIntlCache();
  const universe = loadUniverse();
  const bars = new Map(universe.series.map((s) => [s.symbol, s.daily.map((d) => ({ ...d, date: etDate(d.time) }))]));
  const summary = JSON.parse(readFileSync(path.join(OUT, "summary.json"), "utf8")) as { finalists: { id: string; holdDays: number | null }[] };
  const hold = new Map(summary.finalists.map((f) => [f.id, f.holdDays]));
  const [header, ...lines] = readFileSync(path.join(OUT, "finalist-trades.csv"), "utf8").trim().split("\n");
  const cols = header.split(",");
  const problems: string[] = [];
  const near = (a: number, b: number) => Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(b));
  const held = new Map<string, { from: string; to: string }[]>();
  for (const line of lines) {
    const row = Object.fromEntries(line.split(",").map((v, i) => [cols[i], v]));
    const [candidate, exec] = row.run.split("|");
    if (exec !== "open5") {
      problems.push(`${row.run}: unexpected execution`);
      continue;
    }
    const slip = 5 / 10_000;
    const list = bars.get(row.ticker)!;
    const id = `${row.run} ${row.ticker} ${row.entryDate}`;
    const e = list.findIndex((b) => b.date === row.entryDate);
    const x = list.findIndex((b) => b.date === row.exitDate);
    if (e < 0 || x < 0) {
      problems.push(`${id}: missing session`);
      continue;
    }
    if (list[e - 1]?.date !== row.signalDate) problems.push(`${id}: entry is not the session after signal ${row.signalDate}`);
    const entry = Number(row.entryPrice);
    if (!near(entry, list[e].open * (1 + slip))) problems.push(`${id}: entry ${entry} vs open+5bp ${list[e].open * (1 + slip)}`);
    const target = entry * 1.05;
    let touch = -1;
    for (let i = e; i <= x; i++) {
      if ((i > e && list[i].open >= target) || list[i].high >= target) {
        touch = i;
        break;
      }
    }
    const days = hold.get(candidate);
    const deadline = days == null ? -1 : list.findIndex((b, i) => i > e && b.date >= addDays(row.entryDate, days));
    const price = Number(row.exitPrice);
    switch (row.exitReason) {
      case "target-gap":
        if (touch !== x || !(list[x].open >= target) || !near(price, list[x].open)) problems.push(`${id}: gap fill wrong`);
        break;
      case "target":
        if (touch !== x || !near(price, target) || (x > e && list[x].open >= target)) problems.push(`${id}: target fill wrong`);
        break;
      case "time":
        if (touch >= 0 || deadline !== x || !near(price, list[x].close * (1 - slip))) problems.push(`${id}: time exit wrong`);
        break;
      default:
        if (touch >= 0 || (deadline >= 0 && deadline <= x) || !near(price, list[x].close)) problems.push(`${id}: open-at-end wrong`);
    }
    if ((row.exitReason === "target" || row.exitReason === "target-gap") && deadline >= 0 && deadline < x) problems.push(`${id}: held past deadline`);
    const spans = held.get(`${row.run}|${row.ticker}`) ?? [];
    if (spans.some((s) => row.entryDate < s.to && s.from < row.exitDate)) problems.push(`${id}: overlapping lot in the same ticker`);
    spans.push({ from: row.entryDate, to: row.exitDate });
    held.set(`${row.run}|${row.ticker}`, spans);
  }
  console.log(`audited ${lines.length} finalist trades, ${problems.length} problems`);
  for (const p of problems.slice(0, 20)) console.log(`  ${p}`);
  if (problems.length) process.exit(1);
}

main();
