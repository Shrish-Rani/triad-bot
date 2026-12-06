# TRIAD — S&P 500 weekly book

Paper-trading book for every S&P 500 company, plus Invesco QQQ (QQQ) and the Nasdaq Composite (^IXIC). It buys at the live last trade when monthly **True Strength Index** and **Stoch RSI** are both near that stock's low on the full monthly history and on the last year, and confidence is at least 78. Stake scales with the score: about 12% of the book at 78, up to 62% at 100. At most 10 positions. It sells at about +5% or on a damaging headline from the last 16 hours. Cash, positions, alerts, and the portfolio graph are stored in the app database, so they survive a refresh. Fills use the exchange timestamp and are never dated after the trade.

True Strength Index here is William Blau's double-smoothed momentum (`TSI = 100 × EMA(EMA(momentum)) / EMA(EMA(|momentum|))`), not a trend-strength score.

Prices and last-trade timestamps come from Yahoo Finance. Headlines are company stories from the last 16 hours. The server marks open positions on its own schedule. There is no visitor-controlled stop.

## Run locally

```bash
npm install
npm run dev
```

Open [http://localhost:3847](http://localhost:3847). The first pass reads 10 years of daily prices for all 503 names. Headlines are fetched only for names that actually qualify or are already held. The published app keeps the book in Postgres.

## Rules

- **Buy** when monthly True Strength Index is at or below 0 and Stoch RSI is at or below 25, and both are near their lows on the monthly history and on the last 12 months. Confidence must be at least 78. A 78 deploys about 12% of equity. A 100 deploys 62%, limited by cash on hand. A damaging headline blocks the buy. At most 10 open lots, from a $10,000 starting book.
- **Sell** at the profit target (default 5%) or on a damaging headline from the last 16 hours.
- Alerts record buys, sells, blocked setups, and a full book.

The leaderboard ranks names by the same monthly rule. The live book sizes each fill from confidence.

Educational simulation only. Not financial advice.
