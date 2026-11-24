import type { Candle } from "./types";

const UA = "Mozilla/5.0 (compatible; TriadBot/1.0; +https://triad-bot.apps.grok.bot)";

export type LiveQuote = {
  price: number;
  time: number;
  changePct: number | null;
  currency: string;
};

export type Headline = {
  title: string;
  publisher: string;
  time: number;
  link: string;
};

type ChartResult = {
  meta?: {
    regularMarketPrice?: number;
    regularMarketTime?: number;
    regularMarketChangePercent?: number;
    currency?: string;
  };
  timestamp?: number[];
  indicators?: {
    quote?: Array<{
      open?: Array<number | null>;
      high?: Array<number | null>;
      low?: Array<number | null>;
      close?: Array<number | null>;
      volume?: Array<number | null>;
    }>;
  };
};

async function yahooJson(url: string): Promise<unknown | null> {
  try {
    const res = await fetch(url, {
      headers: { "user-agent": UA, accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(12_000),
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

function toCandles(result: ChartResult | undefined): Candle[] {
  const ts = result?.timestamp ?? [];
  const q = result?.indicators?.quote?.[0];
  if (!q) return [];
  const candles: Candle[] = [];
  for (let i = 0; i < ts.length; i++) {
    const close = q.close?.[i];
    const open = q.open?.[i];
    const high = q.high?.[i];
    const low = q.low?.[i];
    if (
      close == null ||
      open == null ||
      high == null ||
      low == null ||
      !Number.isFinite(close)
    ) {
      continue;
    }
    candles.push({
      time: ts[i] * 1000,
      open,
      high,
      low,
      close,
      volume: q.volume?.[i] ?? 0,
    });
  }
  return candles;
}

export async function fetchChart(
  yahooSymbol: string,
  interval: "1d" | "60m",
  range: string,
): Promise<{ candles: Candle[]; quote: LiveQuote | null } | null> {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(yahooSymbol)}?interval=${interval}&range=${range}&includePrePost=false`;
  const json = (await yahooJson(url)) as {
    chart?: { result?: ChartResult[] };
  } | null;
  const result = json?.chart?.result?.[0];
  if (!result) return null;
  const candles = toCandles(result);
  const price = result.meta?.regularMarketPrice;
  const time = result.meta?.regularMarketTime;
  const quote =
    price != null && time != null
      ? {
          price,
          time: time * 1000,
          changePct: result.meta?.regularMarketChangePercent ?? null,
          currency: result.meta?.currency ?? "USD",
        }
      : null;
  return { candles, quote };
}

export async function fetchHeadlines(
  yahooSymbol: string,
): Promise<Headline[]> {
  const url = `https://query1.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(yahooSymbol)}&newsCount=8&quotesCount=0`;
  const json = (await yahooJson(url)) as {
    news?: Array<{
      title?: string;
      publisher?: string;
      providerPublishTime?: number;
      link?: string;
      relatedTickers?: string[];
    }>;
  } | null;
  const news = json?.news ?? [];
  return news
    .filter(
      (n) =>
        n.title &&
        n.providerPublishTime &&
        (n.relatedTickers ?? []).includes(yahooSymbol),
    )
    .map((n) => ({
      title: n.title!,
      publisher: n.publisher ?? "Yahoo Finance",
      time: n.providerPublishTime! * 1000,
      link: n.link ?? "",
    }));
}
