# Strategy upgrade: pre-registered scorecard and candidate rules

Written and committed before any new candidate was scored. The only results known at this
point are the baselines from `research/time-limit` (weekly, monthly, matched monthly, and weekly
with 2/4/8-week limits, same-close and next-open). Those two windows (full 2019-11-29 → 2026-12-11
and fresh start 2024-12-11 → 2026-12-11) have been looked at and are **exploratory**, not holdouts.

## Execution assumptions (identical for every candidate)

- Signals come from completed weekly or monthly bars only (a bar is complete after the last
  session of its week or month; the latest bar of each symbol is dropped).
- **Primary:** fill at the symbol's next session open plus 5 bp slippage.
- The +5% target is a resting limit at fill × 1.05. It fills at the session open when the open
  gaps through it, otherwise at the target when the high reaches it. The entry session counts
  because the open is that session's first print.
- Time exits fill at the deadline session's close minus the same slippage. The deadline is the
  first session on or after entry date + N calendar days. The target wins when both apply.
- Sensitivities: next open with 0 bp and 25 bp; same close (exact-target crediting, which
  reproduces the prior reports).
- $10,000 start, no positions, 10-slot cap, fixed current universe (495 priced names).
- Candidates are ranked by confidence desc, then RSI asc, then symbol, unless the candidate is
  the ML ranker.
- Price-only: no historical headline archive exists. Headline exits are N/A in history and stay
  active live.

## Evaluation books

- Full window and fresh-start window (exploratory).
- **Yearly books:** independent $10,000 books starting at the first session of each calendar
  year 2020 … 2026 (2026 ends 2026-12-11). These are the "forward performance" measure.

## Scorecard (100 points, min–max normalized across the final candidate set)

| Weight | Metric (primary execution unless noted) | Better |
| --- | --- | --- |
| 15 | Median yearly-book return | higher |
| 15 | Worst yearly-book return | higher |
| 20 | Full-window max drawdown (daily mark-to-market) | shallower |
| 15 | Fill robustness: lowest full-window return across same close, next open 0 / 5 / 25 bp | higher |
| 10 | Full-window return | higher |
| 10 | Trade dependence: full-window return after removing the 5 largest winning trades' P&L | higher |
| 5 | Cash-starved days (cash < $50) as % of sessions | lower |
| 5 | Max single-name exposure (% of equity, daily) | lower |
| 5 | Turnover (entries per year) | lower |

Gates: a candidate cannot be chosen if its primary full-window max drawdown is worse than −35%
or its median yearly-book return is ≤ 0. If the top two are within 5 points, choose the one with
fewer rule changes from an original baseline. If no new candidate beats the better original
baseline, keep that baseline.

## Stage decision rules

- **A. Sizing** (bases: monthly, weekly, weekly with 8-week limit; options: confidence sizing as
  deployed, fixed 10%, fixed 20%, confidence sizing capped at 20% per position). Per base, an
  option replaces the deployed sizing only if it beats it on median yearly return **and** max
  drawdown, **and** wins at least 4 of 7 yearly books. Confidence buckets (78–84, 85–91, 92–100)
  are checked for a monotonic rise in the 8-week +5% hit rate; if not monotonic, confidence-scaled
  sizing is treated as unsupported.
- **B. Entry quality** (using each base's stage-A sizing):
  - Original setup.
  - Stoch turn: after a setup bar, enter on the first of the next 3 completed bars whose Stoch RSI
    %K is above the prior bar's; otherwise the setup expires (counted).
  - TSI rising: same, with TSI above the prior bar's TSI (signed values).
  - TSI only / Stoch RSI only: the same near-low tests on one indicator; confidence =
    round(80 × extremity + 12 × long-window pass + 8 × RSI extremity), same 78 gate.
  - Re-entry: one entry per signal episode (prior replay) versus re-entering on any later buy bar
    while not held (the live desk's behaviour). A change is adopted only if it beats the original
    on median yearly return, is not more than 5 points worse on max drawdown, and wins 4 of 7
    yearly books.
- **C. Holding:** no limit and the 8-week limit carried forward; 2 and 4 weeks for context. Same
  adoption rule as B.
- **ML ranker:** L2 logistic regression re-orders otherwise-eligible entries; gates, sizes and
  exits unchanged. Walk-forward yearly folds 2021 … 2026, training only on rows whose 8-week
  label window closed before the fold starts, standardization and the L2 strength (chosen from
  0.01 / 0.1 / 1 by a time-ordered split inside the training rows) fit on training rows only.
  Adopted only if the forward-fold portfolio beats the confidence ranking on median yearly return
  and max drawdown, wins 4 of 6 forward years, and forward AUC ≥ 0.55.
