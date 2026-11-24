import { sql } from "./db";
import type { NewsRead } from "./headlines";
import type { LiveSetup } from "./live-signal";

const STAKE = 1000;

export type PaperOrder = {
  id: number;
  symbol: string;
  name: string;
  status: "open" | "closed";
  entryPrice: number;
  entryTime: number;
  shares: number;
  entryRsi: number | null;
  entryTsi: number | null;
  entryStoch: number | null;
  reason: string;
  headline: string | null;
  exitPrice: number | null;
  exitTime: number | null;
  exitReason: string | null;
  lastPrice: number | null;
  lastPriceTime: number | null;
};

type Row = {
  id: number;
  symbol: string;
  name: string;
  status: string;
  entry_price: number;
  entry_time: Date | string;
  shares: number;
  entry_rsi: number | null;
  entry_tsi: number | null;
  entry_stoch: number | null;
  reason: string;
  headline: string | null;
  exit_price: number | null;
  exit_time: Date | string | null;
  exit_reason: string | null;
  last_price: number | null;
  last_price_time: Date | string | null;
};

function ms(value: Date | string | null): number | null {
  if (value == null) return null;
  const time = value instanceof Date ? value.getTime() : Date.parse(String(value));
  return Number.isFinite(time) ? time : null;
}

function mapOrder(row: Row): PaperOrder {
  return {
    id: Number(row.id),
    symbol: row.symbol,
    name: row.name,
    status: row.status === "closed" ? "closed" : "open",
    entryPrice: Number(row.entry_price),
    entryTime: ms(row.entry_time) ?? Date.now(),
    shares: Number(row.shares),
    entryRsi: row.entry_rsi == null ? null : Number(row.entry_rsi),
    entryTsi: row.entry_tsi == null ? null : Number(row.entry_tsi),
    entryStoch: row.entry_stoch == null ? null : Number(row.entry_stoch),
    reason: row.reason,
    headline: row.headline,
    exitPrice: row.exit_price == null ? null : Number(row.exit_price),
    exitTime: ms(row.exit_time),
    exitReason: row.exit_reason,
    lastPrice: row.last_price == null ? null : Number(row.last_price),
    lastPriceTime: ms(row.last_price_time),
  };
}

function tradeStamp(priceTime: number): string {
  return new Date(Math.min(priceTime, Date.now())).toISOString();
}

export async function reconcilePaper(input: {
  symbol: string;
  name: string;
  price: number;
  priceTime: number;
  profitPct: number;
  stopPct: number | null;
  setup: LiveSetup;
  news: NewsRead;
}): Promise<{ state: "opened" | "open" | "closed" | "flat" | "avoid"; order: PaperOrder | null }> {
  const stamp = tradeStamp(input.priceTime);
  const existing = await sql<Row>(
    "select * from paper_orders where symbol = $1 and status = 'open' limit 1",
    [input.symbol],
  );
  const open = existing[0] ? mapOrder(existing[0]) : null;

  if (open) {
    const target = open.entryPrice * (1 + input.profitPct / 100);
    const stop =
      input.stopPct != null ? open.entryPrice * (1 - input.stopPct / 100) : null;
    let exitReason: string | null = null;
    if (stop != null && input.price <= stop) exitReason = "stop";
    else if (input.price >= target) exitReason = "profit";
    else if (input.news.status === "adverse") exitReason = "news";

    if (exitReason) {
      const headline = input.news.headline?.title ?? null;
      const rows = await sql<Row>(
        `update paper_orders
         set status = 'closed', exit_price = $2, exit_time = $3, exit_reason = $4,
             headline = coalesce($5, headline), last_price = $2, last_price_time = $3
         where id = $1
         returning *`,
        [open.id, input.price, stamp, exitReason, headline],
      );
      return { state: "closed", order: rows[0] ? mapOrder(rows[0]) : null };
    }
    const marked = await sql<Row>(
      `update paper_orders set last_price = $2, last_price_time = $3 where id = $1 returning *`,
      [open.id, input.price, stamp],
    );
    return { state: "open", order: marked[0] ? mapOrder(marked[0]) : open };
  }

  if (input.setup.buy && input.news.status === "adverse") {
    return { state: "avoid", order: null };
  }

  if (!input.setup.buy) return { state: "flat", order: null };

  const newsLine =
    input.news.headline != null
      ? `Latest headline (${new Date(input.news.headline.time).toISOString()}): ${input.news.headline.title}`
      : "No company headline in the last 16 hours.";
  const reason = `Bought at $${input.price.toFixed(2)}. ${input.setup.reason} ${newsLine}`;
  const rows = await sql<Row>(
    `insert into paper_orders (
       symbol, name, status, entry_price, entry_time, shares,
       entry_rsi, entry_tsi, entry_stoch, reason, headline,
       last_price, last_price_time
     )
     select $1, $2, 'open', $3, $4, $5, $6, $7, $8, $9, $10, $3, $4
     where not exists (
       select 1 from paper_orders where symbol = $1 and status = 'open'
     )
     returning *`,
    [
      input.symbol,
      input.name,
      input.price,
      stamp,
      STAKE / input.price,
      input.setup.rsi,
      input.setup.tsi,
      input.setup.stoch,
      reason,
      input.news.headline?.title ?? null,
    ],
  );
  if (!rows[0]) return { state: "flat", order: null };
  return { state: "opened", order: mapOrder(rows[0]) };
}

export async function listPaperOrders(): Promise<PaperOrder[]> {
  const rows = await sql<Row>(
    `select * from paper_orders
     order by case when status = 'open' then 0 else 1 end, entry_time desc
     limit 300`,
  );
  return rows.map(mapOrder);
}
