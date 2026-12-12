/**
 * Profiles the desk scan before and after the strategy switch on the frozen snapshot, with a fake
 * Yahoo client that counts requests. Uses the in-memory book; refuses to run with DATABASE_URL.
 *
 *   npx tsx scripts/profile-desk.ts
 */
import { loadUniverse } from "../research/time-limit/data";
import { installIntlCache, uninstallIntlCache } from "../research/time-limit/intl-cache";
import { liveSetup as deployedWeekly } from "../research/time-limit/strategies/weekly-3a47932/live-signal";
import { executeSymbols, marketRequests, setMarketFetcher } from "../src/lib/scan";
import { loadSp500 } from "../src/lib/sp500";
import { setActiveStrategyForTests } from "../src/lib/strategy/active";
import { clearEvalCache, evalCacheStats, evaluateLive } from "../src/lib/strategy/live";
import { STRATEGIES } from "../src/lib/strategy/registry";
import type { Candle } from "../src/lib/types";

if (process.env.DATABASE_URL) throw new Error("profile-desk uses the in-memory book only; unset DATABASE_URL");

async function main() {
  installIntlCache();
  const universe = loadUniverse();
  uninstallIntlCache();
  const byYahoo = new Map(universe.series.map((s) => [s.yahoo, s.daily]));
  const symbols = loadSp500().map((c) => c.symbol);
  const bytes = (candles: Candle[]) => candles.length * 6 * 8;

  // Deployed path (3a47932): every 10-minute scan refetched 10 years for all 505 names and ran
  // the weekly rule on each, with a fresh Intl formatter per candle.
  let t = performance.now();
  let oldBuys = 0;
  for (const s of universe.series) if (deployedWeekly(s.daily).buy) oldBuys++;
  const oldCpu = performance.now() - t;
  const oldRequests = symbols.length;
  const oldBytes = universe.series.reduce((n, s) => n + bytes(s.daily), 0);

  // New path: same 505 names through executeSymbols with the counting fake client.
  let historyBytes = 0;
  let quoteBytes = 0;
  const fake: Parameters<typeof setMarketFetcher>[0] = async (yahoo, _interval, range) => {
    const daily = byYahoo.get(yahoo);
    if (!daily) return null;
    const candles = range === "5d" ? daily.slice(-5) : daily;
    if (range === "5d") quoteBytes += bytes(candles);
    else historyBytes += bytes(candles);
    const last = daily.at(-1)!;
    return { candles, quote: { price: last.close, time: last.time, changePct: 0, currency: "USD" } };
  };

  const rows: string[] = [];
  const realNow = Date.now;
  for (const id of ["monthly-stoch-v2", "weekly-v1"] as const) {
    setActiveStrategyForTests(id);
    setMarketFetcher(fake);
    clearEvalCache();
    for (const scan of [1, 2]) {
      const offset = (scan - 1) * 10 * 60_000;
      Date.now = () => realNow() + offset;
      historyBytes = 0;
      quoteBytes = 0;
      const before = { ...marketRequests };
      const hits = evalCacheStats.hits;
      t = performance.now();
      await executeSymbols(symbols);
      const cpu = performance.now() - t;
      rows.push(
        `| ${id} scan ${scan} (+${scan * 10 - 10} min) | ${marketRequests.history - before.history} | ${marketRequests.quote - before.quote} | ${((historyBytes + quoteBytes) / 1e6).toFixed(1)} MB | ${(cpu / 1000).toFixed(1)} s | ${evalCacheStats.hits - hits} |`,
      );
    }
  }

  Date.now = realNow;

  // Decisions with and without the cache, on every symbol.
  setActiveStrategyForTests(null);
  let diffs = 0;
  for (const s of universe.series) {
    const now = s.daily.at(-1)!.time + 3_600_000;
    clearEvalCache();
    const cold = evaluateLive(STRATEGIES["monthly-stoch-v2"], s.symbol, s.daily, now);
    const warm = evaluateLive(STRATEGIES["monthly-stoch-v2"], s.symbol, s.daily, now);
    if (JSON.stringify(cold) !== JSON.stringify(warm)) diffs++;
  }

  console.log("| Scan | 10-year requests | 5-day requests | Payload (candle values) | CPU | Cached evaluations |");
  console.log("|---|---|---|---|---|---|");
  console.log(`| deployed 3a47932, every scan | ${oldRequests} | 0 | ${(oldBytes / 1e6).toFixed(1)} MB | ${(oldCpu / 1000).toFixed(1)} s | 0 |`);
  for (const row of rows) console.log(row);
  console.log(`\nDeployed weekly buys on the snapshot: ${oldBuys}. Cache changed ${diffs} of ${universe.series.length} decisions.`);
  process.exit(0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
