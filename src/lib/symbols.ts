import type { MarketSymbol } from "./types";

export const SYMBOL_OPTIONS: { value: MarketSymbol; label: string }[] = [
  { value: "BTCUSDT", label: "BTC / USDT" },
  { value: "ETHUSDT", label: "ETH / USDT" },
  { value: "SOLUSDT", label: "SOL / USDT" },
  { value: "DEMO", label: "Demo series" },
];
