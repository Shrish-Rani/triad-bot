import { sql } from "./db";

export type ExecutionTicket = {
  signalId: string;
  paperOrderId: number;
  symbol: string;
  side: "buy" | "sell";
  quantity: string;
  orderType: "limit" | "market";
  limitPrice: string | null;
  timeInForce: "day" | "gtc";
  dependsOn: string | null;
  role: "entry" | "target" | "news";
  cancelSignalId: string | null;
  createdAt: string;
};

export function cents(price: number): string {
  return (Math.round(price * 100) / 100).toFixed(2);
}

export function shareQty(shares: number): string {
  return (Math.round(shares * 1_000_000) / 1_000_000).toFixed(6);
}

/** +5% from the fill, in cents. */
export function targetLimit(fillPrice: number): string {
  return cents(fillPrice * 1.05);
}

export function entrySignalId(orderId: number): string {
  return `triad-entry-${orderId}`;
}

export function targetSignalId(orderId: number): string {
  return `triad-target-${orderId}`;
}

export function newsSignalId(orderId: number): string {
  return `triad-news-${orderId}`;
}

export function buildEntryTickets(input: {
  orderId: number;
  symbol: string;
  shares: number;
  price: number;
  createdAt: string;
}): ExecutionTicket[] {
  const entryId = entrySignalId(input.orderId);
  const quantity = shareQty(input.shares);
  return [
    {
      signalId: entryId,
      paperOrderId: input.orderId,
      symbol: input.symbol,
      side: "buy",
      quantity,
      orderType: "limit",
      limitPrice: cents(input.price),
      timeInForce: "day",
      dependsOn: null,
      role: "entry",
      cancelSignalId: null,
      createdAt: input.createdAt,
    },
    {
      signalId: targetSignalId(input.orderId),
      paperOrderId: input.orderId,
      symbol: input.symbol,
      side: "sell",
      quantity,
      orderType: "limit",
      limitPrice: targetLimit(input.price),
      timeInForce: "gtc",
      dependsOn: entryId,
      role: "target",
      cancelSignalId: null,
      createdAt: input.createdAt,
    },
  ];
}

export function buildNewsTicket(input: {
  orderId: number;
  symbol: string;
  shares: number;
  createdAt: string;
}): ExecutionTicket {
  return {
    signalId: newsSignalId(input.orderId),
    paperOrderId: input.orderId,
    symbol: input.symbol,
    side: "sell",
    quantity: shareQty(input.shares),
    orderType: "market",
    limitPrice: null,
    timeInForce: "day",
    dependsOn: null,
    role: "news",
    cancelSignalId: targetSignalId(input.orderId),
    createdAt: input.createdAt,
  };
}

type ExecutionRow = {
  signal_id: string;
  paper_order_id: number;
  symbol: string;
  side: string;
  quantity: string;
  order_type: string;
  limit_price: string | null;
  time_in_force: string;
  depends_on: string | null;
  role: string;
  cancel_signal_id: string | null;
  created_at: Date | string;
};

function mapTicket(row: ExecutionRow): ExecutionTicket {
  const created = row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at);
  return {
    signalId: row.signal_id,
    paperOrderId: Number(row.paper_order_id),
    symbol: row.symbol,
    side: row.side === "sell" ? "sell" : "buy",
    quantity: row.quantity,
    orderType: row.order_type === "market" ? "market" : "limit",
    limitPrice: row.limit_price,
    timeInForce: row.time_in_force === "gtc" ? "gtc" : "day",
    dependsOn: row.depends_on,
    role: row.role === "target" || row.role === "news" ? row.role : "entry",
    cancelSignalId: row.cancel_signal_id,
    createdAt: created,
  };
}

export async function saveTickets(tickets: ExecutionTicket[]) {
  for (const ticket of tickets) {
    await sql(
      `insert into execution_orders (
         signal_id, paper_order_id, symbol, side, quantity, order_type,
         limit_price, time_in_force, depends_on, role, cancel_signal_id, created_at
       ) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
       on conflict (signal_id) do nothing`,
      [
        ticket.signalId,
        ticket.paperOrderId,
        ticket.symbol,
        ticket.side,
        ticket.quantity,
        ticket.orderType,
        ticket.limitPrice,
        ticket.timeInForce,
        ticket.dependsOn,
        ticket.role,
        ticket.cancelSignalId,
        ticket.createdAt,
      ],
    );
  }
}

export async function supersedeTarget(orderId: number) {
  await sql(
    `update execution_orders set status = 'superseded'
     where signal_id = $1 and status = 'pending'`,
    [targetSignalId(orderId)],
  );
}

export type ExecutionFeed = {
  live: false;
  orders: ExecutionTicket[];
  afterFill: ExecutionTicket[];
};

export async function executionFeed(): Promise<ExecutionFeed> {
  const rows = await sql<ExecutionRow>(
    `select signal_id, paper_order_id, symbol, side, quantity, order_type, limit_price,
            time_in_force, depends_on, role, cancel_signal_id, created_at
     from execution_orders
     where status = 'pending'
     order by created_at asc, signal_id asc`,
  );
  const tickets = rows.map(mapTicket);
  return {
    live: false,
    orders: tickets.filter((ticket) => ticket.role !== "target"),
    afterFill: tickets.filter((ticket) => ticket.role === "target"),
  };
}
