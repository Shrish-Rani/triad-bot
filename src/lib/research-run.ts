import { STUDY_BASKET, runStudy, type StudyReport } from "./research";
import { fetchChart } from "./yahoo";

const TTL_MS = 6 * 60 * 60 * 1000;
const POOL = 4;

let cached: { at: number; report: StudyReport } | null = null;
let inflight: Promise<StudyReport> | null = null;

async function mapPool<T>(items: readonly string[], task: (symbol: string) => Promise<T>): Promise<T[]> {
  const out: T[] = new Array(items.length);
  let cursor = 0;
  async function worker() {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      out[index] = await task(items[index]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(POOL, items.length) }, () => worker()));
  return out;
}

async function candlesFor(symbol: string) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const chart = await fetchChart(symbol, "1d", "10y");
    if ((chart?.candles.length ?? 0) > 400) return chart!.candles;
    await new Promise((resolve) => setTimeout(resolve, 350 * (attempt + 1)));
  }
  return [];
}

async function compute(): Promise<StudyReport> {
  const symbols = ["SPY", ...STUDY_BASKET];
  const loaded = await mapPool(symbols, async (symbol) => ({
    symbol,
    daily: await candlesFor(symbol),
  }));
  const spy = loaded.find((row) => row.symbol === "SPY");
  const names = loaded.filter((row) => row.symbol !== "SPY");
  if (!spy || spy.daily.length === 0) throw new Error("SPY prices did not load.");
  return runStudy({ spy: spy.daily, names });
}

/** One shared run. A complete basket is reused for six hours. A partial one is retried sooner. */
export function loadStudy(): Promise<StudyReport> {
  const ttl = cached && cached.report.missing.length === 0 ? TTL_MS : 2 * 60 * 1000;
  if (cached && Date.now() - cached.at < ttl) return Promise.resolve(cached.report);
  if (!inflight) {
    inflight = compute()
      .then((report) => {
        cached = { at: Date.now(), report };
        inflight = null;
        return report;
      })
      .catch((error) => {
        inflight = null;
        throw error;
      });
  }
  return inflight;
}
