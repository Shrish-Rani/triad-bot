import { NextResponse } from "next/server";
import { loadSp500 } from "@/lib/sp500";

export async function GET() {
  const companies = loadSp500().map((c) => ({
    symbol: c.symbol,
    name: c.name,
    sector: c.sector,
  }));
  return NextResponse.json({ companies });
}
