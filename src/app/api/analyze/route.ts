import { NextRequest, NextResponse } from "next/server";
import { analyzeMarket } from "@/lib/analyze";
import {
  DEFAULT_PARAMS,
  type MarketSymbol,
  type StrategyParams,
} from "@/lib/types";

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const symbol = (sp.get("symbol") ?? "BTCUSDT") as MarketSymbol;
  const interval = (sp.get("interval") ?? "4h") as "1h" | "4h" | "1d";

  const params: Partial<StrategyParams> = {
    rsiPeriod: num(sp.get("rsiPeriod"), DEFAULT_PARAMS.rsiPeriod),
    rsiOversold: num(sp.get("rsiOversold"), DEFAULT_PARAMS.rsiOversold),
    rsiOverbought: num(sp.get("rsiOverbought"), DEFAULT_PARAMS.rsiOverbought),
    tsiLong: num(sp.get("tsiLong"), DEFAULT_PARAMS.tsiLong),
    tsiShort: num(sp.get("tsiShort"), DEFAULT_PARAMS.tsiShort),
    tsiSignalPeriod: num(
      sp.get("tsiSignalPeriod"),
      DEFAULT_PARAMS.tsiSignalPeriod,
    ),
    stochRsiPeriod: num(
      sp.get("stochRsiPeriod"),
      DEFAULT_PARAMS.stochRsiPeriod,
    ),
    stochKPeriod: num(sp.get("stochKPeriod"), DEFAULT_PARAMS.stochKPeriod),
    stochDPeriod: num(sp.get("stochDPeriod"), DEFAULT_PARAMS.stochDPeriod),
    stochOversold: num(sp.get("stochOversold"), DEFAULT_PARAMS.stochOversold),
    stochOverbought: num(
      sp.get("stochOverbought"),
      DEFAULT_PARAMS.stochOverbought,
    ),
    minConfluence: num(sp.get("minConfluence"), DEFAULT_PARAMS.minConfluence),
  };

  const payload = await analyzeMarket({ symbol, interval, params });
  return NextResponse.json(payload);
}

function num(value: string | null, fallback: number) {
  if (value == null || value === "") return fallback;
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}
