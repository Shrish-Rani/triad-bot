import { NextResponse } from "next/server";
import { bookState } from "@/lib/paper";
import { startDesk } from "@/lib/runner";

export async function GET() {
  startDesk();
  return NextResponse.json(await bookState());
}
