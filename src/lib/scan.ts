import { analyzeBook, refineTradesWithHourly, type BookParams, type BookResult } from "./book";
import { readNews, type NewsRead } from "./headlines";
import type { ReplayTrade } from "./live-signal";
import { fetchFreshNews } from "./newsfeed";
import { isOpen, lastEntryTimes, reconcilePaper } from "./paper";
import { findCompany, loadSp500, type Company } from "./sp500";
import { activeStrategy, publicStrategy, type PublicStrategy } from "./strategy/active";
import { entryWindowOpen, evaluateLive, replayTrades } from "./strategy/live";
import { etDate } from "./strategy/market-time";
import { etMonthKey, etWeekKey } from "./time";
import type { Candle } from "./types";
import { fetchChart, type Headline, type LiveQuote } from "./yahoo";

export type LeaderRow = {
  symbol: string;
  name: string;
  sector: string;
  price: number | null;
  priceTime: number | null;
  changePct: number | null;
  action: BookResult["action"];
  reasons: string[];
  newsStatus: NewsRead["status"] | "unknown";
  headline: string | null;
  headlineTime: number | null;
  totalReturnPct: number;
  endingValue: number;
  tradeCount: number;
  winRate: number | null;
  openPnlPct: number | null;
  confidence: number;
};

export type Leaderboard = {
  rows: LeaderRow[];
  scannedAt: number;
  failed: number;
  universe: number;
  profitPct: number;
  stopPct: number | null;
  replays: (ReplayTrade & { symbol: string; name: string })[];
  strategy: PublicStrategy;
};

type MarketSnap = {
  at: number;
  quote: LiveQuote | null;
  daily: Candle[];
  headlines: Headline[];
};

type History = { daily: Candle[]; fetchedAt: number; period: string };
type QuoteSnap = { quote: LiveQuote | null; recent: Candle[]; at: number };

const histories = new Map<string, History>();
const quotes = new Map<string, QuoteSnap>();
/** Ten years of daily candles change only when a bar completes or Yahoo corrects data. */
const HISTORY_TTL_MS = 6 * 60 * 60_000;
const QUOTE_TTL_MS = 5 * 60_000;
export const marketRequests = { history: 0, quote: 0 };

let fetcher: typeof fetchChart = fetchChart;
/** Test and profiling hook: swaps the Yahoo client. */
export function setMarketFetcher(next: typeof fetchChart | null) {
  fetcher = next ?? fetchChart;
  histories.clear();
  quotes.clear();
  marketRequests.history = 0;
  marketRequests.quote = 0;
}

export const BOOK_POLICY = { profitPct: 5, stopPct: null as number | null };

async function mapPool<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let cursor = 0;
  async function worker() {
    while (cursor < items.length) {
      const index = cursor++;
      out[index] = await fn(items[index]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => worker()));
  return out;
}

const periodKey = (ms: number) => `${etWeekKey(ms)}|${etMonthKey(ms)}`;

async function loadHistory(company: Company, now: number): Promise<History | null> {
  const hit = histories.get(company.symbol);
  if (hit && now - hit.fetchedAt < HISTORY_TTL_MS && hit.period === periodKey(now)) return hit;
  marketRequests.history++;
  const chart = await fetcher(company.yahoo, "1d", "10y");
  if (!chart || chart.candles.length < 80) return hit ?? null;
  const next = { daily: chart.candles, fetchedAt: now, period: periodKey(now) };
  histories.set(company.symbol, next);
  return next;
}

async function loadQuote(company: Company, now: number): Promise<QuoteSnap | null> {
  const hit = quotes.get(company.symbol);
  if (hit && now - hit.at < QUOTE_TTL_MS) return hit;
  marketRequests.quote++;
  const chart = await fetcher(company.yahoo, "1d", "5d");
  if (!chart) return hit ?? null;
  const next = { quote: chart.quote, recent: chart.candles, at: now };
  quotes.set(company.symbol, next);
  return next;
}

/** Overlays the latest few sessions on the cached history, one candle per New York date. */
export function mergeCandles(history: Candle[], recent: Candle[]): Candle[] {
  if (!recent.length) return history;
  const byDate = new Map(history.map((c) => [etDate(c.time), c]));
  for (const c of recent) byDate.set(etDate(c.time), c);
  return [...byDate.values()].sort((a, b) => a.time - b.time);
}

async function loadMarket(company: Company, withQuote: boolean): Promise<MarketSnap | null> {
  const now = Date.now();
  const history = await loadHistory(company, now);
  if (!history) return null;
  const quote = withQuote ? await loadQuote(company, now) : null;
  const limit = now + 60_000;
  const daily = (quote ? mergeCandles(history.daily, quote.recent) : history.daily).filter((c) => c.time <= limit);
  return {
    at: now,
    quote: quote?.quote ? { ...quote.quote, time: Math.min(quote.quote.time, now) } : null,
    daily,
    headlines: [],
  };
}

async function quoteRow(company: Company, snap: MarketSnap, lastEntry: number | null): Promise<LeaderRow> {
  const setup = evaluateLive(activeStrategy(), company.symbol, snap.daily, Date.now(), lastEntry).setup;
  const held = await isOpen(company.symbol);
  const price = snap.quote?.price ?? snap.daily[snap.daily.length - 1]?.close ?? null;
  const priceTime = snap.quote?.time ?? snap.daily[snap.daily.length - 1]?.time ?? Date.now();
  const action: BookResult["action"] = held ? "hold" : setup.buy ? "buy" : "hold";
  return {
    symbol: company.symbol,
    name: company.name,
    sector: company.sector,
    price,
    priceTime,
    changePct: snap.quote?.changePct ?? null,
    action,
    reasons: [setup.reason],
    newsStatus: "quiet",
    headline: null,
    headlineTime: null,
    totalReturnPct: 0,
    endingValue: 1000,
    tradeCount: 0,
    winRate: null,
    openPnlPct: null,
    confidence: setup.confidence,
  };
}

export async function scanSymbols(symbols: string[]): Promise<Leaderboard> {
  const wanted = new Set(symbols.map((s) => s.toUpperCase()));
  const universe = loadSp500().filter((c) => wanted.has(c.symbol.toUpperCase()));
  const loaded = await mapPool(universe, 8, async (company) => ({
    company,
    snap: await loadMarket(company, true),
  }));
  const strategy = activeStrategy();
  const entries = await lastEntryTimes();
  const rows: LeaderRow[] = [];
  const replays: Leaderboard["replays"] = [];
  let failed = 0;
  for (const item of loaded) {
    if (!item.snap) {
      failed += 1;
      rows.push({
        symbol: item.company.symbol,
        name: item.company.name,
        sector: item.company.sector,
        price: null,
        priceTime: null,
        changePct: null,
        action: "hold",
        reasons: ["Yahoo Finance did not return a usable price history."],
        newsStatus: "unknown",
        headline: null,
        headlineTime: null,
        totalReturnPct: 0,
        endingValue: 1000,
        tradeCount: 0,
        winRate: null,
        openPnlPct: null,
        confidence: 0,
      });
      continue;
    }
    rows.push(await quoteRow(item.company, item.snap, entries.get(item.company.symbol) ?? null));
    for (const trade of replayTrades(strategy, item.snap.daily, Date.now())) {
      replays.push({ ...trade, symbol: item.company.symbol, name: item.company.name });
    }
  }
  rows.sort((a, b) => b.confidence - a.confidence || a.symbol.localeCompare(b.symbol));
  return {
    rows,
    scannedAt: Date.now(),
    failed,
    universe: universe.length,
    profitPct: BOOK_POLICY.profitPct,
    stopPct: null,
    replays,
    strategy: publicStrategy(strategy),
  };
}

/**
 * Server-only. Opens and closes paper orders under the active strategy. Held tickers are marked
 * and checked for headline exits every scan. Finished-bar strategies fetch a quote only for
 * held tickers and live candidates, and buy only during the regular session of the first
 * trading day after the bar. Pass the whole universe so same-day candidates are ranked together.
 */
export async function executeSymbols(symbols: string[]): Promise<void> {
  const wanted = new Set(symbols.map((s) => s.toUpperCase()));
  const universe = loadSp500().filter((c) => wanted.has(c.symbol.toUpperCase()));
  const strategy = activeStrategy();
  const entries = await lastEntryTimes();
  const now = Date.now();
  const loaded = await mapPool(universe, 4, async (company) => {
    const held = await isOpen(company.symbol);
    const lastEntry = entries.get(company.symbol) ?? null;
    let snap = await loadMarket(company, held || strategy.signalBar === "in-progress");
    if (!snap) return null;
    let live = evaluateLive(strategy, company.symbol, snap.daily, now, lastEntry);
    if (!held && !live.setup.buy) return null;
    if (!snap.quote) {
      snap = await loadMarket(company, true);
      if (!snap) return null;
      live = evaluateLive(strategy, company.symbol, snap.daily, now, lastEntry);
      if (!held && !live.setup.buy) return null;
    }
    return { company, snap, live, held };
  });
  const ready = loaded.filter((item): item is NonNullable<typeof item> => item != null);
  // Held lots first so exits free cash, then buys by confidence, lower RSI, then ticker: the
  // order the backtest used for signals arriving on the same day.
  ready.sort(
    (a, b) =>
      Number(b.held) - Number(a.held) ||
      b.live.setup.confidence - a.live.setup.confidence ||
      (a.live.setup.rsi ?? 50) - (b.live.setup.rsi ?? 50) ||
      a.company.symbol.localeCompare(b.company.symbol),
  );
  for (const { company, snap, live, held } of ready) {
    const price = snap.quote?.price ?? snap.daily.at(-1)?.close;
    const priceTime = snap.quote?.time ?? snap.daily.at(-1)?.time ?? now;
    if (price == null) continue;
    if (!held && !entryWindowOpen(strategy, now, snap.quote?.time ?? null)) continue;
    const headlines = live.setup.buy || held ? await fetchFreshNews(company) : [];
    const news = readNews(company, headlines, Date.now());
    await reconcilePaper({
      symbol: company.symbol,
      name: company.name,
      price,
      priceTime: Math.min(priceTime, Date.now()),
      profitPct: strategy.targetPct,
      stopPct: null,
      setup: live.setup,
      news,
      strategy,
    });
  }
}

export async function loadCompany(symbol: string, params: BookParams) {
  const company = findCompany(symbol);
  if (!company) return null;
  const snap = await loadMarket(company, true);
  if (!snap) return null;
  const hourly = await fetchChart(company.yahoo, "60m", "730d");
  const news = readNews(company, snap.headlines, snap.quote?.time ?? Date.now());
  const book = analyzeBook(
    snap.daily,
    news,
    params,
    snap.quote ? { price: snap.quote.price, time: snap.quote.time } : undefined,
  );
  const trades = refineTradesWithHourly(book.trades, hourly?.candles ?? []);
  const daily = snap.daily.slice(-420);
  const strategy = activeStrategy();
  const entries = await lastEntryTimes();
  const live = evaluateLive(strategy, company.symbol, snap.daily, Date.now(), entries.get(company.symbol) ?? null);
  const held = await isOpen(company.symbol);
  const action: BookResult["action"] = held ? "hold" : live.setup.buy ? (news.status === "adverse" ? "avoid" : "buy") : "hold";
  return {
    company,
    quote: snap.quote,
    news,
    profitPct: params.profitPct,
    stopPct: params.stopPct,
    strategy: publicStrategy(strategy),
    action,
    reasons: [live.setup.reason],
    thresholds: book.thresholds,
    totalReturnPct: book.totalReturnPct,
    endingValue: book.endingValue,
    winRate: book.winRate,
    maxDrawdownPct: book.maxDrawdownPct,
    openPnlPct: book.openPnlPct,
    trades,
    weekly: book.weekly.slice(-160),
    monthly: book.monthly.slice(-80),
    daily,
  };
}
