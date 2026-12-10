export type TradeAlert = {
  id: number;
  at: number;
  kind: string;
  symbol: string | null;
  message: string;
  price: number | null;
};

export function unseenTrades(seen: ReadonlySet<number>, alerts: TradeAlert[]): TradeAlert[] {
  return alerts
    .filter((alert) => (alert.kind === "buy" || alert.kind === "sell") && !seen.has(alert.id))
    .sort((a, b) => a.at - b.at || a.id - b.id);
}

export function tradeTitle(alert: TradeAlert): string {
  const side = alert.kind === "sell" ? "Sell" : "Buy";
  return alert.symbol ? `${side} ${alert.symbol}` : side;
}
