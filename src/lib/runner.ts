import { executeSymbols } from "./scan";
import { loadSp500 } from "./sp500";
import { markOpen, resizeLiiLot, saveSnapshot } from "./paper";
import { sql } from "./db";
import { fetchChart } from "./yahoo";

let started = false;
let scanning = false;
let marking = false;

const MARK_MS = 15_000;
const SCAN_MS = 10 * 60_000;

async function markOpens() {
  const open = await sql<{ symbol: string }>(
    "select symbol from paper_orders where status = 'open'",
  );
  for (const row of open) {
    const chart = await fetchChart(row.symbol.replaceAll(".", "-"), "1d", "5d");
    const quote = chart?.quote;
    if (!quote) continue;
    await markOpen(row.symbol, quote.price, Math.min(quote.time, Date.now()), 5, null);
  }
}

async function markBook() {
  if (marking || scanning) return;
  marking = true;
  try {
    await markOpens();
    await saveSnapshot(new Date().toISOString());
  } finally {
    marking = false;
  }
}

export async function runDesk() {
  if (scanning) return;
  scanning = true;
  try {
    await resizeLiiLot();
    await executeSymbols(["LII"]);
    await markOpens();
    const symbols = loadSp500()
      .map((company) => company.symbol)
      .filter((symbol) => symbol !== "LII");
    for (let i = 0; i < symbols.length; i += 20) {
      await executeSymbols(symbols.slice(i, i + 20));
    }
    await saveSnapshot(new Date().toISOString(), true);
  } finally {
    scanning = false;
  }
}

/** Starts the book once per server process. Public reads do not place trades. */
export function startDesk() {
  if (started) return;
  started = true;
  void runDesk().catch((error: unknown) => {
    console.error("desk", error instanceof Error ? error.message : "failed");
  });
  setInterval(() => {
    void markBook().catch((error: unknown) => {
      console.error("mark", error instanceof Error ? error.message : "failed");
    });
  }, MARK_MS);
  setInterval(() => {
    void runDesk().catch((error: unknown) => {
      console.error("desk", error instanceof Error ? error.message : "failed");
    });
  }, SCAN_MS);
}
