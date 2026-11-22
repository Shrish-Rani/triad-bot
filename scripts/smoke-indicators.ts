import { generateDemoCandles } from "../src/lib/market-data";
import { computeIndicators } from "../src/lib/indicators";
import { generateSignals } from "../src/lib/strategy";
import { runBacktest } from "../src/lib/backtest";
import { DEFAULT_PARAMS } from "../src/lib/types";

const candles = generateDemoCandles(200, "4h", 7);
const series = computeIndicators(candles, DEFAULT_PARAMS);
const signals = generateSignals(series, DEFAULT_PARAMS);
const bt = runBacktest(candles, DEFAULT_PARAMS);

const last = series[series.length - 1];
console.log(
  JSON.stringify(
    {
      bars: candles.length,
      lastRsi: last.rsi,
      lastTsi: last.tsi,
      lastStochK: last.stochK,
      signalCount: signals.length,
      trades: bt.trades.length,
      returnPct: Number(bt.totalReturnPct.toFixed(2)),
    },
    null,
    2,
  ),
);

if (last.rsi == null || last.tsi == null || last.stochK == null) {
  throw new Error("Indicators failed to produce terminal values");
}
