import { analyzeBook, refineTradesWithHourly, type BookParams, type BookResult } from "./book";
import { readNews, type NewsRead } from "./headlines";
import { liveSetup, replaySignals, type ReplayTrade } from "./live-signal";
import { fetchFreshNews } from "./newsfeed";
import { isOpen, reconcilePaper } from "./paper";
import { findCompany, loadSp500, type Company } from "./sp500";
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
};

type MarketSnap = {
  at: number;
  quote: LiveQuote | null;
  daily: Candle[];
  headlines: Headline[];
};

const marketCache = new Map<string, MarketSnap>();
const MARKET_TTL_MS = 10 * 60_000;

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

async function loadMarket(company: Company): Promise<MarketSnap | null> {
  const hit = marketCache.get(company.symbol);
  if (hit && Date.now() - hit.at < MARKET_TTL_MS) return hit;
  const chart = await fetchChart(company.yahoo, "1d", "10y");
  if (!chart || chart.candles.length < 80) return hit ?? null;
  const headlines: Headline[] = [];
  const now = Date.now() + 60_000;
  const snap: MarketSnap = {
    at: Date.now(),
    quote: chart.quote
      ? {
          ...chart.quote,
          time: Math.min(chart.quote.time, Date.now()),
        }
      : null,
    daily: chart.candles.filter((candle) => candle.time <= now),
    headlines,
  };
  marketCache.set(company.symbol, snap);
  return snap;
}

async function quoteRow(company: Company, snap: MarketSnap): Promise<LeaderRow> {
  const setup = liveSetup(snap.daily);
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
    snap: await loadMarket(company),
  }));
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
    rows.push(await quoteRow(item.company, item.snap));
    for (const trade of replaySignals(item.snap.daily)) {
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
  };
}

/** Server-only. Opens and closes paper orders. Not used by public routes. */
export async function executeSymbols(symbols: string[]): Promise<void> {
  const wanted = new Set(symbols.map((s) => s.toUpperCase()));
  const universe = loadSp500().filter((c) => wanted.has(c.symbol.toUpperCase()));
  const loaded = await mapPool(universe, 4, async (company) => ({
    company,
    snap: await loadMarket(company),
  }));
  for (const item of loaded) {
    if (!item.snap) continue;
    const setup = liveSetup(item.snap.daily);
    const held = await isOpen(item.company.symbol);
    const headlines = setup.buy || held ? await fetchFreshNews(item.company) : [];
    const news = readNews(item.company, headlines, Date.now());
    const price = item.snap.quote?.price ?? item.snap.daily.at(-1)?.close;
    const priceTime = item.snap.quote?.time ?? item.snap.daily.at(-1)?.time ?? Date.now();
    if (price == null) continue;
    await reconcilePaper({
      symbol: item.company.symbol,
      name: item.company.name,
      price,
      priceTime: Math.min(priceTime, Date.now()),
      profitPct: BOOK_POLICY.profitPct,
      stopPct: null,
      setup,
      news,
    });
  }
}

export async function loadCompany(symbol: string, params: BookParams) {
  const company = findCompany(symbol);
  if (!company) return null;
  const snap = await loadMarket(company);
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
  return {
    company,
    quote: snap.quote,
    news,
    profitPct: params.profitPct,
    stopPct: params.stopPct,
    action: book.action,
    reasons: book.reasons,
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
