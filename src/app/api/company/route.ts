import { NextRequest, NextResponse } from "next/server";
import { loadCompany } from "@/lib/scan";

export async function GET(req: NextRequest) {
  const symbol = req.nextUrl.searchParams.get("symbol") ?? "";
  const profitPct = clamp(num(req.nextUrl.searchParams.get("profitPct"), 5), 3, 15);
  const stopRaw = req.nextUrl.searchParams.get("stopPct");
  const stopPct =
    stopRaw == null || stopRaw === "" || stopRaw === "off"
      ? null
      : clamp(num(stopRaw, 8), 3, 25);

  const detail = await loadCompany(symbol, { profitPct, stopPct });
  if (!detail) {
    return NextResponse.json({ error: "Unknown S&P 500 symbol" }, { status: 404 });
  }
  return NextResponse.json(detail);
}

function num(value: string | null, fallback: number) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function clamp(n: number, min: number, max: number) {
  return Math.min(max, Math.max(min, n));
}
