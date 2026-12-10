# TRIAD

Paper-trading desk for the S&P 500, Invesco QQQ, and the Nasdaq Composite. It buys with virtual cash when weekly True Strength Index and Stoch RSI are both near a one-year low, sizes the stake from a confidence score, and sells at a 5% gain or on a damaging headline.

The live app is [triad-bot.apps.grok.bot](https://triad-bot.apps.grok.bot). Prices are real. Orders are not.

## The book

- Universe: every S&P 500 constituent, plus QQQ and the Nasdaq Composite (`^IXIC`).
- Starting cash is $10,000. At most 10 positions stay open.
- A buy requires weekly True Strength Index at or below 0 and Stoch RSI at or below 25, with both near their lows on the last 52 weeks and on the last 12 weeks. Confidence must be at least 78. The one-year window is the live rule. A low against the full history is a slower cycle and is not required.
- The stake is about 12% of equity at a score of 78 and rises linearly to 62% at 100, limited by the cash on hand.
- A position is sold at +5% from the fill, or immediately on a damaging headline from the last 16 hours. There is no stop.
- Fill times are the exchange timestamp of the quote.
- Turn on **Notify me when TRIAD trades** in the browser you want pinged. A buy or sell shows the symbol, share count, and price so you can place that order yourself. Leave the page open. Buys are found on the 10-minute check. Sales of open positions are checked about every 15 seconds.
- Each new fill is also saved as an order ticket. `GET /api/execution` returns that ticket. A buy is a day limit at the paper fill. The matching sell is a good-til-canceled limit at 5% above that fill, and it is meant to be sent only after the buy fills. A headline exit cancels that resting sell and sells at the market. The ticket id is the broker `ref_id`, so sending it again does not create a second order. The share count is the paper book's. Fund a Robinhood MCP account with the same capital if those shares should match. This app does not send the ticket.

Confidence is

`round(40 × TSI extremity + 40 × Stoch extremity + 12 × year score + 8 × RSI extremity)`

Extremity is how close the latest reading sits to the low of that window, from 0 at the high to 1 at the low.

True Strength Index is William Blau's double-smoothed momentum, not a trend-strength score:

`TSI = 100 × EMA(EMA(momentum, 25), 13) / EMA(EMA(|momentum|, 25), 13)`

## Ten-year study

The study prices SPY and 24 large stocks on ten years of daily history. The first 36 months only warm up the indicators. Four entry rules then share one book, with the same $10,000, the same 10-position cap, and the same +5% sale:

| Rule | What must be true |
| --- | --- |
| TRIAD | The older monthly rule: True Strength Index and Stoch RSI near their full-history and 12-month lows |
| TRIAD + trend | The live rule, and the monthly close is above its 10-month average |
| TRIAD + band | The live rule, and the monthly close is at or below the lower Bollinger band |
| RSI ≤ 30 | Monthly RSI is at or below 30. Every buy uses the 12% stake |

The lower band is the 20-month average minus two standard deviations. The page reports compound growth, the Sharpe ratio of monthly equity returns with a cash rate of zero, maximum drawdown, and the share of entries that reached +5%. Buy-and-hold SPY is marked on the same dates.

The 10-month average, the two-standard-deviation band, and RSI 30 were chosen before the run. The written result describes that one window. On the window through early December 2026, owning SPY had the highest Sharpe. TRIAD gave up return because it holds cash until both oscillators are near a low, and it lost less from its peak for the same reason. The Bollinger filter was the strongest of the rules that can sit in cash. The app recomputes these figures from exchange history.

## Run locally

```bash
npm install
npm run dev
```

Open [http://localhost:3847](http://localhost:3847). The first pass reads ten years of daily prices. Headlines are fetched only for names that qualify or are already held. Without `DATABASE_URL`, the book is kept in memory and resets when the process stops. The published app stores it in Postgres.

## Stack

Next.js, TypeScript, and Tailwind. Indicators, sizing, and the study are computed in this repository. Quotes and daily history come from Yahoo Finance. Headlines are company stories from the last 16 hours.

This is an educational simulation. It is not financial advice. The order ticket is a record of the paper fill. It is not a brokerage order.
