export type Candle = {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
};

export type IndicatorPoint = {
  time: number;
  close: number;
  rsi: number | null;
  tsi: number | null;
  tsiSignal: number | null;
  stochK: number | null;
  stochD: number | null;
};

export type SignalSide = "buy" | "sell" | "hold";

export type TradeSignal = {
  time: number;
  price: number;
  side: SignalSide;
  score: number;
  reasons: string[];
  rsi: number | null;
  tsi: number | null;
  tsiSignal: number | null;
  stochK: number | null;
  stochD: number | null;
};

export type StrategyParams = {
  rsiPeriod: number;
  rsiOversold: number;
  rsiOverbought: number;
  tsiLong: number;
  tsiShort: number;
  tsiSignalPeriod: number;
  stochRsiPeriod: number;
  stochKPeriod: number;
  stochDPeriod: number;
  stochOversold: number;
  stochOverbought: number;
  minConfluence: number;
};

export type Trade = {
  entryTime: number;
  exitTime: number;
  entryPrice: number;
  exitPrice: number;
  side: "long" | "short";
  pnl: number;
  pnlPct: number;
  barsHeld: number;
};

export type BacktestResult = {
  startingCash: number;
  endingCash: number;
  equity: number[];
  equityTimes: number[];
  trades: Trade[];
  winRate: number;
  profitFactor: number;
  maxDrawdownPct: number;
  totalReturnPct: number;
  signals: TradeSignal[];
};

export type MarketSymbol = "BTCUSDT" | "ETHUSDT" | "SOLUSDT" | "DEMO";

export const DEFAULT_PARAMS: StrategyParams = {
  rsiPeriod: 14,
  rsiOversold: 30,
  rsiOverbought: 70,
  tsiLong: 25,
  tsiShort: 13,
  tsiSignalPeriod: 7,
  stochRsiPeriod: 14,
  stochKPeriod: 3,
  stochDPeriod: 3,
  stochOversold: 20,
  stochOverbought: 80,
  minConfluence: 2,
};
