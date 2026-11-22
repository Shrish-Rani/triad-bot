import { loadCandles } from "@/lib/market-data";
import { computeIndicators } from "@/lib/indicators";
import { generateSignals, latestSignalSummary } from "@/lib/strategy";
import { runBacktest } from "@/lib/backtest";
import {
  DEFAULT_PARAMS,
  type MarketSymbol,
  type StrategyParams,
} from "@/lib/types";
import type { AnalyzeResponse } from "@/components/trading/types";

export async function analyzeMarket(options?: {
  symbol?: MarketSymbol;
  interval?: "1h" | "4h" | "1d";
  params?: Partial<StrategyParams>;
}): Promise<AnalyzeResponse> {
  const symbol = options?.symbol ?? "BTCUSDT";
  const interval = options?.interval ?? "4h";
  const params: StrategyParams = { ...DEFAULT_PARAMS, ...options?.params };

  const { candles, source } = await loadCandles(symbol, interval, 240);
  const series = computeIndicators(candles, params);
  const signals = generateSignals(series, params);
  const latest = latestSignalSummary(series, params);
  const backtest = runBacktest(candles, params);

  return {
    symbol,
    interval,
    source,
    params,
    candles,
    series,
    signals,
    latest,
    backtest: {
      ...backtest,
      profitFactor:
        backtest.profitFactor === Infinity
          ? null
          : Number(backtest.profitFactor.toFixed(2)),
    },
  };
}
