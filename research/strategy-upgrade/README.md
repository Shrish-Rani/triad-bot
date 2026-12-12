# Strategy upgrade study (December 2026)

This study picked TRIAD's new live rule, `monthly-stoch-v2`. Everything runs offline on a frozen snapshot. The data and the live desk use the same rule code (`src/lib/strategy/rules.ts`). The scorecard, gates and candidate definitions were written in [SCORECARD.md](SCORECARD.md) before any candidate was run.

## Run it

```bash
npx tsx research/time-limit/run.ts          # once: freezes daily candles into research/time-limit/data/bars (needs Yahoo)
npx tsx research/strategy-upgrade/repro.ts  # the new engine reproduces all 20 earlier time-limit runs exactly
npx tsx research/strategy-upgrade/run.ts    # whole study, about 2.5 minutes -> out/report.md, summary.json, finalist CSVs
npx tsx research/strategy-upgrade/audit.ts  # re-derives every finalist trade from raw candles
npx tsx research/strategy-upgrade/verify-rules.ts  # shared rules vs the deployed commits' own code, every bar
npm run test:strategy                       # live switch, caching, book safety (in-memory book)
npm run profile:desk                        # request and CPU profile of a desk scan, old vs new
```

`data/SPY.json` is committed as the benchmark. All other candles are read from `research/time-limit/data/bars`, which is gitignored and re-created by the first command. `out/` is regenerated on every run.

## The rules, as audited

All three rules share these indicator definitions (`src/lib/indicators.ts`):

- **EMA:** seeded with the simple average of the first `period` values.
- **RSI 14:** Wilder RSI, seeded with simple averages.
- **True Strength Index (TSI):** 100 · EMA13(EMA25(momentum)) / EMA13(EMA25(|momentum|)). Momentum at index 0 is 0, and nulls in the inner EMA count as 0. It needs about 36 bars of warm-up, and its 7-period signal line needs 42. **TSI is signed and stays signed everywhere, including logs.**
- **Stoch RSI:** a 14-bar stochastic of RSI 14, with %K = SMA 3. It is null until about bar 29.

Common rule mechanics:

- **Bars:** weeks are Monday-start and months are calendar months, both in New York time. A bar's close is its last daily close.
- **Near-low test:** a reading passes if it is at or below `low + max(range × fraction, 0.75)` over a window of at least 8 values.
- **Extremity:** (high − value) / (high − low), clipped to 0–1.
- **Buy:** confidence of at least 78.
- **Sizing:** 12% of equity at 78, rising linearly to 62% at 100. Capped at cash, skipped under $50, rounded to cents.
- **Exits:** sell at +5% from the fill, or on an adverse company headline from the last 16 hours. There is no stop and no time limit.
- **Exit priority on one quote:** stop (unused), then the +5% target, then news. An adverse headline also blocks new buys.
- **Book:** at most 10 open lots and one lot per ticker. The insert is guarded both in SQL and by a unique index.

| | weekly-v1 (3a47932, deployed until this change) | monthly-v1 (e1d3863) | **monthly-stoch-v2 (new default)** |
|---|---|---|---|
| Minimum bars | 90 weeks | 36 months | 36 months |
| Washed-out gate | TSI ≤ 0 and Stoch RSI ≤ 25 | TSI ≤ 0 and Stoch RSI ≤ 25 | Stoch RSI ≤ 25 (TSI computed and logged, not gated) |
| Long near-low test | 52 weeks, 15% | full history, 20% | full history, 20% |
| Short near-low test | 12 weeks, 20% | 12 months, 15% | 12 months, 15% |
| Confidence | 40·TSI ext + 40·Stoch ext + 12·(52-week tests pass) + 8·RSI ext, all on 52 weeks | the same, on the full history, with the bonus from the 12-month tests | 80·Stoch ext + 12·(12-month Stoch test passes) + 8·RSI ext, on the full history |
| Bar used live | the unfinished current week | the unfinished current month | **finished months only** |
| Entry timing | any 10-minute scan | any 10-minute scan | **regular session of the first trading day after the bar closes**, on a quote less than 15 minutes old |
| Re-entry | any time the ticker is flat and still signalling | the same | **once per signal run**: a finished month must stop signalling first |
| Same-day order | alphabetical chunks of 20 | the same | **ranked across the universe:** confidence, then lower RSI, then ticker |

`verify-rules.ts` checks every field of the shared module against the commits' own `liveSetup` on every completed bar. Weekly had 180,715 bars and 9,451 buys with 0 mismatches; monthly had 41,852 bars and 1,506 buys with 0 mismatches.

## What daily candles can and cannot verify

Daily open, high, low and close can prove whether a +5% limit was touched on a day, and whether a session opened through the target (a gap fill at the open). They can also say whether a time exit came first. They cannot order events within a day, so a day that touches both the target and a headline is resolved by the live priority (target first). They also cannot show the intraday last-trade price the live desk fills at. So the primary execution is the next session's open, and the live desk's first-scan quote on that day is an approximation of it. There is no archive of point-in-time headlines, so **every backtest is price-only and headline exits are N/A**. The headline block and exit are verified with fixtures in `scripts/strategy-checks.ts`. Results are split-adjusted, not dividend-adjusted. SPY is shown both ways.

## Universe and survivorship

The universe is the current S&P 500 list in `data/sp500.csv`, plus QQQ and ^IXIC: 505 listed, 495 priced.

- Missing entirely: AES, TECH, FDXF, HONA, Q, VYLR.
- History too short: GEV, RDDT, SNDK, SOLV.
- Former members that were delisted are absent.

A fixed current list favours a buy-the-low rule, because the names that kept falling and left the index are not in it. Every return here is biased upward by that.

## Result

Primary execution is a finished-bar signal filled at the next session's open plus 5 bp. Every book starts with $10,000 and no positions. The full tables are in `out/report.md`.

| Strategy | Full window | Max DD | Fresh start (2024-12-11) | Median year 2020–26 | Worst year | Score |
|---|---|---|---|---|---|---|
| **monthly-stoch-v2** | **+724.8%** | −22.9% | +44.1% | **+25.1%** | **+3.8%** | **95.3** |
| monthly-v1 | +226.8% | −19.8% | +43.5% | +20.2% | +1.8% | 68.1 |
| weekly with 8-week limit | +208.7% | −22.7% | +15.8% | +16.0% | −2.8% | 52.2 |
| matched-lookback monthly control | +32.7% | −25.5% | +35.7% | +10.8% | −4.4% | 44.8 |
| weekly-v1 (deployed) | −26.7% | −68.4% | **+89.8%** | +18.2% | −28.2% | 12.6 (fails the drawdown gate) |
| SPY total return | +148.0% | −33.7% | +18.8% | | | |

What happened by stage:

- **Stage A, sizing:** no option met the adoption rule. Fixed 10% cut drawdown but halved returns. Confidence barely predicts the +5% hit rate: 74–79% across its range, and almost every signal scores 92–100.
- **Stage B, entry quality:** dropping the TSI gate on the monthly rule beat its baseline in all 7 yearly books. That is the only adopted change. Waiting for a Stoch RSI turn-up or a rising TSI cost return. Re-entering inside a signal run did not help.
- **Stage C, holding limits:** a limit hurt the monthly rule. The weekly 8-week limit fixed weekly's drawdown but won only 2 of 7 years. Most timed-out trades reached +5% later.
- **Machine learning:** a walk-forward ridge logistic ranker reached pooled forward AUC 0.56 (monthly) and 0.62 (weekly), but it was badly calibrated and lost to confidence ranking in 4–5 of 6 forward years. It was not adopted, and no artifact is saved.

The ranking held under every execution assumption: next open at 0, 5 or 25 bp, and same-close. Starting the winner on any month of 2020 returned between +420.6% and +733.6%, with a worst drawdown of −22.9%.

## Live versus backtest

- **Entries:** live fills at the first fresh last-trade quote of the entry day, not exactly at the open. If the desk is down that whole session, that month's entries are missed. The backtest never misses.
- **Exits:** live exits come from 15-second quote checks, so a target can fill at a price slightly above +5%. The backtest fills at exactly +5%, or at the open on a gap.
- **Headlines:** live headline blocks and exits exist; the backtest has none.
- **Sizing equity:** live sizes from marked equity at scan time; the backtest uses the entry-day open.
- **Lots opened before this change** keep their stored +5% target and are labelled with the rule that opened them (migration 004 backfills `weekly-v1` or `monthly-v1` from the stored reason). Nothing in the book was reset.

## Rollback

`DEFAULT_STRATEGY_ID` in `src/lib/strategy/active.ts` selects the rule. Setting the environment variable `TRIAD_STRATEGY=weekly-v1` (or `monthly-v1`) overrides it without a code change. Rolling back does not touch existing orders, cash or history. `npm run test:strategy` checks this.
