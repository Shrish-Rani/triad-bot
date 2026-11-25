import { NextResponse } from "next/server";
import { bookState, saveSnapshot } from "@/lib/paper";

export async function GET() {
  await saveSnapshot();
  const book = await bookState();
  return NextResponse.json(book);
}
