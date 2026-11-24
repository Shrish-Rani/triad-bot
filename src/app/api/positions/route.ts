import { NextResponse } from "next/server";
import { listPaperOrders } from "@/lib/paper";

export async function GET() {
  const orders = await listPaperOrders();
  return NextResponse.json({ orders });
}
