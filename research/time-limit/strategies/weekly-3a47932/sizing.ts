export const MIN_CONFIDENCE = 78;

/** Share of current equity to deploy. 12% at 78 confidence, 62% at 100. */
export function allocationFraction(confidence: number): number {
  if (confidence < MIN_CONFIDENCE) return 0;
  const span = (Math.min(100, confidence) - MIN_CONFIDENCE) / (100 - MIN_CONFIDENCE);
  return 0.12 + span * 0.5;
}

export function dollarsForConfidence(
  confidence: number,
  equity: number,
  cash: number,
): number {
  const desired = Math.max(0, equity) * allocationFraction(confidence);
  const spend = Math.min(Math.max(0, cash), desired);
  if (spend < 50) return 0;
  return Math.round(spend * 100) / 100;
}
