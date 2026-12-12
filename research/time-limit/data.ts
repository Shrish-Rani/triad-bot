import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { loadSp500 } from "../../src/lib/sp500";
import { etMonthKey, etParts, etWeekKey } from "./strategies/weekly-3a47932/time";
import type { Candle } from "./strategies/weekly-3a47932/types";

export const STUDY_DIR = path.join(process.cwd(), "research", "time-limit");
export const BARS_DIR = path.join(STUDY_DIR, "data", "bars");
export const OUT_DIR = path.join(STUDY_DIR, "out");

export type Series = { symbol: string; yahoo: string; daily: Candle[] };
export type Universe = {
  series: Series[];
  listed: number;
  missing: { symbol: string; reason: string }[];
  snapshotHash: string;
  lastCandle: string;
};

const dateMemo = new Map<number, string>();
/** New York calendar date of a candle, YYYY-MM-DD. */
export function etDate(ms: number): string {
  let key = dateMemo.get(ms);
  if (!key) {
    key = etParts(ms).key;
    dateMemo.set(ms, key);
  }
  return key;
}

export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

export function daysBetween(from: string, to: string): number {
  const [a, b] = [from, to].map((date) => {
    const [y, m, d] = date.split("-").map(Number);
    return Date.UTC(y, m - 1, d);
  });
  return Math.round((b - a) / 86_400_000);
}

/** Completed bar count, the way the prior comparison counted it (last bar dropped). */
function completedBars(daily: Candle[], keyOf: (ms: number) => string): number {
  const keys = new Set(daily.map((day) => keyOf(day.time)));
  return Math.max(0, keys.size - 1);
}

/**
 * Current S&P 500 list plus QQQ and ^IXIC from data/sp500.csv, the same list the live
 * scanner reads. Fixed list, not point-in-time membership.
 */
export function loadUniverse(): Universe {
  const companies = loadSp500();
  const hash = createHash("sha256");
  const series: Series[] = [];
  const missing: { symbol: string; reason: string }[] = [];
  let last = 0;
  for (const company of companies) {
    const file = path.join(BARS_DIR, `${company.yahoo.replaceAll("^", "_")}.json`);
    if (!existsSync(file)) {
      missing.push({ symbol: company.symbol, reason: "no daily history in the frozen snapshot" });
      continue;
    }
    const raw = readFileSync(file);
    hash.update(company.yahoo).update(raw);
    const daily = (JSON.parse(raw.toString("utf8")) as Candle[]).sort((a, b) => a.time - b.time);
    const weeks = completedBars(daily, etWeekKey);
    const months = completedBars(daily, etMonthKey);
    if (weeks < 90 || months < 36) {
      missing.push({
        symbol: company.symbol,
        reason: `too little history (${weeks} completed weeks, ${months} completed months; needs 90 and 36)`,
      });
      continue;
    }
    last = Math.max(last, daily[daily.length - 1].time);
    series.push({ symbol: company.symbol, yahoo: company.yahoo, daily });
  }
  return {
    series,
    listed: companies.length,
    missing,
    snapshotHash: hash.digest("hex").slice(0, 16),
    lastCandle: etDate(last),
  };
}
