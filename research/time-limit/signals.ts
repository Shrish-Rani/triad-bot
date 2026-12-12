import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { etDate, loadUniverse, OUT_DIR, STUDY_DIR } from "./data";
import { installIntlCache } from "./intl-cache";
import { calcRsi, calcStochRsi, calcTsi } from "./strategies/weekly-3a47932/indicators";
import { liveSetup as weeklySetup } from "./strategies/weekly-3a47932/live-signal";
import { liveSetup as monthlySetup } from "./strategies/monthly-e1d3863/live-signal";
import { MIN_CONFIDENCE } from "./strategies/weekly-3a47932/sizing";
import { etMonthKey, etWeekKey } from "./strategies/weekly-3a47932/time";
import type { Candle } from "./strategies/weekly-3a47932/types";

export type StrategyId = "weekly" | "monthly";
export type SignalBar = {
  /** New York date of the bar's last daily candle; the bar is complete after that close. */
  date: string;
  /** Index of the bar among the symbol's bars, 0-based. */
  index: number;
  buy: boolean;
  confidence: number;
  rsi: number | null;
  /** Signed True Strength Index; negative means below zero. */
  tsi: number | null;
  stoch: number | null;
};
export type SignalSet = Record<string, SignalBar[]>;

export const SIGNAL_FROM = "2019-11-29";
const SIGNAL_DIR = path.join(OUT_DIR, "signals");
const SHARDS = 4;

type BarEnd = { index: number; last: number };

/** Index of each bar's last daily candle, with the in-progress last bar dropped. */
export function completedBarEnds(daily: Candle[], keyOf: (ms: number) => string): BarEnd[] {
  const ends: BarEnd[] = [];
  let key = "";
  daily.forEach((day, i) => {
    const next = keyOf(day.time);
    if (next !== key) {
      key = next;
      ends.push({ index: ends.length, last: i });
    } else ends[ends.length - 1].last = i;
  });
  return ends.slice(0, -1);
}

const SETUP = { weekly: weeklySetup, monthly: monthlySetup } as const;
const KEY = { weekly: etWeekKey, monthly: etMonthKey } as const;

/** Runs the commit's own liveSetup on the history as it stood at each completed bar. */
export function realSignals(strategy: StrategyId, daily: Candle[], from = SIGNAL_FROM): SignalBar[] {
  const out: SignalBar[] = [];
  for (const end of completedBarEnds(daily, KEY[strategy])) {
    const date = etDate(daily[end.last].time);
    if (date < from) continue;
    const setup = SETUP[strategy](daily.slice(0, end.last + 1));
    out.push({
      date,
      index: end.index,
      buy: setup.buy,
      confidence: setup.confidence,
      rsi: setup.rsi,
      tsi: setup.tsi,
      stoch: setup.stoch,
    });
  }
  return out;
}

export type RuleParams = {
  keyOf: (ms: number) => string;
  minBars: number;
  /** null means the full history to date. */
  longWindow: number | null;
  longFraction: number;
  shortWindow: number;
  shortFraction: number;
  shortMinLength: number;
  /** null means the full history to date. */
  rsiWindow: number | null;
};

export const WEEKLY_PARAMS: RuleParams = {
  keyOf: etWeekKey, minBars: 90, longWindow: 52, longFraction: 0.15,
  shortWindow: 12, shortFraction: 0.2, shortMinLength: 8, rsiWindow: 52,
};
export const MONTHLY_PARAMS: RuleParams = {
  keyOf: etMonthKey, minBars: 36, longWindow: null, longFraction: 0.2,
  shortWindow: 12, shortFraction: 0.15, shortMinLength: 8, rsiWindow: null,
};
/** Replication-only modification from the prior report, not a deployed rule. */
export const MATCHED_PARAMS: RuleParams = {
  keyOf: etMonthKey, minBars: 36, longWindow: 12, longFraction: 0.15,
  shortWindow: 3, shortFraction: 0.2, shortMinLength: 3, rsiWindow: 12,
};

function finite(values: (number | null)[]): number[] {
  return values.filter((v): v is number => v != null && Number.isFinite(v));
}
function extremity(current: number, values: number[]): number {
  const low = Math.min(...values);
  const high = Math.max(...values);
  if (high === low) return 1;
  return Math.min(1, Math.max(0, (high - current) / (high - low)));
}
function nearLow(current: number | null, window: number[], fraction: number, minLength: number): boolean {
  if (current == null || window.length < minLength) return false;
  const low = Math.min(...window);
  const high = Math.max(...window);
  return current <= low + Math.max((high - low) * fraction, 0.75);
}
const tail = <T,>(values: T[], end: number, size: number | null) =>
  values.slice(size == null ? 0 : Math.max(0, end + 1 - size), end + 1);

/**
 * Same structure as both liveSetup functions with the windows as parameters. Indicators are
 * causal, so computing them once over the series gives the same value at each bar as
 * recomputing on the truncated history. Confidence is only meaningful when buy is true.
 */
export function paramSignals(params: RuleParams, daily: Candle[], from = SIGNAL_FROM): SignalBar[] {
  const ends = completedBarEnds(daily, params.keyOf);
  const closes = ends.map((end) => daily[end.last].close);
  const rsi = calcRsi(closes, 14);
  const { tsi } = calcTsi(closes, 25, 13, 7);
  const { k } = calcStochRsi(closes, 14, 14, 3, 3);
  const out: SignalBar[] = [];
  for (const end of ends) {
    const date = etDate(daily[end.last].time);
    if (date < from) continue;
    const i = end.index;
    const base = { date, index: i, rsi: rsi[i], tsi: tsi[i], stoch: k[i] };
    if (i + 1 < params.minBars) {
      out.push({ ...base, buy: false, confidence: 0, rsi: null, tsi: null, stoch: null });
      continue;
    }
    const tsiNow = tsi[i];
    const stochNow = k[i];
    const rsiNow = rsi[i];
    const longTsi = finite(tail(tsi, i, params.longWindow));
    const longStoch = finite(tail(k, i, params.longWindow));
    const rsiWindow = finite(tail(rsi, i, params.rsiWindow));
    const shortTsi = finite(tail(tsi, i, params.shortWindow));
    const shortStoch = finite(tail(k, i, params.shortWindow));
    const washed = tsiNow != null && tsiNow <= 0 && stochNow != null && stochNow <= 25;
    const lined =
      washed &&
      nearLow(tsiNow, longTsi, params.longFraction, 8) &&
      nearLow(stochNow, longStoch, params.longFraction, 8) &&
      nearLow(tsiNow, shortTsi, params.shortFraction, params.shortMinLength) &&
      nearLow(stochNow, shortStoch, params.shortFraction, params.shortMinLength);
    const tsiScore = tsiNow == null || longTsi.length < 8 ? 0 : extremity(tsiNow, longTsi);
    const stochScore = stochNow == null || longStoch.length < 8 ? 0 : extremity(stochNow, longStoch);
    const rsiScore = rsiNow == null || rsiWindow.length < 8 ? 0 : extremity(rsiNow, rsiWindow);
    const confidence = Math.max(0, Math.min(100, Math.round(tsiScore * 40 + stochScore * 40 + 12 + rsiScore * 8)));
    out.push({ ...base, buy: lined && confidence >= MIN_CONFIDENCE, confidence });
  }
  return out;
}

function codeHash(): string {
  const hash = createHash("sha256");
  for (const dir of ["weekly-3a47932", "monthly-e1d3863"]) {
    const folder = path.join(STUDY_DIR, "strategies", dir);
    for (const file of readdirSync(folder).sort()) hash.update(file).update(readFileSync(path.join(folder, file)));
  }
  return hash.digest("hex").slice(0, 16);
}

function runShard(strategy: StrategyId, shard: number, file: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [...process.execArgv, __filename, "shard", strategy, String(shard), String(SHARDS), file],
      { stdio: "inherit" },
    );
    child.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`${strategy} shard ${shard} exited ${code}`))));
  });
}

/** Real liveSetup signals for every symbol, cached by snapshot and strategy-code hash. */
export async function loadRealSignals(strategy: StrategyId, snapshotHash: string): Promise<SignalSet> {
  mkdirSync(SIGNAL_DIR, { recursive: true });
  const stamp = `${snapshotHash}-${codeHash()}`;
  const file = path.join(SIGNAL_DIR, `${strategy}.json`);
  if (existsSync(file)) {
    const cached = JSON.parse(readFileSync(file, "utf8")) as { stamp: string; signals: SignalSet };
    if (cached.stamp === stamp) return cached.signals;
  }
  const started = performance.now();
  const shardFiles = Array.from({ length: SHARDS }, (_, n) => path.join(SIGNAL_DIR, `${strategy}.${n}.json`));
  await Promise.all(shardFiles.map((shardFile, n) => runShard(strategy, n, shardFile)));
  const signals: SignalSet = {};
  for (const shardFile of shardFiles) Object.assign(signals, JSON.parse(readFileSync(shardFile, "utf8")) as SignalSet);
  writeFileSync(file, JSON.stringify({ stamp, signals }));
  console.log(`  ${strategy}: real liveSetup replayed on ${Object.values(signals).reduce((n, list) => n + list.length, 0)} bars in ${((performance.now() - started) / 1000).toFixed(0)}s`);
  return signals;
}

if (require.main === module && process.argv[2] === "shard") {
  installIntlCache();
  const [, , , strategy, shard, of, file] = process.argv;
  const universe = loadUniverse();
  const out: SignalSet = {};
  universe.series.forEach((series, n) => {
    if (n % Number(of) !== Number(shard)) return;
    out[series.symbol] = realSignals(strategy as StrategyId, series.daily);
  });
  writeFileSync(file, JSON.stringify(out));
}
