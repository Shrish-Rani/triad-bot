import { NextResponse } from "next/server";
import { bookState } from "@/lib/paper";

export async function GET() {
  return NextResponse.json(await bookState());
}
