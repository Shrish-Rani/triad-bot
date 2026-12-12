import { isStrategyId, STRATEGIES, type StrategyDef, type StrategyId } from "./registry";

/**
 * The one switch for the paper desk. TRIAD_STRATEGY overrides it at runtime; rolling back means
 * setting TRIAD_STRATEGY (or this constant) to another registered id. Existing lots keep the
 * strategy id and target they were opened with.
 */
export const DEFAULT_STRATEGY_ID: StrategyId = "monthly-stoch-v2";

let override: StrategyId | null = null;

export function activeStrategyId(): StrategyId {
  if (override) return override;
  const env = process.env.TRIAD_STRATEGY?.trim();
  return isStrategyId(env) ? env : DEFAULT_STRATEGY_ID;
}

export function activeStrategy(): StrategyDef {
  return STRATEGIES[activeStrategyId()];
}

/** Test hook: pins the active strategy for the current process. */
export function setActiveStrategyForTests(id: StrategyId | null) {
  override = id;
}

export type PublicStrategy = Pick<StrategyDef, "id" | "label" | "summary" | "rules" | "signalBar" | "targetPct" | "sizingText" | "source">;

export function publicStrategy(def: StrategyDef = activeStrategy()): PublicStrategy {
  const { id, label, summary, rules, signalBar, targetPct, sizingText, source } = def;
  return { id, label, summary, rules, signalBar, targetPct, sizingText, source };
}
