import { allocationFraction, dollarsForConfidence } from "../sizing";

export type SizingSpec =
  | { kind: "confidence" }
  | { kind: "fixed"; fraction: number }
  | { kind: "confidence-capped"; cap: number };

const MIN_TICKET = 50;

function cents(spend: number): number {
  return spend < MIN_TICKET ? 0 : Math.round(spend * 100) / 100;
}

/** Dollars for a new position, never more than cash; 0 when the ticket would be under $50. */
export function positionDollars(spec: SizingSpec, confidence: number, equity: number, cash: number): number {
  if (spec.kind === "confidence") return dollarsForConfidence(confidence, equity, cash);
  const free = Math.max(0, cash);
  const base = Math.max(0, equity);
  if (spec.kind === "fixed") return cents(Math.min(free, base * spec.fraction));
  return cents(Math.min(free, base * Math.min(spec.cap, allocationFraction(confidence))));
}

export function describeSizing(spec: SizingSpec): string {
  if (spec.kind === "confidence") return "12% of equity at confidence 78, rising to 62% at 100";
  if (spec.kind === "fixed") return `${Math.round(spec.fraction * 100)}% of equity per position`;
  return `12% at confidence 78 rising toward 62%, capped at ${Math.round(spec.cap * 100)}% per position`;
}
