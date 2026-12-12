import { MONTHLY_RULE, WEEKLY_RULE, type RuleParams } from "./rules";
import { describeSizing, type SizingSpec } from "./sizing";

export const STRATEGY_IDS = ["monthly-stoch-v2", "weekly-v1", "monthly-v1"] as const;
export type StrategyId = (typeof STRATEGY_IDS)[number];

export type StrategyDef = {
  id: StrategyId;
  /** Where the rule came from. */
  source: string;
  label: string;
  /** One sentence for the dashboard header and page description. */
  summary: string;
  /** Full rule text for the dashboard's "how it works" copy. */
  rules: string;
  rule: RuleParams;
  /** "completed": signals only from finished bars, entered during the next regular session. */
  signalBar: "in-progress" | "completed";
  /** "episode": no new entry in a ticker until a finished bar stops signalling after the last buy. */
  reentry: "every" | "episode";
  sizing: SizingSpec;
  targetPct: number;
  sizingText: string;
};

const CONFIDENCE: SizingSpec = { kind: "confidence" };

export const STRATEGIES: Record<StrategyId, StrategyDef> = {
  "monthly-stoch-v2": {
    id: "monthly-stoch-v2",
    source: "research/strategy-upgrade (Dec 2026), monthly rule from e1d3863 without the TSI gate",
    label: "Monthly Stoch RSI v2",
    summary:
      "Buys when a finished monthly bar puts Stoch RSI at 25 or lower, near its lowest level in the stock's history and in the last 12 months, with confidence of at least 78.",
    rules:
      "Signals come only from finished monthly bars and fill during the next regular session. Monthly Stoch RSI must be at or under 25, within 20% of its full-history range above the low, and within 15% of its 12-month range above the low. Confidence is 80 × how close Stoch RSI is to its history low, plus 12 when the 12-month test passes, plus 8 × how close RSI is to its history low. True Strength Index is still computed and logged with its sign, but it no longer gates the buy. A ticker is not bought again until a finished month stops signalling. Each position sells at +5% or on an adverse company headline from the last 16 hours.",
    rule: { ...MONTHLY_RULE, indicators: "stoch" },
    signalBar: "completed",
    reentry: "episode",
    sizing: CONFIDENCE,
    targetPct: 5,
    sizingText: `Position size: ${describeSizing(CONFIDENCE)}.`,
  },
  "weekly-v1": {
    id: "weekly-v1",
    source: "commit 3a47932",
    label: "Weekly v1",
    summary:
      "Buys when weekly True Strength Index and Stoch RSI are both near their lows of the last year, with confidence of at least 78.",
    rules:
      "Evaluated on the current, unfinished weekly bar every scan. Weekly True Strength Index must be at or below 0 and Stoch RSI at or under 25, both within 15% of their 52-week range above the low and within 20% of their 12-week range. Confidence is 40 × True Strength Index extremity + 40 × Stoch RSI extremity on 52 weeks, plus 12 when both 52-week tests pass, plus 8 × RSI extremity. A ticker can be bought again whenever it is flat and still signalling. Each position sells at +5% or on an adverse company headline from the last 16 hours.",
    rule: WEEKLY_RULE,
    signalBar: "in-progress",
    reentry: "every",
    sizing: CONFIDENCE,
    targetPct: 5,
    sizingText: `Position size: ${describeSizing(CONFIDENCE)}.`,
  },
  "monthly-v1": {
    id: "monthly-v1",
    source: "commit e1d3863",
    label: "Monthly v1",
    summary:
      "Buys when monthly True Strength Index and Stoch RSI are both at their absolute lows on the month and the year, with confidence of at least 78.",
    rules:
      "Evaluated on the current, unfinished monthly bar every scan. Monthly True Strength Index must be at or below 0 and Stoch RSI at or under 25, both within 20% of their full-history range above the low and within 15% of their 12-month range. Confidence is 40 × True Strength Index extremity + 40 × Stoch RSI extremity on the full history, plus 12 when both 12-month tests pass, plus 8 × RSI extremity. A ticker can be bought again whenever it is flat and still signalling. Each position sells at +5% or on an adverse company headline from the last 16 hours.",
    rule: MONTHLY_RULE,
    signalBar: "in-progress",
    reentry: "every",
    sizing: CONFIDENCE,
    targetPct: 5,
    sizingText: `Position size: ${describeSizing(CONFIDENCE)}.`,
  },
};

export function isStrategyId(value: unknown): value is StrategyId {
  return typeof value === "string" && (STRATEGY_IDS as readonly string[]).includes(value);
}

export function strategyLabel(id: string | null | undefined): string {
  return isStrategyId(id) ? STRATEGIES[id].label : "Earlier rule";
}
