import { unseenTrades } from "../src/lib/trade-alerts";

const seen = new Set([1]);
const fresh = unseenTrades(seen, [
  { id: 1, at: 1, kind: "buy", symbol: "LII", message: "old", price: 1 },
  { id: 2, at: 3, kind: "sell", symbol: "CAT", message: "new sell", price: 2 },
  { id: 3, at: 2, kind: "blocked", symbol: "XOM", message: "skip", price: 3 },
  { id: 4, at: 2, kind: "buy", symbol: "HD", message: "new buy", price: 4 },
]);
if (fresh.map((alert) => alert.id).join(",") !== "4,2") {
  throw new Error(`unexpected ${fresh.map((alert) => alert.id).join(",")}`);
}
console.log("trade alerts ok");
