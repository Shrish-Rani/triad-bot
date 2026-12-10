import { connection, NextResponse } from "next/server";
import { executionFeed } from "@/lib/execution";

export async function GET() {
  await connection();
  const feed = await executionFeed();
  return NextResponse.json({
    live: feed.live,
    note: "Copy each ticket into Robinhood place_equity_order. Do not change symbol, side, quantity, order type, limit price, or time in force. Use signalId as ref_id. Submit afterFill only after that buy has filled. If cancelSignalId is set, cancel that ref id before the sell. Sending the same signalId again must not create a second order. This response does not place a brokerage order.",
    orders: feed.orders,
    afterFill: feed.afterFill,
  });
}
