import { NextRequest, NextResponse } from "next/server";
import { bookState, markOpen, saveSnapshot } from "@/lib/paper";
import { sql } from "@/lib/db";
import { fetchChart } from "@/lib/yahoo";

export async function GET(req: NextRequest) {
  const profitPct = clamp(num(req.nextUrl.searchParams.get("profitPct"), 5), 3, 15);
  const stopRaw = req.nextUrl.searchParams.get("stopPct");
  const stopPct =
    stopRaw == null || stopRaw === "" || stopRaw === "off"
      ? null
      : clamp(num(stopRaw, 8), 3, 25);

  const open = await sql<{ symbol: string }>(
    "select symbol from paper_orders where status = 'open'",
  );
  await Promise.all(
    open.map(async (row) => {
      const chart = await fetchChart(row.symbol.replaceAll(".", "-"), "1d", "5d");
      const quote = chart?.quote;
      if (!quote) return;
      await markOpen(
        row.symbol,
        quote.price,
        Math.min(quote.time, Date.now()),
        profitPct,
        stopPct,
      );
    }),
  );
  await saveSnapshot();
  return NextResponse.json(await bookState());
}

function num(value: string | null, fallback: number) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function clamp(n: number, min: number, max: number) {
  return Math.min(max, Math.max(min, n));
}
