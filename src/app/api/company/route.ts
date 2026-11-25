import { NextRequest, NextResponse } from "next/server";
import { loadCompany } from "@/lib/scan";

export async function GET(req: NextRequest) {
  const symbol = req.nextUrl.searchParams.get("symbol") ?? "";
  const detail = await loadCompany(symbol, { profitPct: 5, stopPct: null });
  if (!detail) {
    return NextResponse.json({ error: "Unknown S&P 500 symbol" }, { status: 404 });
  }
  return NextResponse.json(detail);
}
