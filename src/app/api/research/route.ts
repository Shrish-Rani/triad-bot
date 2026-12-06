import { NextRequest, NextResponse } from "next/server";
import { loadStudy } from "@/lib/research-run";

export async function GET(req: NextRequest) {
  // Touch the request so this route stays dynamic and is not priced at build time.
  void req.url;
  try {
    const report = await loadStudy();
    return NextResponse.json(report);
  } catch {
    return NextResponse.json(
      { error: "The ten-year study could not be priced from the exchange history." },
      { status: 503 },
    );
  }
}
