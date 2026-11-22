import type {
  IndicatorPoint,
  StrategyParams,
  TradeSignal,
} from "./types";

function scoreBuy(
  point: IndicatorPoint,
  prev: IndicatorPoint | null,
  params: StrategyParams,
): { score: number; reasons: string[] } {
  const reasons: string[] = [];
  let score = 0;

  if (point.rsi != null && point.rsi <= params.rsiOversold) {
    score += 1;
    reasons.push(`RSI oversold (${point.rsi.toFixed(1)})`);
  }

  if (
    point.tsi != null &&
    point.tsiSignal != null &&
    prev?.tsi != null &&
    prev.tsiSignal != null
  ) {
    const crossedUp =
      prev.tsi <= prev.tsiSignal && point.tsi > point.tsiSignal;
    const bullish = point.tsi > point.tsiSignal;
    if (crossedUp) {
      score += 1;
      reasons.push("TSI crossed above signal");
    } else if (bullish && point.tsi > 0) {
      score += 1;
      reasons.push("TSI bullish vs signal");
    }
  }

  if (point.stochK != null && point.stochK <= params.stochOversold) {
    score += 1;
    reasons.push(`Stoch RSI oversold (${point.stochK.toFixed(1)})`);
  }

  return { score, reasons };
}

function scoreSell(
  point: IndicatorPoint,
  prev: IndicatorPoint | null,
  params: StrategyParams,
): { score: number; reasons: string[] } {
  const reasons: string[] = [];
  let score = 0;

  if (point.rsi != null && point.rsi >= params.rsiOverbought) {
    score += 1;
    reasons.push(`RSI overbought (${point.rsi.toFixed(1)})`);
  }

  if (
    point.tsi != null &&
    point.tsiSignal != null &&
    prev?.tsi != null &&
    prev.tsiSignal != null
  ) {
    const crossedDown =
      prev.tsi >= prev.tsiSignal && point.tsi < point.tsiSignal;
    const bearish = point.tsi < point.tsiSignal;
    if (crossedDown) {
      score += 1;
      reasons.push("TSI crossed below signal");
    } else if (bearish && point.tsi < 0) {
      score += 1;
      reasons.push("TSI bearish vs signal");
    }
  }

  if (point.stochK != null && point.stochK >= params.stochOverbought) {
    score += 1;
    reasons.push(`Stoch RSI overbought (${point.stochK.toFixed(1)})`);
  }

  return { score, reasons };
}

export function generateSignals(
  series: IndicatorPoint[],
  params: StrategyParams,
): TradeSignal[] {
  const signals: TradeSignal[] = [];

  for (let i = 1; i < series.length; i++) {
    const point = series[i];
    const prev = series[i - 1];
    const buy = scoreBuy(point, prev, params);
    const sell = scoreSell(point, prev, params);

    let side: TradeSignal["side"] = "hold";
    let score = 0;
    let reasons: string[] = [];

    if (
      buy.score >= params.minConfluence &&
      buy.score >= sell.score
    ) {
      side = "buy";
      score = buy.score;
      reasons = buy.reasons;
    } else if (sell.score >= params.minConfluence) {
      side = "sell";
      score = sell.score;
      reasons = sell.reasons;
    }

    if (side === "hold") continue;

    signals.push({
      time: point.time,
      price: point.close,
      side,
      score,
      reasons,
      rsi: point.rsi,
      tsi: point.tsi,
      tsiSignal: point.tsiSignal,
      stochK: point.stochK,
      stochD: point.stochD,
    });
  }

  return signals;
}

export function latestSignalSummary(
  series: IndicatorPoint[],
  params: StrategyParams,
): TradeSignal {
  if (series.length === 0) {
    return {
      time: Date.now(),
      price: 0,
      side: "hold",
      score: 0,
      reasons: ["No market data"],
      rsi: null,
      tsi: null,
      tsiSignal: null,
      stochK: null,
      stochD: null,
    };
  }

  const i = series.length - 1;
  const point = series[i];
  const prev = i > 0 ? series[i - 1] : null;
  const buy = scoreBuy(point, prev, params);
  const sell = scoreSell(point, prev, params);

  let side: TradeSignal["side"] = "hold";
  let score = 0;
  let reasons: string[] = ["No confluence yet"];

  if (buy.score >= params.minConfluence && buy.score >= sell.score) {
    side = "buy";
    score = buy.score;
    reasons = buy.reasons;
  } else if (sell.score >= params.minConfluence) {
    side = "sell";
    score = sell.score;
    reasons = sell.reasons;
  } else {
    const parts: string[] = [];
    if (buy.score > 0) parts.push(`Buy votes ${buy.score}/3`);
    if (sell.score > 0) parts.push(`Sell votes ${sell.score}/3`);
    if (parts.length) reasons = parts;
  }

  return {
    time: point.time,
    price: point.close,
    side,
    score,
    reasons,
    rsi: point.rsi,
    tsi: point.tsi,
    tsiSignal: point.tsiSignal,
    stochK: point.stochK,
    stochD: point.stochD,
  };
}
