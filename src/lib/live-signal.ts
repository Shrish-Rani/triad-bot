import { calcRsi, calcStochRsi, calcTsi } from "./indicators";
import type { Candle } from "./types";

export type OscillatorHit = {
  name: string;
  window: "2-week" | "1-month" | "1-year";
  value: number;
  low: number;
};

export type LiveSetup = {
  buy: boolean;
  hits: OscillatorHit[];
  rsi: number | null;
  tsi: number | null;
  stoch: number | null;
  reason: string;
};

const WINDOWS: { id: OscillatorHit["window"]; bars: number }[] = [
  { id: "2-week", bars: 10 },
  { id: "1-month", bars: 21 },
  { id: "1-year", bars: 252 },
];

function relativeLow(
  values: (number | null)[],
  bars: number,
  absoluteCeiling: number,
): { ok: boolean; current: number; low: number } | null {
  if (values.length < 8) return null;
  const current = values[values.length - 1];
  if (current == null || !Number.isFinite(current)) return null;
  const window = values.slice(-bars);
  const nums = window.filter((v): v is number => v != null && Number.isFinite(v));
  if (nums.length < Math.min(8, bars)) return null;
  const low = Math.min(...nums);
  const high = Math.max(...nums);
  const tol = Math.max(0.4, (high - low) * 0.08);
  const ok = current <= low + tol && current <= absoluteCeiling;
  return { ok, current, low };
}

export function liveSetup(daily: Candle[]): LiveSetup {
  const now = Date.now() + 60_000;
  const closes = daily.filter((c) => c.time <= now).map((c) => c.close);
  const rsi = calcRsi(closes, 14);
  const { tsi } = calcTsi(closes, 25, 13, 7);
  const { k } = calcStochRsi(closes, 14, 14, 3, 3);
  const last = closes.length - 1;
  const oscillators: { name: OscillatorHit["name"]; values: (number | null)[]; ceiling: number }[] = [
    { name: "RSI", values: rsi, ceiling: 40 },
    { name: "True Strength Index", values: tsi, ceiling: 0 },
    { name: "Stoch RSI", values: k, ceiling: 25 },
  ];

  const hits: OscillatorHit[] = [];
  for (const osc of oscillators) {
    for (const window of WINDOWS) {
      const stat = relativeLow(osc.values, window.bars, osc.ceiling);
      if (!stat?.ok) continue;
      hits.push({
        name: osc.name,
        window: window.id,
        value: stat.current,
        low: stat.low,
      });
      break;
    }
  }

  const buy = hits.length >= 2;
  const reason = buy
    ? `${hits
        .map(
          (hit) =>
            `${hit.name} is at its ${hit.window} low (${hit.value.toFixed(1)}, window low ${hit.low.toFixed(1)})`,
        )
        .join(". ")}.`
    : hits.length === 1
      ? `Only ${hits[0].name} is at a relative low (${hits[0].window}). A buy needs two.`
      : "Fewer than two of RSI, True Strength Index, and Stoch RSI are at a 2-week, 1-month, or 1-year low.";

  return {
    buy,
    hits,
    rsi: last >= 0 ? rsi[last] : null,
    tsi: last >= 0 ? tsi[last] : null,
    stoch: last >= 0 ? k[last] : null,
    reason,
  };
}
