import type { Candle, MarketSymbol } from "./types";

const INTERVAL_MS: Record<string, number> = {
  "1h": 60 * 60 * 1000,
  "4h": 4 * 60 * 60 * 1000,
  "1d": 24 * 60 * 60 * 1000,
};

function seededRandom(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0xffffffff;
  };
}

/** Deterministic synthetic OHLCV for offline demos */
export function generateDemoCandles(
  count = 240,
  interval: keyof typeof INTERVAL_MS = "4h",
  seed = 42,
): Candle[] {
  const rand = seededRandom(seed);
  const step = INTERVAL_MS[interval];
  const now = Date.now();
  const start = now - count * step;

  let price = 42000 + rand() * 8000;
  const candles: Candle[] = [];

  for (let i = 0; i < count; i++) {
    const drift = Math.sin(i / 18) * 0.004 + Math.cos(i / 41) * 0.002;
    const shock = (rand() - 0.5) * 0.028;
    const open = price;
    const close = Math.max(100, open * (1 + drift + shock));
    const high = Math.max(open, close) * (1 + rand() * 0.008);
    const low = Math.min(open, close) * (1 - rand() * 0.008);
    const volume = 80 + rand() * 420;
    candles.push({
      time: start + i * step,
      open,
      high,
      low,
      close,
      volume,
    });
    price = close;
  }

  return candles;
}

type BinanceKline = [
  number,
  string,
  string,
  string,
  string,
  string,
  ...unknown[],
];

async function fetchBinanceCandles(
  symbol: string,
  interval: string,
  limit = 240,
): Promise<Candle[] | null> {
  try {
    const url = new URL("https://api.binance.com/api/v3/klines");
    url.searchParams.set("symbol", symbol);
    url.searchParams.set("interval", interval);
    url.searchParams.set("limit", String(limit));

    const res = await fetch(url.toString(), {
      next: { revalidate: 60 },
    });
    if (!res.ok) return null;

    const raw = (await res.json()) as BinanceKline[];
    return raw.map((k) => ({
      time: k[0],
      open: Number(k[1]),
      high: Number(k[2]),
      low: Number(k[3]),
      close: Number(k[4]),
      volume: Number(k[5]),
    }));
  } catch {
    return null;
  }
}

export async function loadCandles(
  symbol: MarketSymbol,
  interval: "1h" | "4h" | "1d" = "4h",
  limit = 240,
): Promise<{ candles: Candle[]; source: "live" | "demo" }> {
  if (symbol === "DEMO") {
    return {
      candles: generateDemoCandles(limit, interval),
      source: "demo",
    };
  }

  const live = await fetchBinanceCandles(symbol, interval, limit);
  if (live && live.length > 50) {
    return { candles: live, source: "live" };
  }

  const seed =
    symbol === "ETHUSDT" ? 91 : symbol === "SOLUSDT" ? 17 : 42;
  return {
    candles: generateDemoCandles(limit, interval, seed),
    source: "demo",
  };
}

export const SYMBOL_OPTIONS: { value: MarketSymbol; label: string }[] = [
  { value: "BTCUSDT", label: "BTC / USDT" },
  { value: "ETHUSDT", label: "ETH / USDT" },
  { value: "SOLUSDT", label: "SOL / USDT" },
  { value: "DEMO", label: "Demo series" },
];
