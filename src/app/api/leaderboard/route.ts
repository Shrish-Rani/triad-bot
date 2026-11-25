import { NextRequest, NextResponse } from "next/server";
import { scanSymbols } from "@/lib/scan";

export async function GET(req: NextRequest) {
  const symbols = (req.nextUrl.searchParams.get("symbols") ?? "")
    .split(",")
    .map((s) => s.trim().toUpperCase())
    .filter(Boolean)
    .slice(0, 20);
  if (!symbols.length) {
    return NextResponse.json({ error: "Pass at least one symbol" }, { status: 400 });
  }

  const board = await scanSymbols(symbols);
  return NextResponse.json(board);
}
