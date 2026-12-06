import { executeSymbols } from "./scan";
import { loadSp500 } from "./sp500";
import { markOpen, resizeLiiLot, saveSnapshot } from "./paper";
import { sql } from "./db";
import { fetchChart } from "./yahoo";

let started = false;
let running = false;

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

export async function runDesk() {
  if (running) return;
  running = true;
  try {
    await resizeLiiLot();
    await markOpens();
    const symbols = loadSp500().map((company) => company.symbol);
    for (let i = 0; i < symbols.length; i += 20) {
      await executeSymbols(symbols.slice(i, i + 20));
    }
    await saveSnapshot(new Date().toISOString(), true);
  } finally {
    running = false;
  }
}

export function startDesk() {
  if (started) return;
  started = true;
  void runDesk().catch((error: unknown) => {
    console.error("desk", error instanceof Error ? error.message : "failed");
  });
  setInterval(() => {
    void runDesk().catch((error: unknown) => {
      console.error("desk", error instanceof Error ? error.message : "failed");
    });
  }, 10 * 60 * 1000);
}
