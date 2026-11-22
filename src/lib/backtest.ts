import type {
  BacktestResult,
  Candle,
  StrategyParams,
  Trade,
  TradeSignal,
} from "./types";
import { computeIndicators } from "./indicators";
import { generateSignals } from "./strategy";

export function runBacktest(
  candles: Candle[],
  params: StrategyParams,
  startingCash = 10_000,
  positionPct = 0.95,
): BacktestResult {
  const series = computeIndicators(candles, params);
  const signals = generateSignals(series, params);

  const signalByTime = new Map<number, TradeSignal>();
  for (const s of signals) signalByTime.set(s.time, s);

  let cash = startingCash;
  let position = 0;
  let entryPrice = 0;
  let entryTime = 0;
  let entryBar = 0;
  const trades: Trade[] = [];
  const equity: number[] = [];
  const equityTimes: number[] = [];

  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    const signal = signalByTime.get(c.time);

    if (signal?.side === "buy" && position === 0 && cash > 0) {
      const spend = cash * positionPct;
      position = spend / c.close;
      cash -= spend;
      entryPrice = c.close;
      entryTime = c.time;
      entryBar = i;
    } else if (signal?.side === "sell" && position > 0) {
      const proceeds = position * c.close;
      const pnl = proceeds - position * entryPrice;
      const pnlPct = ((c.close - entryPrice) / entryPrice) * 100;
      trades.push({
        entryTime,
        exitTime: c.time,
        entryPrice,
        exitPrice: c.close,
        side: "long",
        pnl,
        pnlPct,
        barsHeld: i - entryBar,
      });
      cash += proceeds;
      position = 0;
    }

    equity.push(cash + position * c.close);
    equityTimes.push(c.time);
  }

  if (position > 0) {
    const last = candles[candles.length - 1];
    const proceeds = position * last.close;
    trades.push({
      entryTime,
      exitTime: last.time,
      entryPrice,
      exitPrice: last.close,
      side: "long",
      pnl: proceeds - position * entryPrice,
      pnlPct: ((last.close - entryPrice) / entryPrice) * 100,
      barsHeld: candles.length - 1 - entryBar,
    });
    cash += proceeds;
    position = 0;
  }

  const endingCash = cash;
  const wins = trades.filter((t) => t.pnl > 0);
  const losses = trades.filter((t) => t.pnl <= 0);
  const grossWin = wins.reduce((a, t) => a + t.pnl, 0);
  const grossLoss = Math.abs(losses.reduce((a, t) => a + t.pnl, 0));

  let peak = equity[0] ?? startingCash;
  let maxDd = 0;
  for (const e of equity) {
    if (e > peak) peak = e;
    const dd = peak > 0 ? ((peak - e) / peak) * 100 : 0;
    if (dd > maxDd) maxDd = dd;
  }

  return {
    startingCash,
    endingCash,
    equity,
    equityTimes,
    trades,
    winRate: trades.length ? (wins.length / trades.length) * 100 : 0,
    profitFactor: grossLoss === 0 ? (grossWin > 0 ? Infinity : 0) : grossWin / grossLoss,
    maxDrawdownPct: maxDd,
    totalReturnPct: ((endingCash - startingCash) / startingCash) * 100,
    signals,
  };
}
