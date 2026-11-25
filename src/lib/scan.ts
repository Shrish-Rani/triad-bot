import { analyzeBook, refineTradesWithHourly, type BookParams, type BookResult } from "./book";
import { readNews, type NewsRead } from "./headlines";
import { liveSetup } from "./live-signal";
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
};

type MarketSnap = {
  at: number;
  quote: LiveQuote | null;
  daily: Candle[];
  headlines: Headline[];
};

const marketCache = new Map<string, MarketSnap>();
const MARKET_TTL_MS = 45_000;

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

async function toRow(company: Company, snap: MarketSnap, params: BookParams): Promise<LeaderRow> {
  const setup = liveSetup(snap.daily);
  const held = await isOpen(company.symbol);
  const headlines = setup.buy || held ? await fetchFreshNews(company) : snap.headlines;
  const news = readNews(company, headlines, Date.now());
  const price = snap.quote?.price ?? snap.daily[snap.daily.length - 1]?.close ?? null;
  const priceTime = snap.quote?.time ?? snap.daily[snap.daily.length - 1]?.time ?? Date.now();
  let action: BookResult["action"] = "hold";
  let reasons = [setup.reason];
  let openPnlPct: number | null = null;
  if (price != null) {
    const paper = await reconcilePaper({
      symbol: company.symbol,
      name: company.name,
      price,
      priceTime,
      profitPct: params.profitPct,
      stopPct: params.stopPct,
      setup,
      news,
    });
    if (paper.state === "opened") action = "buy";
    else if (paper.state === "open") action = "hold";
    else if (paper.state === "closed") action = "sell";
    else if (paper.state === "avoid") action = "avoid";
    else if (paper.state === "full") action = "hold";
    if (paper.order && (paper.state === "opened" || paper.state === "open")) {
      openPnlPct = (price / paper.order.entryPrice - 1) * 100;
      reasons = [
        `Bought at $${paper.order.entryPrice.toFixed(2)}.`,
        paper.order.reason,
      ];
    } else if (paper.order && paper.state === "closed") {
      reasons = [
        `Sold at $${paper.order.exitPrice?.toFixed(2)} after buying at $${paper.order.entryPrice.toFixed(2)}.`,
        paper.order.reason,
      ];
    } else if (paper.state === "avoid" && news.headline) {
      reasons = [
        `${setup.reason} Not bought — damaging headline: ${news.headline.title}`,
      ];
    }
  }
  return {
    symbol: company.symbol,
    name: company.name,
    sector: company.sector,
    price,
    priceTime,
    changePct: snap.quote?.changePct ?? null,
    action,
    reasons,
    newsStatus: news.status,
    headline: news.headline?.title ?? null,
    headlineTime: news.headline?.time ?? null,
    totalReturnPct: 0,
    endingValue: 1000,
    tradeCount: 0,
    winRate: null,
    openPnlPct,
    confidence: setup.confidence,
  };
}

export async function scanSymbols(
  symbols: string[],
  params: BookParams,
): Promise<Leaderboard> {
  const wanted = new Set(symbols.map((s) => s.toUpperCase()));
  const universe = loadSp500().filter((c) => wanted.has(c.symbol.toUpperCase()));
  const loaded = await mapPool(universe, 8, async (company) => ({
    company,
    snap: await loadMarket(company),
  }));
  const rows: LeaderRow[] = [];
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
    rows.push(await toRow(item.company, item.snap, params));
  }
  rows.sort((a, b) => b.confidence - a.confidence || a.symbol.localeCompare(b.symbol));
  return {
    rows,
    scannedAt: Date.now(),
    failed,
    universe: universe.length,
    profitPct: params.profitPct,
    stopPct: params.stopPct,
  };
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
