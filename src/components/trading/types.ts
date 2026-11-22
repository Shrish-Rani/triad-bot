import type {
  BacktestResult,
  Candle,
  IndicatorPoint,
  MarketSymbol,
  StrategyParams,
  TradeSignal,
} from "@/lib/types";

export type AnalyzeResponse = {
  symbol: MarketSymbol;
  interval: string;
  source: "live" | "demo";
  params: StrategyParams;
  candles: Candle[];
  series: IndicatorPoint[];
  signals: TradeSignal[];
  latest: TradeSignal;
  backtest: Omit<BacktestResult, "profitFactor"> & {
    profitFactor: number | null;
  };
};
