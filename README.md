# TRIAD — S&P 500 weekly book

Paper-trading book for every current S&P 500 company. It buys only when the weekly **RSI**, **True Strength Index**, and **Stochastic RSI** are lined up at the historical lows that came before past rallies, and the monthly readings are still depressed. It sells once a position is up about 5% from the entry, or when a fresh damaging headline shows up. It does not wait for the absolute high.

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
