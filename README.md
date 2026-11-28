# TRIAD — S&P 500 weekly book

Paper-trading book for every S&P 500 company, plus Invesco QQQ (QQQ) and the Nasdaq Composite (^IXIC). It buys $1,000 at the live last trade only when monthly **True Strength Index** and **Stoch RSI** are both at that stock's absolute low on the full monthly history and on the last year, with confidence of at least 85. At most 10 positions. It sells at about +5% or on a damaging headline from the last 16 hours. Cash, positions, alerts, and the portfolio graph are stored in the app database, so they survive a refresh. Fills use the exchange timestamp and are never dated after the trade.

True Strength Index here is William Blau's double-smoothed momentum (`TSI = 100 × EMA(EMA(momentum)) / EMA(EMA(|momentum|))`), not a trend-strength score.

Prices and last-trade timestamps come from Yahoo Finance. Headlines are company stories from the last 16 hours. Open positions are marked again about every 45 seconds. A stop-loss is available and off unless you turn it on.

## Run locally

```bash
npm install
npm run dev
```

Open [http://localhost:3847](http://localhost:3847). The first pass reads 10 years of daily prices for all 503 names. Headlines are fetched only for names that actually qualify or are already held. The published app keeps the book in Postgres.

## Rules

- **Buy** when monthly True Strength Index is at or below 0 and Stoch RSI is at or below 8, and both are at their absolute lows on the monthly history and on the last 12 months. Confidence must be at least 85. A damaging headline blocks the buy. At most 10 open lots, $1,000 each, from a $10,000 cash book.
- **Sell** at the profit target (default 5%) or on a damaging headline from the last 16 hours.
- Alerts record buys, sells, blocked setups, and a full book.

The leaderboard ranks the $1,000 paper book by strategy return.

Educational simulation only. Not financial advice.
