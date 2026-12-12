# Weekly holding-limit study

Offline paper-trading study: does a 2-, 4-, or 8-week holding limit fix the weekly rule's
cash lockup, and how do those versions compare with the previous monthly rule?
Nothing here touches the live runner, the public book, the database, or the deployed strategy.

**Price-only.** Production checks live Google News RSS for the last 16 hours. No authentic
historical headline archive exists, so headline exits are reported as N/A and nothing is substituted.

## Run

```bash
npx tsx research/time-limit/checks.ts   # engine checks on synthetic candles
npx tsx research/time-limit/run.ts      # replication + 5 variants x 2 windows x 2 fills
npx tsx research/time-limit/audit.ts    # re-derives every exported trade from raw candles
```

The first `run.ts` replays the real `liveSetup` on every completed bar in four processes
(about 4 minutes) and caches the result in `out/signals/`; later runs take about 20 seconds.

Inputs: `data/bars/*.json`, a frozen copy of Yahoo daily candles (10y range) through
2026-12-11. Snapshot hash `593e16fc16da4e0f`. `data/` and `out/` are git-ignored.

## Outputs (`out/`)

| File | Contents |
| --- | --- |
| `report.md` | All tables: replication, one table per window, fill sensitivity, FIS/PYPL, time-out follow-up |
| `summary.json` | Every metric per run, verification results, rankings |
| `trades.csv` | Every trade: run, ticker, signal date, confidence, signed TSI, Stoch RSI, RSI, entry date/price, quantity, cost, allocation %, deadline, exit date/price/reason, P&L, return, calendar days held |
| `daily-equity.csv` | Daily equity, cash, invested value, open count, and value in lots held over 8 weeks, per run |
| `skips.csv` | Every signal skipped for cash or for the 10-slot cap |
| `timeouts-followup.csv` | Each time exit, whether a later high reached its +5% target, and the follow-up available |
| `fis-pypl.json` | FIS and PYPL trades under each variant |

## Rules under test

`strategies/` holds `live-signal.ts`, `indicators.ts`, `sizing.ts`, `time.ts`, and `types.ts`
exported from each commit with `git show`. `run.ts` re-checks them byte-for-byte against git
on every run. Only `live-signal.ts` differs between the commits.

| | Weekly, 3a47932 (deployed) | Monthly, e1d3863 (previous) |
| --- | --- | --- |
| Bars | Monday-start New York weeks | New York calendar months |
| Minimum history | 90 weekly bars | 36 monthly bars |
| Indicators | RSI 14, TSI 25/13 (signal 7), Stoch RSI 14/14/3/3 | same |
| Washed out | TSI ≤ 0 and Stoch RSI ≤ 25 | same |
| Long window | last 52 weeks, within 15% of range of the low | full history, within 20% |
| Short window | last 12 weeks, within 20% | last 12 months, within 15% |
| Confidence | 40·TSI + 40·Stoch extremity on 52 weeks, + 12 when both 52-week checks pass, + 8·RSI extremity on 52 weeks | same weights, extremity on full history, + 12 when both 12-month checks pass (always 12 on a buy) |
| Buy | all checks pass and confidence ≥ 78 | same |
| Sizing | equity × (12% + (confidence − 78)/22 × 50%), capped at cash, skipped under $50 | same |

`liveSetup` returns signed TSI (negative below zero), which is logged unchanged.

## Simulation

- Universe: `data/sp500.csv` (current S&P 500 list) plus QQQ and ^IXIC, the same list the
  scanner reads. It is a fixed current list, not point-in-time membership, so it carries
  survivorship bias. A name needs 90 completed weeks and 36 completed months; 495 of 505 qualify.
- Signals: the commit's own `liveSetup` on the daily history ending at each completed weekly or
  monthly bar. Each symbol's latest bar is dropped as unfinished.
- Same-close fill (main run). Each session:
  1. Mark every symbol at the close.
  2. Exit lots entered before today. The +5% target is credited at the exact target price when
     the high reaches it. Otherwise a lot takes a time exit at the close of the first session on
     or after entry date + 14/28/56 calendar days. Target wins when both apply on the same
     session. Proceeds return to cash before entries.
  3. Enter on bars that completed today. Candidates are ranked by confidence (high first), then
     RSI (low first), then symbol, and sized from remaining cash and equity at today's close.
- Next-open fill (sensitivity): entries fill at the symbol's next session open, ranked and
  sized at that open. A target can fire that same session when the high reaches open × 1.05.
- A symbol is not re-entered after an exit until a non-buy bar re-arms it, as in the prior
  report. It is never held twice.
- Skips are counted two ways: every skipped signal bar, and distinct episodes (runs of
  consecutive buy bars on one symbol).
- Positions still open on the final session are marked to that close.
- The fresh-start window begins 2024-12-11 with $10,000 and no positions. Earlier bars serve
  only as indicator warm-up.

## Known differences from the live desk

The live desk evaluates the in-progress bar every 10 minutes, buys at the live price, has no
re-arm rule, and exits on adverse headlines. This study evaluates completed bars only and
cannot replay headlines.
