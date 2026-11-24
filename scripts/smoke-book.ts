import { analyzeBook } from "../src/lib/book";
import { readNews } from "../src/lib/headlines";
import { loadSp500 } from "../src/lib/sp500";
import { fetchChart, fetchHeadlines } from "../src/lib/yahoo";
import { formatExactEt } from "../src/lib/time";

async function main() {
const names = ["AAPL", "NVDA", "NKE", "INTC", "PFE", "TGT", "NCLH", "PYPL", "BA", "EL"];
const universe = loadSp500();

for (const symbol of names) {
  const company = universe.find((c) => c.symbol === symbol);
  if (!company) throw new Error(`missing ${symbol}`);
  const [chart, headlines] = await Promise.all([
    fetchChart(company.yahoo, "1d", "5y"),
    fetchHeadlines(company.yahoo),
  ]);
  if (!chart) throw new Error(`no chart ${symbol}`);
  const news = readNews(company, headlines, chart.quote?.time);
  const book = analyzeBook(
    chart.candles,
    news,
    { profitPct: 5, stopPct: null },
    chart.quote ? { price: chart.quote.price, time: chart.quote.time } : undefined,
  );
  const last = book.trades.at(-1);
  const now = book.weekly.at(-1);
  const zone = book.weekly.filter(
    (w) =>
      w.rsi != null &&
      w.rsi <= 35 &&
      w.tsi != null &&
      w.tsi <= 0 &&
      w.stochK != null &&
      w.stochK <= 20,
  ).length;
  console.log(
    symbol,
    book.action,
    `ret ${book.totalReturnPct.toFixed(1)}%`,
    `trades ${book.trades.filter((t) => t.closed).length}`,
    `month rsi ${book.monthly.at(-1)?.rsi?.toFixed(1)} tsi ${book.monthly.at(-1)?.tsi?.toFixed(1)} k ${book.monthly.at(-1)?.stochK?.toFixed(1)}`,
    `zone ${zone}`,
    `now rsi ${now?.rsi?.toFixed(1)} tsi ${now?.tsi?.toFixed(1)} k ${now?.stochK?.toFixed(1)}`,
    `gates rsi ${book.thresholds.rsi?.toFixed(1)} tsi ${book.thresholds.tsi?.toFixed(1)} k ${book.thresholds.stochK?.toFixed(1)}`,
    news.status,
    last ? formatExactEt(last.entryTime) : "no-trade",
    chart.quote ? formatExactEt(chart.quote.time) : "",
  );
}
}

main();
