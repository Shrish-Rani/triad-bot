# TRIAD — S&P 500 weekly book

Paper-trading book for every current S&P 500 company. Each live buy is $1,000 at Yahoo Finance's last trade, and only when at least two of **RSI**, **True Strength Index**, and **Stochastic RSI** are at a relative low on a 2-week, 1-month, or 1-year window. It sells that lot at about +5%, or sooner if a headline from the last 16 hours is damaging. Positions and completed orders are the live paper book. They are not a historical backtest, and a fill is never dated after the trade.

True Strength Index here is William Blau's double-smoothed momentum (`TSI = 100 × EMA(EMA(momentum)) / EMA(EMA(|momentum|))`), not a trend-strength score.

Prices, session timestamps, and headlines come from Yahoo Finance. Live quotes use the exchange last-trade time. Profit-taking fills inside the last two years use the hourly bar that first traded through the target. Older fills are marked at that session's 4:00 PM ET close. A stop-loss is available and off unless you turn it on.

## Run locally

```bash
npm install
npm run dev
```

Open [http://localhost:3847](http://localhost:3847). The first load requests a daily history and recent headlines for all 503 names, so it takes a bit. After that, quotes are reused for about 45 seconds.

## Rules

- **Buy** when weekly RSI, TSI, and Stoch RSI cluster at pre-surge lows (capped at RSI 35, TSI ≤ 0, Stoch RSI 20), the monthly set is in its lower half, and at least one weekly oscillator has turned up. Adverse headlines block the buy.
- **Sell** at the profit target (default 5% on a $1,000 book) or on a damaging company headline.
- One position at a time. Weekly RSI must recover through 50 before the next buy.

The leaderboard ranks the $1,000 paper book by strategy return.

Educational simulation only. Not financial advice.
