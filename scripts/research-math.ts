import { performanceStats, runStudy } from "../src/lib/research";
import type { Candle } from "../src/lib/types";

function assert(cond: boolean, message: string) {
  if (!cond) throw new Error(message);
}

const up = Array.from({ length: 36 }, (_, i) => ({
  time: Date.UTC(2020, 0, 31) + i * 30 * 24 * 60 * 60 * 1000,
  equity: 10000 * 1.01 ** i,
}));
const upStats = performanceStats(up);
assert(upStats.maxDrawdown === 0, "a rising curve has no drawdown");
assert(upStats.cagr != null && upStats.cagr > 0, "a rising curve has positive CAGR");
assert(upStats.sharpe != null && upStats.sharpe > 0, "a steady rise has a positive Sharpe");

const crash = performanceStats([
  { time: Date.UTC(2020, 0, 31), equity: 10000 },
  { time: Date.UTC(2020, 6, 31), equity: 15000 },
  { time: Date.UTC(2021, 0, 31), equity: 9000 },
]);
assert(
  crash.maxDrawdown != null && Math.abs(crash.maxDrawdown - (9000 / 15000 - 1)) < 1e-9,
  "drawdown is the worst peak-to-trough",
);

const flat = performanceStats(
  Array.from({ length: 18 }, (_, i) => ({
    time: Date.UTC(2020, i, 1),
    equity: 10000,
  })),
);
assert(flat.sharpe == null, "a flat curve has no Sharpe");
assert(flat.maxDrawdown === 0, "a flat curve has no drawdown");

function daily(symbolSeed: number): Candle[] {
  const out: Candle[] = [];
  let price = 100 + symbolSeed;
  const start = Date.UTC(2016, 0, 4);
  for (let i = 0; i < 2600; i++) {
    const wave = Math.sin((i + symbolSeed * 17) / 40);
    const drift = 0.00015;
    const shock = i % 400 === 0 ? -0.12 : 0;
    price = Math.max(5, price * (1 + drift + wave * 0.01 + shock));
    const time = start + i * 24 * 60 * 60 * 1000;
    out.push({
      time,
      open: price,
      high: price * 1.01,
      low: price * 0.99,
      close: price,
      volume: 1_000_000,
    });
  }
  return out;
}

const report = runStudy({
  spy: daily(1),
  names: Array.from({ length: 10 }, (_, i) => ({ symbol: `N${i}`, daily: daily(i + 3) })),
});
assert(report.rows.length === 5, "four rules plus SPY");
assert(report.rows.every((row) => row.curve.length === report.rows[0].curve.length), "shared clock");
assert(report.note.includes("Sharpe"), "the note names the Sharpe ratio");
assert(report.years > 4, "the measured window is several years");
console.log(
  report.rows
    .map((row) => `${row.label} sharpe=${row.sharpe?.toFixed(2)} cagr=${row.cagr?.toFixed(3)} dd=${row.maxDrawdown?.toFixed(3)} entries=${row.entries}`)
    .join("\n"),
);
console.log("math ok");
