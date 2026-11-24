import { fetchFreshNews } from "../src/lib/newsfeed";
import { liveSetup } from "../src/lib/live-signal";
import { listPaperOrders } from "../src/lib/paper";
import { loadSp500 } from "../src/lib/sp500";
import { scanSymbols } from "../src/lib/scan";
import { formatExactEt } from "../src/lib/time";

async function main() {
  const nvda = loadSp500().find((c) => c.symbol === "NVDA");
  if (!nvda) throw new Error("no nvda");
  const headlines = await fetchFreshNews(nvda);
  console.log(
    "news",
    headlines.map((h) => `${formatExactEt(h.time)} | ${h.title.slice(0, 90)}`),
  );
  const board = await scanSymbols(["AAPL", "BA", "NKE", "NVDA"], {
    profitPct: 5,
    stopPct: null,
  });
  for (const row of board.rows) {
    console.log(row.symbol, row.action, row.price, row.reasons[0]?.slice(0, 140));
  }
  const orders = await listPaperOrders();
  console.log(
    "orders",
    orders.map((o) => ({
      symbol: o.symbol,
      status: o.status,
      entry: o.entryPrice,
      when: formatExactEt(o.entryTime),
      rsi: o.entryRsi,
      tsi: o.entryTsi,
      stoch: o.entryStoch,
    })),
  );
  const future = orders.filter((o) => o.entryTime > Date.now() + 60_000);
  if (future.length) throw new Error("future fill");
  void liveSetup;
}

main();
