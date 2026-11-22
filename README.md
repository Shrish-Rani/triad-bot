# TRIAD — RSI · TSI · Stoch RSI Trading Bot

Paper-trading bot that waits for **confluence** across three oscillators:

- **RSI** — oversold / overbought levels
- **TSI** — True Strength Index vs its signal line
- **Stochastic RSI** — K/D extremes

When at least *N* of the three agree (default 2), TRIAD emits a buy or sell signal and simulates long-only paper trades.

## Run locally

```bash
npm install
npm run dev -- -p 3847
```

Open [http://localhost:3847](http://localhost:3847).

## How it works

1. Loads OHLCV from Binance public klines (`BTCUSDT`, `ETHUSDT`, `SOLUSDT`) when reachable, otherwise a deterministic demo series.
2. Computes RSI, TSI (+ signal), and Stochastic RSI.
3. Scores each bar for buy/sell confluence.
4. Backtests a simple long strategy: enter on buy confluence, exit on sell confluence (95% of cash per entry).

Tune thresholds and minimum confluence in the Strategy controls panel.

## API

`GET /api/analyze?symbol=BTCUSDT&interval=4h&minConfluence=2`

Returns candles, indicator series, signals, and backtest stats.

## Notes

Educational / simulation only — not financial advice. No live order execution or exchange keys required.
