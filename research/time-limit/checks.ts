import assert from "node:assert/strict";
import { simulate, summarize, type EngineSymbol, type RunSpec } from "./engine";
import type { SignalBar } from "./signals";
import type { Candle } from "./strategies/weekly-3a47932/types";

type Bar = [date: string, open: number, high: number, low: number, close: number];

function candles(rows: Bar[]): Candle[] {
  return rows.map(([date, open, high, low, close]) => ({
    time: Date.parse(`${date}T14:30:00Z`),
    open,
    high,
    low,
    close,
    volume: 1,
  }));
}
function signal(date: string, buy: boolean, confidence = 80): SignalBar {
  return { date, index: 0, buy, confidence, rsi: 20, tsi: -12.5, stoch: 3 };
}
const flat = (date: string, close = 100, high = 101): Bar => [date, close, high, close - 1, close];
const base: Omit<RunSpec, "id" | "holdDays"> = { from: "2024-01-01", to: "2024-12-31", fill: "close" };

const checks: [string, () => void][] = [
  [
    "target and time limit on the same session: target wins at the exact target price",
    () => {
      const sym: EngineSymbol = {
        symbol: "AAA",
        daily: candles([flat("2024-01-08"), flat("2024-01-12"), flat("2024-01-19"), ["2024-01-22", 100, 106, 89, 90]]),
        signals: [signal("2024-01-08", true)],
      };
      const run = simulate([sym], { ...base, id: "t1", holdDays: 14 });
      assert.equal(run.trades.length, 1);
      assert.equal(run.trades[0].exitReason, "target");
      assert.equal(run.trades[0].exitDate, "2024-01-22");
      assert.ok(Math.abs(run.trades[0].exitPrice - 105) < 1e-9);
    },
  ],
  [
    "time limit without a touch exits at that session's close",
    () => {
      const sym: EngineSymbol = {
        symbol: "AAA",
        daily: candles([flat("2024-01-08"), flat("2024-01-19"), ["2024-01-22", 100, 104, 89, 90], flat("2024-01-23", 120, 130)]),
        signals: [signal("2024-01-08", true)],
      };
      const run = simulate([sym], { ...base, id: "t2", holdDays: 14 });
      assert.equal(run.trades[0].exitReason, "time");
      assert.equal(run.trades[0].exitDate, "2024-01-22");
      assert.equal(run.trades[0].exitPrice, 90);
      assert.equal(run.trades[0].daysHeld, 14);
    },
  ],
  [
    "weekend deadline rolls to the next session",
    () => {
      const sym: EngineSymbol = {
        symbol: "AAA",
        daily: candles([flat("2024-01-04"), flat("2024-01-05"), flat("2024-01-08", 97), flat("2024-01-09")]),
        signals: [signal("2024-01-04", true)],
      };
      const run = simulate([sym], { ...base, id: "t3", holdDays: 2 });
      assert.equal(run.trades[0].deadline, "2024-01-06");
      assert.equal(run.trades[0].exitDate, "2024-01-08");
      assert.equal(run.trades[0].exitPrice, 97);
    },
  ],
  [
    "a deadline on a day the symbol did not trade uses the symbol's next session",
    () => {
      const sym: EngineSymbol = {
        symbol: "AAA",
        daily: candles([flat("2024-01-05"), flat("2024-01-18"), flat("2024-01-22", 98)]),
        signals: [signal("2024-01-05", true)],
      };
      const other: EngineSymbol = {
        symbol: "ZZZ",
        daily: candles([flat("2024-01-05"), flat("2024-01-18"), flat("2024-01-19"), flat("2024-01-22")]),
        signals: [],
      };
      const run = simulate([sym, other], { ...base, id: "t4", holdDays: 14 });
      const trade = run.trades.find((t) => t.ticker === "AAA")!;
      assert.equal(trade.deadline, "2024-01-19");
      assert.equal(trade.exitDate, "2024-01-22");
      assert.equal(trade.exitReason, "time");
    },
  ],
  [
    "a final open position is marked at the last close and counted as open",
    () => {
      const sym: EngineSymbol = {
        symbol: "AAA",
        daily: candles([flat("2024-01-08"), flat("2024-01-09", 90), flat("2024-01-10", 80)]),
        signals: [signal("2024-01-08", true)],
      };
      const run = simulate([sym], { ...base, id: "t5", holdDays: null });
      const s = summarize(run);
      assert.equal(s.openAtEnd, 1);
      assert.equal(s.closedTrades, 0);
      assert.equal(run.trades[0].exitReason, "open at end");
      assert.equal(run.trades[0].exitPrice, 80);
      const last = run.days[run.days.length - 1];
      assert.ok(Math.abs(last.equity - (last.cash + run.trades[0].quantity * 80)) < 1e-9);
      assert.ok(Math.abs(s.endingEquity - (10_000 - run.trades[0].cost + run.trades[0].cost * 0.8)) < 1e-6);
    },
  ],
  [
    "cash released by an exit funds a same-session replacement without double counting",
    () => {
      const a: EngineSymbol = {
        symbol: "AAA",
        daily: candles([flat("2024-01-08"), flat("2024-01-09"), ["2024-01-10", 100, 106, 99, 104]]),
        signals: [signal("2024-01-08", true, 100)],
      };
      const b: EngineSymbol = {
        symbol: "BBB",
        daily: candles([flat("2024-01-08"), flat("2024-01-09"), flat("2024-01-10")]),
        signals: [signal("2024-01-08", true, 100)],
      };
      const c: EngineSymbol = {
        symbol: "CCC",
        daily: candles([flat("2024-01-08"), flat("2024-01-09"), flat("2024-01-10")]),
        signals: [signal("2024-01-09", true, 90), signal("2024-01-10", true, 90)],
      };
      const run = simulate([a, b, c], { ...base, id: "t6", holdDays: null });
      assert.deepEqual(run.skips.map((s) => [s.date, s.ticker, s.reason]), [["2024-01-09", "CCC", "cash"]]);
      const day2 = run.days.find((d) => d.date === "2024-01-09")!;
      assert.equal(day2.cash, 0);
      const exitA = run.trades.find((t) => t.ticker === "AAA")!;
      const entryC = run.trades.find((t) => t.ticker === "CCC")!;
      assert.equal(exitA.exitDate, "2024-01-10");
      assert.equal(entryC.entryDate, "2024-01-10");
      assert.ok(entryC.cost <= exitA.proceeds + 1e-9);
      const day3 = run.days.find((d) => d.date === "2024-01-10")!;
      assert.ok(Math.abs(day3.cash - (exitA.proceeds - entryC.cost)) < 1e-6);
      assert.ok(Math.abs(day3.equity - (day3.cash + day3.invested)) < 1e-9);
      const s = summarize(run);
      assert.equal(s.skippedCashSignalBars, 1);
      assert.equal(s.skippedCashEpisodes, 1);
    },
  ],
  [
    "same-close entries cannot take the target on the entry session",
    () => {
      const sym: EngineSymbol = {
        symbol: "AAA",
        daily: candles([["2024-01-08", 95, 110, 94, 100], flat("2024-01-09")]),
        signals: [signal("2024-01-08", true)],
      };
      const run = simulate([sym], { ...base, id: "t7", holdDays: null });
      assert.equal(run.trades[0].exitReason, "open at end");
    },
  ],
  [
    "next-open entries fill at the next open and can take the target that session",
    () => {
      const sym: EngineSymbol = {
        symbol: "AAA",
        daily: candles([flat("2024-01-08", 90), ["2024-01-09", 100, 106, 99, 101], flat("2024-01-10")]),
        signals: [signal("2024-01-08", true)],
      };
      const run = simulate([sym], { ...base, id: "t8", holdDays: null, fill: "open" });
      assert.equal(run.trades[0].entryDate, "2024-01-09");
      assert.equal(run.trades[0].entryPrice, 100);
      assert.equal(run.trades[0].exitReason, "target");
      assert.equal(run.trades[0].exitDate, "2024-01-09");
    },
  ],
  [
    "a symbol is not re-entered until a non-buy bar re-arms it",
    () => {
      const sym: EngineSymbol = {
        symbol: "AAA",
        daily: candles([flat("2024-01-08"), ["2024-01-09", 100, 106, 99, 100], flat("2024-01-10"), flat("2024-01-11"), flat("2024-01-12")]),
        signals: [signal("2024-01-08", true), signal("2024-01-10", true), signal("2024-01-11", false), signal("2024-01-12", true)],
      };
      const run = simulate([sym], { ...base, id: "t9", holdDays: null });
      assert.deepEqual(run.trades.map((t) => t.entryDate), ["2024-01-08", "2024-01-12"]);
    },
  ],
];

let failed = 0;
for (const [name, check] of checks) {
  try {
    check();
    console.log(`ok   ${name}`);
  } catch (error) {
    failed++;
    console.log(`FAIL ${name}\n     ${(error as Error).message}`);
  }
}
console.log(`${checks.length - failed}/${checks.length} checks passed`);
if (failed) process.exit(1);
