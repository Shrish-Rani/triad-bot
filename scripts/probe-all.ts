import { activeStrategy } from "../src/lib/strategy/active";
import { evaluateLive } from "../src/lib/strategy/live";
import { loadSp500 } from "../src/lib/sp500";
import { fetchChart } from "../src/lib/yahoo";

async function main() {
  const names = loadSp500();
  const out: { symbol: string; buy: boolean; confidence: number; tsi: number | null; stoch: number | null }[] = [];
  let cursor = 0;
  async function worker() {
    while (cursor < names.length) {
      const company = names[cursor++];
      const chart = await fetchChart(company.yahoo, "1d", "10y");
      if (!chart) continue;
      const setup = evaluateLive(activeStrategy(), company.symbol, chart.candles, Date.now()).setup;
      out.push({
        symbol: company.symbol,
        buy: setup.buy,
        confidence: setup.confidence,
        tsi: setup.tsi,
        stoch: setup.stoch,
      });
    }
  }
  await Promise.all(Array.from({ length: 12 }, () => worker()));
  out.sort((a, b) => b.confidence - a.confidence);
  const buys = out.filter((row) => row.buy);
  console.log("scanned", out.length, "buys", buys.length);
  console.log("top", out.slice(0, 12));
  console.log("buys", buys);
}

main();
