import { activeStrategy } from "../src/lib/strategy/active";
import { evaluateLive } from "../src/lib/strategy/live";
import { loadSp500 } from "../src/lib/sp500";
import { fetchChart } from "../src/lib/yahoo";

const names = [
  "AAPL", "NVDA", "MSFT", "NKE", "BA", "INTC", "PFE", "XOM", "JPM", "DIS",
  "TGT", "PYPL", "EL", "NCLH", "WFC", "BAC", "CAT", "UNH", "KO", "HD",
];

async function main() {
  const book = loadSp500();
  let buys = 0;
  for (const symbol of names) {
    const company = book.find((c) => c.symbol === symbol);
    if (!company) continue;
    const chart = await fetchChart(company.yahoo, "1d", "10y");
    if (!chart) {
      console.log(symbol, "no data");
      continue;
    }
    const setup = evaluateLive(activeStrategy(), company.symbol, chart.candles, Date.now()).setup;
    if (setup.buy) buys += 1;
    console.log(
      symbol.padEnd(6),
      setup.buy ? "BUY" : "   ",
      String(setup.confidence).padStart(3),
      `tsi ${setup.tsi?.toFixed(1)} stoch ${setup.stoch?.toFixed(1)} rsi ${setup.rsi?.toFixed(1)}`,
    );
  }
  console.log("buys", buys, "of", names.length);
}

main();
