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

## Ten-year study

The study prices SPY and 24 large stocks over ten years of daily history. The first 36 months only warm up the indicators. It then runs four entry rules on one shared book ($10,000, at most 10 positions, sell at +5%):

- TRIAD, the live rule
- TRIAD only when the monthly close is above its 10-month average
- TRIAD only when the monthly close is at or below the lower Bollinger band (20-month average minus two standard deviations)
- Monthly RSI at or below 30, with a flat 12% stake

It reports compound growth, the Sharpe ratio of monthly equity returns with a cash rate of zero, maximum drawdown, and the share of entries that reached the +5% sale. Buy-and-hold SPY is the benchmark on the same dates. The page states which rule had the highest Sharpe and why the filter helped or did not. Those settings were chosen before the run. The result describes that window only.

Educational simulation only. Not financial advice.
