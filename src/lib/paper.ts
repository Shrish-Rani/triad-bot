import { sql } from "./db";
import { buildEntryTickets, buildNewsTicket, executionFeed, saveTickets, supersedeTarget } from "./execution";
import type { NewsRead } from "./headlines";
import type { LiveSetup } from "./live-signal";
import { MIN_CONFIDENCE } from "./sizing";
import { activeStrategy, publicStrategy, type PublicStrategy } from "./strategy/active";
import { strategyLabel, type StrategyDef } from "./strategy/registry";
import { positionDollars } from "./strategy/sizing";

const BOOK = 10_000;
const LII_TARGET = BOOK * 0.62;
const MAX_OPEN = 10;
const STARTING_CASH = 10_000;

let gate: Promise<void> = Promise.resolve();

function withLock<T>(fn: () => Promise<T>): Promise<T> {
  const run = gate.then(fn, fn);
  gate = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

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
  confidence: number | null;
  targetPrice: number | null;
  strategyId: string | null;
  strategyLabel: string;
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
  confidence?: number | null;
  target_price?: number | null;
  strategy_id?: string | null;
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
    confidence: row.confidence == null ? null : Number(row.confidence),
    targetPrice: row.target_price == null ? null : Number(row.target_price),
    strategyId: row.strategy_id ?? null,
    strategyLabel: strategyLabel(row.strategy_id),
  };
}

function tradeStamp(priceTime: number): string {
  return new Date(Math.min(priceTime, Date.now())).toISOString();
}

async function note(
  kind: string,
  symbol: string | null,
  message: string,
  price: number | null,
  at: string,
) {
  await sql(
    `insert into alerts (at, kind, symbol, message, price)
     select $1, $2, $3, $4, $5
     where not exists (
       select 1 from alerts
       where kind = $2 and symbol is not distinct from $3
         and at > now() - interval '12 hours'
     )`,
    [at, kind, symbol, message, price],
  );
}

async function cashBalance(): Promise<number> {
  const rows = await sql<{ cash: number }>("select cash from paper_account where id = 1");
  if (!rows[0]) {
    await sql("insert into paper_account (id, cash) values (1, $1)", [STARTING_CASH]);
    return STARTING_CASH;
  }
  return Number(rows[0].cash);
}

async function setCash(cash: number) {
  await sql("update paper_account set cash = $1 where id = 1", [cash]);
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
  strategy?: StrategyDef;
}): Promise<{ state: "opened" | "open" | "closed" | "flat" | "avoid" | "full"; order: PaperOrder | null }> {
  return withLock(() => reconcileLocked(input));
}

async function reconcileLocked(input: {
  symbol: string;
  name: string;
  price: number;
  priceTime: number;
  profitPct: number;
  stopPct: number | null;
  setup: LiveSetup;
  news: NewsRead;
  strategy?: StrategyDef;
}): Promise<{ state: "opened" | "open" | "closed" | "flat" | "avoid" | "full"; order: PaperOrder | null }> {
  const strategy = input.strategy ?? activeStrategy();
  const stamp = tradeStamp(input.priceTime);
  const existing = await sql<Row>(
    "select * from paper_orders where symbol = $1 and status = 'open' limit 1",
    [input.symbol],
  );
  const open = existing[0] ? mapOrder(existing[0]) : null;

  if (open) {
    const target = open.targetPrice ?? open.entryPrice * (1 + input.profitPct / 100);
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
      const closed = rows[0] ? mapOrder(rows[0]) : null;
      const proceeds = open.shares * input.price;
      await setCash((await cashBalance()) + proceeds);
      await note(
        "sell",
        input.symbol,
        `Sold ${open.shares.toFixed(2)} shares of ${input.symbol} at $${input.price.toFixed(2)} (${exitReason}). Bought at $${open.entryPrice.toFixed(2)}.`,
        input.price,
        stamp,
      );
      if (exitReason === "news") {
        await supersedeTarget(open.id);
        await saveTickets([
          buildNewsTicket({
            orderId: open.id,
            symbol: input.symbol,
            shares: open.shares,
            createdAt: stamp,
          }),
        ]);
      }
      await saveSnapshot(stamp, true);
      return { state: "closed", order: closed };
    }
    const marked = await sql<Row>(
      `update paper_orders set last_price = $2, last_price_time = $3 where id = $1 returning *`,
      [open.id, input.price, stamp],
    );
    return { state: "open", order: marked[0] ? mapOrder(marked[0]) : open };
  }

  if (input.setup.buy && input.news.status === "adverse") {
    await note(
      "blocked",
      input.symbol,
      `${input.symbol} qualifies under ${strategy.label}, but today's headline blocks the buy: ${input.news.headline?.title ?? "adverse news"}.`,
      input.price,
      stamp,
    );
    return { state: "avoid", order: null };
  }

  if (!input.setup.buy || input.setup.confidence < MIN_CONFIDENCE) return { state: "flat", order: null };

  const openCount = Number(
    (await sql<{ n: number }>("select count(*)::int as n from paper_orders where status = 'open'"))[0]?.n ?? 0,
  );
  if (openCount >= MAX_OPEN) {
    await note(
      "full",
      input.symbol,
      `${input.symbol} qualifies at confidence ${input.setup.confidence}, but all ${MAX_OPEN} slots are already filled.`,
      input.price,
      stamp,
    );
    return { state: "full", order: null };
  }

  const cash = await cashBalance();
  const openRows = await sql<Row>("select shares, last_price, entry_price from paper_orders where status = 'open'");
  let market = 0;
  for (const row of openRows) {
    market += Number(row.shares) * Number(row.last_price ?? row.entry_price);
  }
  const dollars = positionDollars(strategy.sizing, input.setup.confidence, cash + market, cash);
  if (dollars <= 0) {
    await note(
      "cash",
      input.symbol,
      `${input.symbol} qualifies at ${input.setup.confidence}/100, but cash $${cash.toFixed(2)} cannot fund that size.`,
      input.price,
      stamp,
    );
    return { state: "full", order: null };
  }
  const shares = dollars / input.price;

  const newsLine =
    input.news.headline != null
      ? `Latest headline: ${input.news.headline.title}`
      : "No company headline in the last 16 hours.";
  const reason = `${strategy.label}. Bought ${shares.toFixed(2)} shares at $${input.price.toFixed(2)} ($${dollars.toFixed(0)}, ${Math.round((dollars / Math.max(cash + market, 1)) * 100)}% of the book). Confidence ${input.setup.confidence}/100. ${input.setup.reason} ${newsLine}`;
  const target = input.price * (1 + input.profitPct / 100);
  const rows = await sql<Row>(
    `insert into paper_orders (
       symbol, name, status, entry_price, entry_time, shares,
       entry_rsi, entry_tsi, entry_stoch, reason, headline,
       last_price, last_price_time, confidence, month_tsi, month_stoch, target_price, strategy_id
     )
     select $1, $2, 'open', $3, $4, $5, $6, $7, $8, $9, $10, $3, $4, $11, $12, $13, $14, $16
     where (select count(*) from paper_orders where status = 'open') < $15
       and not exists (select 1 from paper_orders where symbol = $1 and status = 'open')
     returning *`,
    [
      input.symbol,
      input.name,
      input.price,
      stamp,
      shares,
      input.setup.rsi,
      input.setup.tsi,
      input.setup.stoch,
      reason,
      input.news.headline?.title ?? null,
      input.setup.confidence,
      input.setup.monthTsi,
      input.setup.monthStoch,
      target,
      MAX_OPEN,
      strategy.id,
    ],
  );
  if (!rows[0]) return { state: "full", order: null };
  const opened = mapOrder(rows[0]);
  await saveTickets(
    buildEntryTickets({
      orderId: opened.id,
      symbol: opened.symbol,
      shares: opened.shares,
      price: opened.entryPrice,
      createdAt: stamp,
    }),
  );
  await setCash(cash - dollars);
  await note(
    "buy",
    input.symbol,
    `Bought ${shares.toFixed(2)} shares of ${input.symbol} at $${input.price.toFixed(2)} for $${dollars.toFixed(0)}. Confidence ${input.setup.confidence}/100. ${strategy.label}.`,
    input.price,
    stamp,
  );
  await saveSnapshot(stamp, true);
  return { state: "opened", order: opened };
}

export async function saveSnapshot(atIso?: string, force = false) {
  const at = atIso ?? new Date().toISOString();
  const cash = await cashBalance();
  const openRows = await sql<Row>("select * from paper_orders where status = 'open'");
  let market = 0;
  for (const row of openRows) {
    market += Number(row.shares) * Number(row.last_price ?? row.entry_price);
  }
  const equity = cash + market;
  const last = await sql<{ equity: number; at: Date | string; open_count: number }>(
    "select equity, at, open_count from portfolio_snapshots order by at desc limit 1",
  );
  if (!force && last[0]) {
    const delta = Math.abs(Number(last[0].equity) - equity);
    const sameCount = Number(last[0].open_count) === openRows.length;
    const age = Date.now() - new Date(last[0].at).getTime();
    if (sameCount && (delta < 0.01 || (delta < 25 && age < 60_000))) return;
  }
  await sql(
    "insert into portfolio_snapshots (at, equity, cash, open_count) values ($1, $2, $3, $4)",
    [at, equity, cash, openRows.length],
  );
}

export async function markOpen(
  symbol: string,
  price: number,
  priceTime: number,
  profitPct: number,
  stopPct: number | null,
) {
  const existing = await sql<Row>(
    "select * from paper_orders where symbol = $1 and status = 'open' limit 1",
    [symbol],
  );
  if (!existing[0]) return;
  const open = mapOrder(existing[0]);
  await reconcileLocked({
    symbol,
    name: open.name,
    price,
    priceTime,
    profitPct,
    stopPct,
    setup: {
      buy: false,
      confidence: open.confidence ?? 0,
      rsi: open.entryRsi,
      tsi: open.entryTsi,
      stoch: open.entryStoch,
      monthTsi: null,
      monthStoch: null,
      yearTsiLow: null,
      yearStochLow: null,
      reason: open.reason,
    },
    news: { status: "quiet", headline: null, relevant: [] },
  });
}

export type BookView = {
  orders: PaperOrder[];
  alerts: { id: number; at: number; kind: string; symbol: string | null; message: string; price: number | null }[];
  snapshots: { at: number; equity: number; cash: number; openCount: number }[];
  execution: Awaited<ReturnType<typeof executionFeed>>;
  strategy: PublicStrategy;
  cash: number;
  equity: number;
  openCount: number;
  maxOpen: number;
};

export async function bookState(): Promise<BookView> {
  const orders = await listPaperOrders();
  const alertRows = await sql<{
    id: number;
    at: Date | string;
    kind: string;
    symbol: string | null;
    message: string;
    price: number | null;
  }>("select id, at, kind, symbol, message, price from alerts order by at desc limit 40");
  const snaps = await sql<{
    at: Date | string;
    equity: number;
    cash: number;
    open_count: number;
  }>("select at, equity, cash, open_count from portfolio_snapshots order by at asc limit 500");
  const cash = await cashBalance();
  const open = orders.filter((order) => order.status === "open");
  const market = open.reduce(
    (sum, order) => sum + order.shares * (order.lastPrice ?? order.entryPrice),
    0,
  );
  return {
    orders,
    alerts: alertRows.map((row) => ({
      id: Number(row.id),
      at: ms(row.at) ?? Date.now(),
      kind: row.kind,
      symbol: row.symbol,
      message: row.message,
      price: row.price == null ? null : Number(row.price),
    })),
    snapshots: snaps.map((row) => ({
      at: ms(row.at) ?? Date.now(),
      equity: Number(row.equity),
      cash: Number(row.cash),
      openCount: Number(row.open_count),
    })),
    cash,
    equity: cash + market,
    openCount: open.length,
    maxOpen: MAX_OPEN,
    execution: await executionFeed(),
    strategy: publicStrategy(),
  };
}

/** The stored LII lot was a flat $1,000 buy at confidence 100. Resize it to 62% of the book. */
export async function resizeLiiLot() {
  const rows = await sql<Row>("select * from paper_orders where symbol = 'LII'");
  for (const row of rows) {
    const entry = Number(row.entry_price);
    const oldShares = Number(row.shares);
    if (!entry || oldShares * entry > 2500) continue;
    const cash = await cashBalance();
    let newShares = LII_TARGET / entry;
    if (row.status === "open") {
      const affordable = oldShares + Math.max(0, cash) / entry;
      newShares = Math.min(newShares, affordable);
    }
    if (newShares <= oldShares) continue;
    const notional = newShares * entry;
    await sql(
      "update paper_orders set shares = $1, reason = $2 where id = $3",
      [
        newShares,
        `Bought ${newShares.toFixed(2)} shares at $${entry.toFixed(2)} ($${notional.toFixed(0)}, ${Math.round((notional / BOOK) * 100)}% of the book) because confidence was 100/100. ${row.reason}`,
        row.id,
      ],
    );
    const extraShares = newShares - oldShares;
    if (row.status === "open") {
      await setCash(cash - extraShares * entry);
    } else if (row.exit_price != null) {
      await setCash(cash + (Number(row.exit_price) - entry) * extraShares);
    }
  }
}

/** Most recent paper entry per ticker, for episode re-entry. */
export async function lastEntryTimes(): Promise<Map<string, number>> {
  const rows = await sql<{ symbol: string; at: Date | string }>(
    "select symbol, max(entry_time) as at from paper_orders group by symbol",
  );
  return new Map(rows.map((row) => [row.symbol, ms(row.at) ?? 0]));
}

export async function isOpen(symbol: string): Promise<boolean> {
  const rows = await sql<{ n: number }>(
    "select 1 as n from paper_orders where symbol = $1 and status = 'open' limit 1",
    [symbol],
  );
  return rows.length > 0;
}

export async function listPaperOrders(): Promise<PaperOrder[]> {
  const rows = await sql<Row>(
    `select * from paper_orders
     order by case when status = 'open' then 0 else 1 end, entry_time desc
     limit 300`,
  );
  return rows.map(mapOrder);
}
