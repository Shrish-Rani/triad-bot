import { NextRequest, NextResponse } from "next/server";
import { scanSymbols } from "@/lib/scan";

export async function GET(req: NextRequest) {
  const profitPct = clamp(num(req.nextUrl.searchParams.get("profitPct"), 5), 3, 15);
  const stopRaw = req.nextUrl.searchParams.get("stopPct");
  const stopPct =
    stopRaw == null || stopRaw === "" || stopRaw === "off"
      ? null
      : clamp(num(stopRaw, 8), 3, 25);
  const symbols = (req.nextUrl.searchParams.get("symbols") ?? "")
    .split(",")
    .map((s) => s.trim().toUpperCase())
    .filter(Boolean)
    .slice(0, 40);
  if (!symbols.length) {
    return NextResponse.json({ error: "Pass at least one symbol" }, { status: 400 });
  }

  const board = await scanSymbols(symbols, { profitPct, stopPct });
  return NextResponse.json(board);
}

function num(value: string | null, fallback: number) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function clamp(n: number, min: number, max: number) {
  return Math.min(max, Math.max(min, n));
}
