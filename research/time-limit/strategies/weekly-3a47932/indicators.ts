import type { Candle, IndicatorPoint, StrategyParams } from "./types";

function ema(values: number[], period: number): (number | null)[] {
  const out: (number | null)[] = Array(values.length).fill(null);
  if (values.length < period) return out;

  const k = 2 / (period + 1);
  let prev = 0;
  for (let i = 0; i < period; i++) prev += values[i];
  prev /= period;
  out[period - 1] = prev;

  for (let i = period; i < values.length; i++) {
    prev = values[i] * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

function sma(values: (number | null)[], period: number): (number | null)[] {
  const out: (number | null)[] = Array(values.length).fill(null);
  for (let i = 0; i < values.length; i++) {
    if (i + 1 < period) continue;
    let sum = 0;
    let ok = true;
    for (let j = i - period + 1; j <= i; j++) {
      const v = values[j];
      if (v == null) {
        ok = false;
        break;
      }
      sum += v;
    }
    if (ok) out[i] = sum / period;
  }
  return out;
}

/** Wilder RSI */
export function calcRsi(closes: number[], period: number): (number | null)[] {
  const out: (number | null)[] = Array(closes.length).fill(null);
  if (closes.length <= period) return out;

  let avgGain = 0;
  let avgLoss = 0;
  for (let i = 1; i <= period; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff >= 0) avgGain += diff;
    else avgLoss -= diff;
  }
  avgGain /= period;
  avgLoss /= period;
  out[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);

  for (let i = period + 1; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
    out[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return out;
}

/**
 * True Strength Index
 * TSI = 100 * EMA(EMA(momentum), short) / EMA(EMA(|momentum|), short)
 * Signal = EMA(TSI, signalPeriod)
 */
export function calcTsi(
  closes: number[],
  longPeriod: number,
  shortPeriod: number,
  signalPeriod: number,
): { tsi: (number | null)[]; signal: (number | null)[] } {
  const momentum: number[] = [0];
  for (let i = 1; i < closes.length; i++) {
    momentum.push(closes[i] - closes[i - 1]);
  }
  const absMomentum = momentum.map(Math.abs);

  const smoothMom = ema(
    ema(momentum, longPeriod).map((v) => v ?? 0),
    shortPeriod,
  );
  const smoothAbs = ema(
    ema(absMomentum, longPeriod).map((v) => v ?? 0),
    shortPeriod,
  );

  const tsi: (number | null)[] = Array(closes.length).fill(null);
  const warmup = longPeriod + shortPeriod - 2;
  for (let i = warmup; i < closes.length; i++) {
    const den = smoothAbs[i];
    const num = smoothMom[i];
    if (den == null || num == null || den === 0) {
      tsi[i] = den === 0 ? 0 : null;
    } else {
      tsi[i] = 100 * (num / den);
    }
  }

  const tsiFilled = tsi.map((v, i) => (v == null && i >= warmup ? 0 : (v ?? 0)));
  const rawSignal = ema(tsiFilled, signalPeriod);
  const signal: (number | null)[] = Array(closes.length).fill(null);
  const signalWarmup = warmup + signalPeriod - 1;
  for (let i = signalWarmup; i < closes.length; i++) {
    signal[i] = rawSignal[i];
  }

  return { tsi, signal };
}

/** Stochastic RSI: Stoch of RSI values, then smooth K/D */
export function calcStochRsi(
  closes: number[],
  rsiPeriod: number,
  stochPeriod: number,
  kPeriod: number,
  dPeriod: number,
): { k: (number | null)[]; d: (number | null)[] } {
  const rsi = calcRsi(closes, rsiPeriod);
  const rawK: (number | null)[] = Array(closes.length).fill(null);

  for (let i = 0; i < closes.length; i++) {
    if (rsi[i] == null) continue;
    const start = i - stochPeriod + 1;
    if (start < 0) continue;

    let min = Infinity;
    let max = -Infinity;
    let valid = true;
    for (let j = start; j <= i; j++) {
      const v = rsi[j];
      if (v == null) {
        valid = false;
        break;
      }
      if (v < min) min = v;
      if (v > max) max = v;
    }
    if (!valid) continue;
    rawK[i] = max === min ? 0 : ((rsi[i]! - min) / (max - min)) * 100;
  }

  const k = sma(rawK, kPeriod);
  const d = sma(k, dPeriod);
  return { k, d };
}

export function computeIndicators(
  candles: Candle[],
  params: StrategyParams,
): IndicatorPoint[] {
  const closes = candles.map((c) => c.close);
  const rsi = calcRsi(closes, params.rsiPeriod);
  const { tsi, signal } = calcTsi(
    closes,
    params.tsiLong,
    params.tsiShort,
    params.tsiSignalPeriod,
  );
  const { k, d } = calcStochRsi(
    closes,
    params.rsiPeriod,
    params.stochRsiPeriod,
    params.stochKPeriod,
    params.stochDPeriod,
  );

  return candles.map((c, i) => ({
    time: c.time,
    close: c.close,
    rsi: rsi[i],
    tsi: tsi[i],
    tsiSignal: signal[i],
    stochK: k[i],
    stochD: d[i],
  }));
}
