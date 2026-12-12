import { readFileSync } from "node:fs";
import path from "node:path";
import { addDays, etDate, loadUniverse, OUT_DIR } from "./data";
import { installIntlCache } from "./intl-cache";

/** Re-derives every exported trade from raw candles, independently of the engine. */
function main() {
  installIntlCache();
  const universe = loadUniverse();
  const candles = new Map(
    universe.series.map((s) => [s.symbol, s.daily.map((d) => ({ ...d, date: etDate(d.time) }))]),
  );
  const [header, ...lines] = readFileSync(path.join(OUT_DIR, "trades.csv"), "utf8").trim().split("\n");
  const cols = header.split(",");
  const problems: string[] = [];
  const close = (a: number, b: number) => Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(b));
  const holdDaysOf = (run: string) => (run.includes("-2w-") ? 14 : run.includes("-4w-") ? 28 : run.includes("-8w-") ? 56 : null);
  for (const line of lines) {
    const row = Object.fromEntries(line.split(",").map((v, i) => [cols[i], v]));
    const bars = candles.get(row.ticker)!;
    const nextOpen = row.run.endsWith("next-open");
    const entryIdx = bars.findIndex((b) => b.date === row.entryDate);
    const exitIdx = bars.findIndex((b) => b.date === row.exitDate);
    const entryPrice = Number(row.entryPrice);
    const target = entryPrice * 1.05;
    const id = `${row.run} ${row.ticker} ${row.entryDate}`;
    if (entryIdx < 0 || exitIdx < 0) {
      problems.push(`${id}: missing session`);
      continue;
    }
    const expectedEntry = nextOpen ? bars[entryIdx].open : bars[entryIdx].close;
    if (!close(entryPrice, expectedEntry)) problems.push(`${id}: entry ${entryPrice} vs ${expectedEntry}`);
    if (nextOpen && !(row.signalDate < row.entryDate && bars[entryIdx - 1]?.date === row.signalDate))
      problems.push(`${id}: next-open entry is not the session after signal ${row.signalDate}`);
    if (!nextOpen && row.signalDate !== row.entryDate) problems.push(`${id}: same-close entry not on signal date`);
    const firstEligible = nextOpen ? entryIdx : entryIdx + 1;
    const touch = bars.slice(firstEligible, exitIdx + 1).findIndex((b) => b.high >= target);
    const touchIdx = touch < 0 ? -1 : firstEligible + touch;
    const hold = holdDaysOf(row.run);
    const deadlineIdx = hold == null ? -1 : bars.findIndex((b, i) => i > entryIdx && b.date >= addDays(row.entryDate, hold));
    const exitPrice = Number(row.exitPrice);
    if (row.exitReason === "target") {
      if (touchIdx !== exitIdx) problems.push(`${id}: target exit is not the first touch`);
      if (!close(exitPrice, target)) problems.push(`${id}: target price ${exitPrice} vs ${target}`);
      if (deadlineIdx >= 0 && deadlineIdx < exitIdx) problems.push(`${id}: held past deadline`);
    } else if (row.exitReason === "time") {
      if (touchIdx >= 0) problems.push(`${id}: time exit after a target touch`);
      if (deadlineIdx !== exitIdx) problems.push(`${id}: time exit not on the first session on/after the deadline`);
      if (!close(exitPrice, bars[exitIdx].close)) problems.push(`${id}: time exit not at close`);
    } else {
      if (touchIdx >= 0) problems.push(`${id}: open at end despite a target touch`);
      if (deadlineIdx >= 0 && deadlineIdx <= exitIdx) problems.push(`${id}: open at end past deadline`);
      if (!close(exitPrice, bars[exitIdx].close)) problems.push(`${id}: final mark not at last close`);
    }
  }
  console.log(`audited ${lines.length} trades, ${problems.length} problems`);
  for (const p of problems.slice(0, 20)) console.log(`  ${p}`);
  if (problems.length) process.exit(1);
}

main();
