"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Loader2, RefreshCw } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { dollarsForConfidence } from "@/lib/sizing";
import { formatExactEt, formatDayEt } from "@/lib/time";
import { EquityChart } from "./equity-chart";
import { ResearchPanel } from "./research-panel";
import { TradeAlerts } from "./trade-alerts";
import { IndicatorCharts } from "./indicator-charts";
import { PriceChart } from "./price-chart";
import type { Candle, TradeSignal } from "@/lib/types";

type Action = "buy" | "sell" | "hold" | "avoid";

type LeaderRow = {
  symbol: string;
  name: string;
  sector: string;
  price: number | null;
  priceTime: number | null;
  changePct: number | null;
  action: Action;
  reasons: string[];
  newsStatus: "clear" | "adverse" | "quiet" | "unknown";
  headline: string | null;
  headlineTime: number | null;
  totalReturnPct: number;
  endingValue: number;
  tradeCount: number;
  winRate: number | null;
  openPnlPct: number | null;
  confidence?: number;
};

type Replay = {
  symbol: string;
  name: string;
  entryTime: number;
  entryPrice: number;
  exitTime: number | null;
  exitPrice: number | null;
  pnlPct: number | null;
  closed: boolean;
  tsi: number;
  stoch: number;
  rsi: number | null;
  confidence: number;
};

type Board = {
  rows: LeaderRow[];
  scannedAt: number;
  failed: number;
  universe: number;
  profitPct: number;
  stopPct: number | null;
  replays?: Replay[];
  strategy?: StrategyInfo;
};

type StrategyInfo = {
  id: string;
  label: string;
  summary: string;
  rules: string;
  signalBar: "in-progress" | "completed";
  targetPct: number;
  sizingText: string;
  source: string;
};

const LOADING_STRATEGY = "Loading the active strategy.";

type Trade = {
  entryTime: number;
  exitTime: number;
  entryPrice: number;
  exitPrice: number;
  pnlPct: number;
  pnl: number;
  closed: boolean;
  exitReason: "profit" | "stop" | "news" | "open";
};

type Detail = {
  company: { symbol: string; name: string; sector: string };
  quote: { price: number; time: number; changePct: number | null } | null;
  news: {
    status: "clear" | "adverse" | "quiet";
    headline: { title: string; publisher: string; time: number; link: string } | null;
    relevant: { title: string; publisher: string; time: number; link: string }[];
  };
  action: Action;
  reasons: string[];
  strategy?: StrategyInfo;
  thresholds: { rsi: number | null; tsi: number | null; stochK: number | null };
  totalReturnPct: number;
  endingValue: number;
  winRate: number | null;
  maxDrawdownPct: number;
  trades: Trade[];
  weekly: {
    time: number;
    close: number;
    rsi: number | null;
    tsi: number | null;
    tsiSignal: number | null;
    stochK: number | null;
    stochD: number | null;
  }[];
  monthly: Detail["weekly"];
  daily: Candle[];
};

type Filter = "all" | "buy" | "avoid" | "open";

type PaperOrder = {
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

type ExecutionTicket = {
  signalId: string;
  symbol: string;
  side: "buy" | "sell";
  quantity: string;
  orderType: "limit" | "market";
  limitPrice: string | null;
  timeInForce: "day" | "gtc";
  role: "entry" | "target" | "news";
  cancelSignalId: string | null;
};

type BookView = {
  orders: PaperOrder[];
  alerts: { id: number; at: number; kind: string; symbol: string | null; message: string; price: number | null }[];
  snapshots: { at: number; equity: number; cash: number; openCount: number }[];
  cash: number;
  equity: number;
  openCount: number;
  maxOpen: number;
  execution?: { live: false; orders: ExecutionTicket[]; afterFill: ExecutionTicket[] };
  strategy?: StrategyInfo;
};

function ticketLine(ticket: ExecutionTicket, when: string): string {
  const side = ticket.side === "buy" ? "Buy" : "Sell";
  const price = ticket.orderType === "limit" && ticket.limitPrice ? ` limit $${ticket.limitPrice}` : " market";
  const hold = ticket.timeInForce === "gtc" ? "good til canceled" : "day";
  const cancel = ticket.cancelSignalId ? ` Cancel ${ticket.cancelSignalId} first.` : "";
  return `${when}${side} ${ticket.quantity} ${ticket.symbol}${price}, ${hold}. ref ${ticket.signalId}.${cancel}`;
}

function OrderTickets({ book }: { book: BookView | null }) {
  const now = book?.execution?.orders ?? [];
  const later = book?.execution?.afterFill ?? [];
  if (now.length === 0 && later.length === 0) return null;
  return (
    <div className="mt-3 space-y-1 rounded-xl border border-[var(--triad-line)] bg-[var(--triad-wash)] px-3 py-2 text-xs text-[var(--triad-ink)]">
      <div className="uppercase tracking-[0.14em] text-[var(--triad-muted)]">Order ticket</div>
      {now.map((ticket) => (
        <p key={ticket.signalId}>{ticketLine(ticket, "")}</p>
      ))}
      {later.map((ticket) => (
        <p key={ticket.signalId}>{ticketLine(ticket, "After the buy fills: ")}</p>
      ))}
      <p className="text-[var(--triad-muted)]">Copy these fields unchanged. This site has not sent them.</p>
    </div>
  );
}

export function TradingDashboard() {
  const [board, setBoard] = useState<Board | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [selected, setSelected] = useState<string | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [book, setBook] = useState<BookView | null>(null);
  const [replays, setReplays] = useState<Replay[]>([]);
  const [showReplay, setShowReplay] = useState(true);
  const [universe, setUniverse] = useState<"all" | "sp500" | "qqq">("all");
  const runId = useRef(0);

  const loadBoard = useCallback(async () => {
    const id = ++runId.current;
    setLoading(true);
    setError(null);
    setReplays([]);
    try {
      const uniRes = await fetch("/api/universe", { cache: "no-store" });
      if (!uniRes.ok) throw new Error(`Universe failed (${uniRes.status})`);
      const uni = (await uniRes.json()) as { companies: { symbol: string }[] };
      const symbols = uni.companies.map((c) => c.symbol);
      const chunks: string[][] = [];
      for (let i = 0; i < symbols.length; i += 20) chunks.push(symbols.slice(i, i + 20));

      const rows: LeaderRow[] = [];
      let failed = 0;
      for (let i = 0; i < chunks.length; i += 2) {
        const group = chunks.slice(i, i + 2);
        const boards = await Promise.all(
          group.map(async (chunk) => {
            const q = new URLSearchParams({ symbols: chunk.join(",") });
            const res = await fetch(`/api/leaderboard?${q}`, { cache: "no-store" });
            if (!res.ok) throw new Error(`Leaderboard failed (${res.status})`);
            return (await res.json()) as Board;
          }),
        );
        const found: Replay[] = [];
        for (const part of boards) {
          rows.push(...part.rows);
          failed += part.failed;
          found.push(...(part.replays ?? []));
        }
        if (found.length) {
          setReplays((prev) => {
            const map = new Map(prev.map((trade) => [`${trade.symbol}-${trade.entryTime}`, trade]));
            for (const trade of found) map.set(`${trade.symbol}-${trade.entryTime}`, trade);
            return [...map.values()].sort((a, b) => b.entryTime - a.entryTime);
          });
        }
        if (runId.current !== id) return;
        setBoard({
          rows: [...rows].sort((a, b) => b.totalReturnPct - a.totalReturnPct),
          scannedAt: Date.now(),
          failed,
          universe: symbols.length,
          profitPct: 5,
          stopPct: null,
        });
        const posRes = await fetch("/api/positions", { cache: "no-store" });
        if (posRes.ok && runId.current === id) {
          setBook((await posRes.json()) as BookView);
        }
      }
      if (runId.current !== id) return;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load S&P prices");
    } finally {
      if (runId.current === id) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetch("/api/positions", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((body: BookView | null) => {
        if (body) setBook(body);
      })
      .catch(() => undefined);
    void loadBoard();
  }, [loadBoard]);

  useEffect(() => {
    const timer = setInterval(() => {
      void fetch("/api/positions", { cache: "no-store" })
        .then((res) => (res.ok ? res.json() : null))
        .then((body: BookView | null) => {
          if (body) setBook(body);
        })
        .catch(() => undefined);
    }, 5_000);
    return () => clearInterval(timer);
  }, []);

  const loadDetail = useCallback(
    async (symbol: string) => {
      setSelected(symbol);
      setDetailLoading(true);
      setDetailError(null);
      try {
        const q = new URLSearchParams({ symbol });
        const res = await fetch(`/api/company?${q}`, { cache: "no-store" });
        if (!res.ok) throw new Error(`Company lookup failed (${res.status})`);
        setDetail((await res.json()) as Detail);
      } catch (e) {
        setDetail(null);
        setDetailError(e instanceof Error ? e.message : "Could not load this company");
      } finally {
        setDetailLoading(false);
      }
    },
    [],
  );

  const rows = board?.rows ?? [];
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((row, index) => {
      if (!matchesUniverse(row.symbol, universe)) return false;
      if (filter === "buy" && row.action !== "buy") return false;
      if (filter === "avoid" && row.action !== "avoid") return false;
      if (filter === "open" && row.openPnlPct == null) return false;
      if (!q) return true;
      return (
        row.symbol.toLowerCase().includes(q) ||
        row.name.toLowerCase().includes(q) ||
        row.sector.toLowerCase().includes(q) ||
        String(index + 1) === q
      );
    });
  }, [rows, query, filter, universe]);

  const strategy = book?.strategy ?? board?.strategy ?? null;
  const buys = rows.filter((r) => r.action === "buy").length;
  const avoids = rows.filter((r) => r.action === "avoid").length;
  const best = rows[0];

  const chart = useMemo(() => {
    if (!detail) return null;
    const signals: TradeSignal[] = [];
    for (const trade of detail.trades) {
      signals.push({
        time: trade.entryTime,
        price: trade.entryPrice,
        side: "buy",
        score: 3,
        reasons: ["Historical relative low"],
        rsi: null,
        tsi: null,
        tsiSignal: null,
        stochK: null,
        stochD: null,
      });
      if (trade.closed) {
        signals.push({
          time: trade.exitTime,
          price: trade.exitPrice,
          side: "sell",
          score: 1,
          reasons: [trade.exitReason],
          rsi: null,
          tsi: null,
          tsiSignal: null,
          stochK: null,
          stochD: null,
        });
      }
    }
    return { candles: detail.daily, signals };
  }, [detail]);

  const equity = useMemo(() => {
    if (!detail) return null;
    let value = 1000;
    const points = [{ time: detail.daily[0]?.time ?? 0, value }];
    for (const trade of detail.trades) {
      value += trade.pnl;
      points.push({ time: trade.exitTime, value });
    }
    return points;
  }, [detail]);

  return (
    <div className="triad-shell">
      <header className="triad-hero">
        <div className="triad-hero-grid" aria-hidden />
        <div className="relative mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 pb-8 pt-10 sm:px-6 sm:pt-14">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="font-[family-name:var(--font-display)] text-5xl tracking-tight text-[var(--triad-ink)] sm:text-6xl">
                TRIAD
              </p>
              <p className="mt-2 max-w-2xl text-base text-[var(--triad-muted)] sm:text-lg">
                Paper money at real last-trade prices.{" "}
                {strategy ? `${strategy.summary} Size scales with that score, up to 62% of the book at 100. At most 10 positions. Sells at +${strategy.targetPct}%.` : LOADING_STRATEGY}{" "}
                <a href="#study" className="text-[var(--triad-ink)] underline decoration-[var(--triad-line)] underline-offset-4">
                  Ten-year study
                </a>
              </p>
            </div>
            <Button
              variant="outline"
              size="sm"
              className="border-[var(--triad-line)] bg-white/80"
              disabled={loading}
              onClick={() => void loadBoard()}
            >
              {loading ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />}
              Refresh quotes
            </Button>
          </div>
        </div>
      </header>

      <main className="relative mx-auto w-full max-w-6xl space-y-6 px-4 pb-16 sm:px-6">
        <div className="flex flex-wrap gap-2">
          {(
            [
              ["all", "All"],
              ["sp500", "S&P 500"],
              ["qqq", "Invesco QQQ"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setUniverse(id)}
              className={`rounded-full px-4 py-2 text-sm font-medium ${
                universe === id
                  ? "bg-[var(--triad-ink)] text-white"
                  : "border border-[var(--triad-line)] bg-white/80 text-[var(--triad-muted)]"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        <section className="rounded-2xl border border-[var(--triad-line)] bg-white/75 p-4 sm:p-5">
          <p className="text-sm text-[var(--triad-ink)]">
            The server sells at +5% from the fill. There is no stop-loss, and the page cannot change either rule.
          </p>
        </section>

        {error && (
          <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
            {error}
          </div>
        )}

        {loading && !board && (
          <div className="flex items-center gap-2 rounded-xl border border-[var(--triad-line)] bg-white/70 px-4 py-8 text-[var(--triad-muted)]">
            <Loader2 className="size-4 animate-spin" />
            Reading 10 years of daily prices for the S&amp;P 500, Invesco QQQ, and the Nasdaq Composite.
          </div>
        )}

        <PositionsBook
          book={book}
          quotes={board?.rows ?? []}
          include={(symbol) => matchesUniverse(symbol, universe)}
        />
        <ResearchPanel />
        <ReplayPanel
          strategy={strategy}
          replays={replays.filter((trade) => matchesUniverse(trade.symbol, universe))}
          open={showReplay}
          onToggle={() => setShowReplay((value) => !value)}
          loading={loading}
        />

        {board && (
          <>
            <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <Stat label="Universe" value={String(board.universe)} />
              <Stat label="Live buys" value={String(buys)} tone="up" />
              <Stat label="Blocked by news" value={String(avoids)} tone="down" />
              <Stat
                label="Best book"
                value={best ? `${best.symbol} ${best.totalReturnPct >= 0 ? "+" : ""}${best.totalReturnPct.toFixed(1)}%` : "—"}
                tone={best && best.totalReturnPct >= 0 ? "up" : "down"}
              />
            </section>
            <p className="text-xs text-[var(--triad-muted)]">
              {loading
                ? `Pricing ${board.rows.length} of ${board.universe} from Yahoo Finance…`
                : `Quotes as of the exchange last-trade time. ${board.failed > 0 ? `${board.failed} names did not return a history. ` : ""}Scanned ${formatExactEt(board.scannedAt)}.`}
            </p>

            <section className="rounded-2xl border border-[var(--triad-line)] bg-white/80 p-4 sm:p-5">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
                <h2 className="font-[family-name:var(--font-display)] text-xl text-[var(--triad-ink)]">
                  Strategy leaderboard
                </h2>
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search name, ticker, sector"
                  className="h-9 w-full rounded-lg border border-[var(--triad-line)] bg-white px-3 text-sm outline-none focus:ring-2 focus:ring-[var(--triad-buy)]/30 sm:w-64"
                />
              </div>
              <div className="mb-3 flex flex-wrap gap-2">
                {(
                  [
                    ["all", "All names"],
                    ["buy", "Buys"],
                    ["avoid", "News blocks"],
                    ["open", "Open positions"],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setFilter(id)}
                    className={`rounded-full px-3 py-1 text-xs ${
                      filter === id
                        ? "bg-[var(--triad-ink)] text-white"
                        : "bg-[var(--triad-wash)] text-[var(--triad-muted)]"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <div className="max-h-[520px] overflow-auto">
                <table className="w-full min-w-[760px] text-left text-sm">
                  <thead className="sticky top-0 bg-white text-[11px] uppercase tracking-wider text-[var(--triad-muted)]">
                    <tr className="border-b border-[var(--triad-line)]">
                      <th className="py-2 pr-3 font-medium">#</th>
                      <th className="py-2 pr-3 font-medium">Company</th>
                      <th className="py-2 pr-3 font-medium">Last trade</th>
                      <th className="py-2 pr-3 font-medium">Action</th>
                      <th className="py-2 pr-3 font-medium">News</th>
                      <th className="py-2 pr-3 font-medium">Confidence</th>
                      <th className="py-2 font-medium">Open</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visible.map((row) => {
                      const rank = rows.findIndex((r) => r.symbol === row.symbol) + 1;
                      return (
                        <tr
                          key={row.symbol}
                          onClick={() => void loadDetail(row.symbol)}
                          className={`cursor-pointer border-b border-[var(--triad-line)]/70 hover:bg-[var(--triad-wash)] ${
                            selected === row.symbol ? "bg-[var(--triad-wash)]" : ""
                          }`}
                        >
                          <td className="py-2.5 pr-3 font-mono text-xs">{rank}</td>
                          <td className="py-2.5 pr-3">
                            <div className="font-medium text-[var(--triad-ink)]">{row.symbol}</div>
                            <div className="text-xs text-[var(--triad-muted)]">{row.name}</div>
                          </td>
                          <td className="py-2.5 pr-3">
                            <div className="font-mono">
                              {row.price == null ? "—" : `$${row.price.toFixed(2)}`}
                            </div>
                            <div className="text-[11px] text-[var(--triad-muted)]">
                              {row.priceTime ? formatExactEt(row.priceTime) : "—"}
                            </div>
                          </td>
                          <td className="py-2.5 pr-3">
                            <ActionBadge action={row.action} />
                          </td>
                          <td className="max-w-[220px] py-2.5 pr-3 text-xs text-[var(--triad-muted)]">
                            {row.headline ? (
                              <>
                                {row.headline}
                                {row.headlineTime ? ` · ${formatExactEt(row.headlineTime)}` : ""}
                              </>
                            ) : (
                              "No headline in the last 16 hours"
                            )}
                          </td>
                          <td className="py-2.5 pr-3 font-mono">
                            {row.confidence ?? 0}/100
                          </td>
                          <td className="py-2.5 font-mono text-xs">
                            {row.openPnlPct == null
                              ? "—"
                              : `${row.openPnlPct >= 0 ? "+" : ""}${row.openPnlPct.toFixed(1)}%`}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                {!visible.length && (
                  <p className="py-8 text-center text-sm text-[var(--triad-muted)]">
                    No names match that filter.
                  </p>
                )}
              </div>
            </section>
          </>
        )}

        {detailLoading && (
          <div className="flex items-center gap-2 text-sm text-[var(--triad-muted)]">
            <Loader2 className="size-4 animate-spin" />
            Loading hourly fills and headlines…
          </div>
        )}
        {detailError && (
          <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
            {detailError}
          </div>
        )}

        {detail && chart && equity && (
          <section className="space-y-4">
            <div className="rounded-2xl border border-[var(--triad-line)] bg-white/80 p-4 sm:p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="font-[family-name:var(--font-display)] text-2xl text-[var(--triad-ink)]">
                    {detail.company.name}
                  </h2>
                  <p className="text-sm text-[var(--triad-muted)]">
                    {detail.company.symbol} · {detail.company.sector}
                  </p>
                </div>
                <div className="text-right">
                  <div className="font-[family-name:var(--font-display)] text-3xl text-[var(--triad-ink)]">
                    ${detail.quote ? detail.quote.price.toFixed(2) : "—"}
                  </div>
                  <div className="text-xs text-[var(--triad-muted)]">
                    {detail.quote ? formatExactEt(detail.quote.time) : "No live quote"}
                    {detail.quote?.changePct != null
                      ? ` · ${detail.quote.changePct >= 0 ? "+" : ""}${detail.quote.changePct.toFixed(2)}% session`
                      : ""}
                  </div>
                </div>
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <ActionBadge action={detail.action} />
                <Badge variant="outline" className="border-[var(--triad-line)]">
                  Study {detail.totalReturnPct >= 0 ? "+" : ""}
                  {detail.totalReturnPct.toFixed(1)}%
                </Badge>
              </div>
              <ul className="mt-3 space-y-1 text-sm text-[var(--triad-muted)]">
                {detail.reasons.map((reason) => (
                  <li key={reason}>{reason}</li>
                ))}
              </ul>
            </div>

            <div className="rounded-2xl border border-[var(--triad-line)] bg-white/80 p-4 sm:p-5">
              <h3 className="mb-2 font-[family-name:var(--font-display)] text-xl">Price and fills</h3>
              <PriceChart candles={chart.candles} signals={[]} />
            </div>

            {detail.strategy && (
              <p className="text-xs text-[var(--triad-muted)]">
                {detail.strategy.id.startsWith("monthly") ? "Monthly" : "Weekly"} indicators, matching {detail.strategy.label}.
              </p>
            )}
            <IndicatorCharts
              series={detail.strategy?.id.startsWith("monthly") ? detail.monthly : detail.weekly}
              params={{
                rsiPeriod: 14,
                rsiOversold: detail.thresholds.rsi ?? 30,
                rsiOverbought: 70,
                tsiLong: 25,
                tsiShort: 13,
                tsiSignalPeriod: 7,
                stochRsiPeriod: 14,
                stochKPeriod: 3,
                stochDPeriod: 3,
                stochOversold: detail.thresholds.stochK ?? 20,
                stochOverbought: 80,
                minConfluence: 3,
              }}
            />

            <div className="grid gap-4 lg:grid-cols-2">
              <div className="rounded-2xl border border-[var(--triad-line)] bg-white/80 p-4 sm:p-5">
                <h3 className="mb-2 font-[family-name:var(--font-display)] text-xl">Study equity</h3>
                <p className="mb-2 text-xs text-[var(--triad-muted)]">
                  Historical study only. Live buys and sells are in Positions.
                </p>
                <EquityChart
                  equity={equity.map((p) => p.value)}
                  times={equity.map((p) => p.time)}
                />
              </div>
              <div className="rounded-2xl border border-[var(--triad-line)] bg-white/80 p-4 sm:p-5">
                <h3 className="mb-2 font-[family-name:var(--font-display)] text-xl">Headlines</h3>
                {detail.news.relevant.length === 0 && (
                  <p className="text-sm text-[var(--triad-muted)]">
                    No company headline in the last 16 hours.
                  </p>
                )}
                <ul className="space-y-3">
                  {detail.news.relevant.map((item) => (
                    <li key={`${item.time}-${item.title}`} className="text-sm">
                      <a
                        href={item.link.startsWith("https://") ? item.link : undefined}
                        className="text-[var(--triad-ink)] underline-offset-2 hover:underline"
                        target="_blank"
                        rel="noreferrer"
                      >
                        {item.title}
                      </a>
                      <div className="text-xs text-[var(--triad-muted)]">
                        {item.publisher} · {formatExactEt(item.time)}
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            </div>

            <Tabs defaultValue="trades" className="rounded-2xl border border-[var(--triad-line)] bg-white/80 p-4 sm:p-5">
              <TabsList className="mb-4 bg-[var(--triad-wash)]">
                <TabsTrigger value="trades">This name</TabsTrigger>
                <TabsTrigger value="rules">Rules</TabsTrigger>
              </TabsList>
              <TabsContent value="trades">
                <NameOrders
                  orders={(book?.orders ?? []).filter((order) => order.symbol === detail.company.symbol)}
                  quote={board?.rows.find((row) => row.symbol === detail.company.symbol)}
                />
              </TabsContent>
              <TabsContent value="rules" className="space-y-3 text-sm leading-relaxed text-[var(--triad-muted)]">
                <p>
                  <strong className="text-[var(--triad-ink)]">True Strength Index</strong> is William Blau&apos;s double-smoothed momentum, not a trend-strength score. It uses 25 and 13, with a 7-period signal, and keeps its sign. RSI and Stoch RSI are the standard 14-period studies.
                </p>
                <p>
                  <strong className="text-[var(--triad-ink)]">{detail.strategy?.label ?? "Active strategy"}.</strong>{" "}
                  {detail.strategy ? `${detail.strategy.rules} ${detail.strategy.sizingText}` : LOADING_STRATEGY} A damaging headline from the last 16 hours blocks the buy. At most 10 positions stay open. A live buy fills at the exchange last trade.
                </p>
                <p>
                  The position is sold at the live price once it is up 5% from the fill, or immediately if a fresh damaging headline appears. Entry and exit times are that quote&apos;s timestamp, never a date after the trade. Paper only — not a brokerage order and not financial advice.
                </p>
                <p className="text-xs">
                  Latest {detail.strategy?.id.startsWith("monthly") ? "monthly" : "weekly"} close on this chart:{" "}
                  {(() => {
                    const series = detail.strategy?.id.startsWith("monthly") ? detail.monthly : detail.weekly;
                    return series.at(-1) ? formatDayEt(series.at(-1)!.time) : "—";
                  })()}
                  . Lots opened under an earlier rule keep that rule&apos;s +5% target; the new rule only decides new buys.
                </p>
              </TabsContent>
            </Tabs>
          </section>
        )}
      </main>
    </div>
  );
}

function Stat({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone?: "up" | "down";
}) {
  return (
    <div className="rounded-2xl border border-[var(--triad-line)] bg-white/80 p-4">
      <div className="text-xs uppercase tracking-[0.12em] text-[var(--triad-muted)]">{label}</div>
      <div
        className={`mt-2 font-[family-name:var(--font-display)] text-3xl ${
          tone === "up" ? "text-[#0f766e]" : tone === "down" ? "text-[#c2410c]" : "text-[var(--triad-ink)]"
        }`}
      >
        {value}
      </div>
    </div>
  );
}

function ActionBadge({ action }: { action: Action }) {
  const cls =
    action === "buy"
      ? "bg-[#0f766e] text-white"
      : action === "sell"
        ? "bg-[#c2410c] text-white"
        : action === "avoid"
          ? "bg-[#b45309] text-white"
          : "bg-[var(--triad-wash)] text-[var(--triad-ink)]";
  return (
    <span className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium uppercase ${cls}`}>
      {action}
    </span>
  );
}

function replayCurve(trades: Replay[]): { equity: number[]; times: number[] } {
  const events: { time: number; kind: "in" | "out"; trade: Replay }[] = [];
  for (const trade of trades) {
    events.push({ time: trade.entryTime, kind: "in", trade });
    if (trade.closed && trade.exitTime != null && trade.pnlPct != null) {
      events.push({ time: trade.exitTime, kind: "out", trade });
    }
  }
  events.sort((a, b) => a.time - b.time || (a.kind === "out" ? -1 : 1));
  let cash = 10000;
  const open = new Map<string, number>();
  const equity = [10000];
  const times = [events[0]?.time ?? trades[0]?.entryTime ?? 0];
  const invested = () => [...open.values()].reduce((sum, stake) => sum + stake, 0);
  for (const event of events) {
    const key = `${event.trade.symbol}-${event.trade.entryTime}`;
    if (event.kind === "in") {
      if (open.has(key) || open.size >= 10) continue;
      const spend = dollarsForConfidence(event.trade.confidence, cash + invested(), cash);
      if (spend <= 0) continue;
      cash -= spend;
      open.set(key, spend);
    } else {
      const stake = open.get(key);
      if (stake == null) continue;
      cash += stake * (1 + (event.trade.pnlPct ?? 0) / 100);
      open.delete(key);
    }
    equity.push(cash + invested());
    times.push(event.time);
  }
  return { equity, times };
}

function ReplayPanel({
  strategy,
  replays,
  open,
  onToggle,
  loading,
}: {
  strategy: StrategyInfo | null;
  replays: Replay[];
  open: boolean;
  onToggle: () => void;
  loading: boolean;
}) {
  const recent = replays.slice(0, 10);
  const curve = replayCurve(replays);
  const closed = replays.filter((trade) => trade.closed);
  const wins = closed.filter((trade) => (trade.pnlPct ?? 0) > 0).length;
  return (
    <section className="rounded-2xl border border-[var(--triad-line)] bg-white/85 p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-[family-name:var(--font-display)] text-2xl text-[var(--triad-ink)]">
            Historical replay
          </h2>
          <p className="mt-1 max-w-3xl text-sm text-[var(--triad-muted)]">
            {strategy
              ? `Past signals from ${strategy.label}, one per signal run, read from finished bars and filled at the next session's open.`
              : LOADING_STRATEGY}{" "}
            This is not the live account. Each taken signal is sized like a live buy, about 12% of the book at 78 and 62% at 100, sold at +5%, with at most 10 open at once.
          </p>
        </div>
        <button
          type="button"
          onClick={onToggle}
          className="rounded-full bg-[var(--triad-ink)] px-3 py-1.5 text-xs text-white"
        >
          {open ? "Hide sample signals" : "View sample historical signals"}
        </button>
      </div>
      {open && (
        <div className="mt-4 space-y-4">
          {replays.length === 0 ? (
            <p className="text-sm text-[var(--triad-muted)]">
              {loading
                ? "Historical signals appear as each batch of prices loads."
                : "No past bar in the loaded names met the active rule."}
            </p>
          ) : (
            <>
              <p className="text-xs text-[var(--triad-muted)]">
                {replays.length} past signals loaded · {closed.length} reached +5% · {closed.length ? `${((wins / closed.length) * 100).toFixed(0)}% of those exits` : "none closed yet"}
              </p>
              <EquityChart equity={curve.equity} times={curve.times} />
              <div className="overflow-x-auto">
                <table className="w-full min-w-[720px] text-left text-sm">
                  <thead className="text-[11px] uppercase tracking-wider text-[var(--triad-muted)]">
                    <tr className="border-b border-[var(--triad-line)]">
                      <th className="py-2 pr-3 font-medium">Name</th>
                      <th className="py-2 pr-3 font-medium">Bought</th>
                      <th className="py-2 pr-3 font-medium">Sold</th>
                      <th className="py-2 pr-3 font-medium">Result</th>
                      <th className="py-2 pr-3 font-medium">TSI</th>
                      <th className="py-2 font-medium">Stoch</th>
                    </tr>
                  </thead>
                  <tbody>
                    {recent.map((trade) => (
                      <tr key={`${trade.symbol}-${trade.entryTime}`} className="border-b border-[var(--triad-line)]/70">
                        <td className="py-2.5 pr-3">
                          <div className="font-medium text-[var(--triad-ink)]">{trade.symbol}</div>
                          <div className="text-xs text-[var(--triad-muted)]">{trade.name}</div>
                        </td>
                        <td className="py-2.5 pr-3">
                          <div className="font-mono">${trade.entryPrice.toFixed(2)}</div>
                          <div className="text-[11px] text-[var(--triad-muted)]">{formatExactEt(trade.entryTime)}</div>
                        </td>
                        <td className="py-2.5 pr-3">
                          <div className="font-mono">
                            {trade.exitPrice == null ? "Open" : `$${trade.exitPrice.toFixed(2)}`}
                          </div>
                          <div className="text-[11px] text-[var(--triad-muted)]">
                            {trade.exitTime ? formatExactEt(trade.exitTime) : "Not at +5% yet"}
                          </div>
                        </td>
                        <td className={`py-2.5 pr-3 font-mono ${ (trade.pnlPct ?? 0) >= 0 ? "text-[#0f766e]" : "text-[#c2410c]"}`}>
                          {trade.pnlPct == null ? "—" : `${trade.pnlPct >= 0 ? "+" : ""}${trade.pnlPct.toFixed(1)}%`}
                          <div className="text-[11px] text-[var(--triad-muted)]">{trade.confidence}/100</div>
                        </td>
                        <td className="py-2.5 pr-3 font-mono">{trade.tsi.toFixed(1)}</td>
                        <td className="py-2.5 font-mono">{trade.stoch.toFixed(1)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}
    </section>
  );
}

function matchesUniverse(symbol: string, universe: "all" | "sp500" | "qqq") {
  if (universe === "qqq") return symbol === "QQQ";
  if (universe === "sp500") return symbol !== "QQQ" && symbol !== "^IXIC";
  return true;
}

function PositionsBook({
  book,
  quotes,
  include,
}: {
  book: BookView | null;
  quotes: LeaderRow[];
  include: (symbol: string) => boolean;
}) {
  const orders = book?.orders ?? [];
  const openAll = orders.filter((order) => order.status === "open");
  const open = openAll.filter((order) => include(order.symbol));
  const closed = orders.filter((order) => order.status === "closed" && include(order.symbol));
  const snaps = book?.snapshots ?? [];
  const openMarket = openAll.reduce((sum, order) => {
    const quote = quotes.find((row) => row.symbol === order.symbol);
    const quoteFresh = quote?.price != null && (quote.priceTime ?? 0) >= (order.lastPriceTime ?? 0);
    const price = quoteFresh ? quote!.price! : (order.lastPrice ?? order.entryPrice);
    return sum + order.shares * price;
  }, 0);
  const cash = book?.cash ?? 10000;
  const equityNow = book ? cash + openMarket : 10000;
  const unrealized = openAll.reduce((sum, order) => {
    const quote = quotes.find((row) => row.symbol === order.symbol);
    const quoteFresh = quote?.price != null && (quote.priceTime ?? 0) >= (order.lastPriceTime ?? 0);
    const price = quoteFresh ? quote!.price! : (order.lastPrice ?? order.entryPrice);
    return sum + (price - order.entryPrice) * order.shares;
  }, 0);
  const liveAt = openAll.reduce<number | null>((latest, order) => {
    const quote = quotes.find((row) => row.symbol === order.symbol);
    const quoteFresh = quote?.priceTime != null && quote.priceTime >= (order.lastPriceTime ?? 0);
    const stamp = quoteFresh ? quote!.priceTime! : (order.lastPriceTime ?? order.entryTime);
    if (latest == null || stamp > latest) return stamp;
    return latest;
  }, null);
  const chart = snaps.map((snap) => ({ at: snap.at, equity: snap.equity }));
  if (
    liveAt != null &&
    (chart.length === 0 ||
      chart[chart.length - 1].at !== liveAt ||
      Math.abs(chart[chart.length - 1].equity - equityNow) >= 0.01)
  ) {
    chart.push({ at: liveAt, equity: equityNow });
  }
  return (
    <section className="space-y-4">
      <div className="rounded-2xl border border-[var(--triad-line)] bg-white/85 p-4 sm:p-5">
        <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
          <div>
            <div className="text-xs uppercase tracking-[0.14em] text-[var(--triad-muted)]">Portfolio</div>
            <div className="font-[family-name:var(--font-display)] text-4xl text-[var(--triad-ink)]">
              ${equityNow.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </div>
            <p className="text-xs text-[var(--triad-muted)]">
              Cash ${cash.toLocaleString(undefined, { maximumFractionDigits: 2 })} · open positions ${openMarket.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} · unrealized {unrealized >= 0 ? "+" : ""}${unrealized.toFixed(2)} · {book?.openCount ?? 0}/{book?.maxOpen ?? 10} slots
              {liveAt != null ? ` · last trade ${formatExactEt(liveAt)}` : ""}
            </p>
            <p className="mt-1 text-xs text-[var(--triad-muted)]">
              This is the public book. It rechecks open prices about every 15 seconds and follows the exchange last trade. A new buy is checked about every 10 minutes. A sale is checked about every 15 seconds. The page then alerts within a few seconds. Each new fill is also saved as an exact order ticket. This site does not send that ticket to a brokerage.
            </p>
            <TradeAlerts alerts={book?.alerts ?? []} loaded={book != null} />
            <OrderTickets book={book} />
          </div>
        </div>
        {chart.length > 0 ? (
          <EquityChart
            equity={chart.map((point) => point.equity)}
            times={chart.map((point) => point.at)}
          />
        ) : (
          <p className="py-8 text-sm text-[var(--triad-muted)]">
            The line starts at the first fill, then follows the last trade while the position is open.
          </p>
        )}
      </div>
    <div className="rounded-2xl border border-[var(--triad-line)] bg-white/85 p-4 sm:p-5">
      <h2 className="font-[family-name:var(--font-display)] text-2xl text-[var(--triad-ink)]">
        Positions
      </h2>
      <p className="mt-1 max-w-3xl text-sm text-[var(--triad-muted)]">
        Active strategy: {book?.strategy ? `${book.strategy.label}. ${book.strategy.summary}` : LOADING_STRATEGY} A 78 uses about 12% of the book. A 100 uses 62%. Open positions are capped at 10. Each lot shows the rule that opened it and keeps that rule&apos;s target.
      </p>
      <Tabs defaultValue="open" className="mt-4">
        <TabsList className="bg-[var(--triad-wash)]">
          <TabsTrigger value="open">Open ({open.length})</TabsTrigger>
          <TabsTrigger value="closed">Completed ({closed.length})</TabsTrigger>
          <TabsTrigger value="alerts">Alerts ({book?.alerts.length ?? 0})</TabsTrigger>
        </TabsList>
        <TabsContent value="open" className="mt-4">
          {open.length === 0 ? (
            <p className="py-6 text-sm text-[var(--triad-muted)]">
              No open paper buys. Nothing in the S&amp;P 500, Invesco QQQ, or the Nasdaq Composite meets the active rule right now, or the open slots are already full.
            </p>
          ) : (
            <div className="grid gap-3">
              {open.map((order) => (
                <OpenCard
                  key={order.id}
                  order={order}
                  quote={quotes.find((row) => row.symbol === order.symbol)}
                />
              ))}
            </div>
          )}
        </TabsContent>
        <TabsContent value="closed" className="mt-4">
          {closed.length === 0 ? (
            <p className="py-6 text-sm text-[var(--triad-muted)]">
              No completed paper orders yet. A lot is sold at the live price once it is up the profit target, or if a fresh damaging headline hits.
            </p>
          ) : (
            <div className="grid gap-3">
              {closed.map((order) => (
                <ClosedCard key={order.id} order={order} />
              ))}
            </div>
          )}
        </TabsContent>
        <TabsContent value="alerts" className="mt-4">
          {(book?.alerts.length ?? 0) === 0 ? (
            <p className="py-6 text-sm text-[var(--triad-muted)]">
              Alerts show up when a lot is bought, sold, blocked by a headline, or skipped because 10 positions are already open.
            </p>
          ) : (
            <ul className="space-y-2">
              {book?.alerts.filter((alert) => !alert.symbol || include(alert.symbol)).map((alert) => (
                <li key={alert.id} className="rounded-lg bg-[var(--triad-wash)] px-3 py-2 text-sm">
                  <div className="text-[11px] uppercase tracking-wider text-[var(--triad-muted)]">
                    {alert.kind} · {formatExactEt(alert.at)}
                  </div>
                  <div className="text-[var(--triad-ink)]">{alert.message}</div>
                </li>
              ))}
            </ul>
          )}
        </TabsContent>
      </Tabs>
    </div>
    </section>
  );
}

function OpenCard({ order, quote }: { order: PaperOrder; quote?: LeaderRow }) {
  const now = quote?.price ?? order.lastPrice;
  const nowTime = quote?.priceTime ?? order.lastPriceTime;
  const pnl = now == null ? null : (now / order.entryPrice - 1) * 100;
  return (
    <article className="rounded-xl border border-[var(--triad-line)] p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="text-xs uppercase tracking-[0.14em] text-[var(--triad-muted)]">
            {order.symbol} · {order.name}
          </div>
          <div className="mt-1 font-[family-name:var(--font-display)] text-3xl text-[var(--triad-ink)]">
            Bought at ${order.entryPrice.toFixed(2)}
          </div>
          <div className="text-xs text-[var(--triad-muted)]">{formatExactEt(order.entryTime)}</div>
          <StrategyTag order={order} />
          <div className="mt-1 font-mono text-xs text-[var(--triad-muted)]">
            {order.shares.toFixed(2)} shares · ${(order.shares * order.entryPrice).toFixed(0)} of the book
          </div>
        </div>
        <div className="text-right">
          <div className="text-xs uppercase tracking-[0.14em] text-[var(--triad-muted)]">Now</div>
          <div className="font-[family-name:var(--font-display)] text-3xl text-[var(--triad-ink)]">
            {now == null ? "…" : `$${now.toFixed(2)}`}
          </div>
          <div className={`font-mono text-sm ${pnl != null && pnl >= 0 ? "text-[#0f766e]" : "text-[#c2410c]"}`}>
            {pnl == null ? "Waiting for the quote" : `${pnl >= 0 ? "+" : ""}${pnl.toFixed(2)}%`}
            {nowTime ? ` · ${formatExactEt(nowTime)}` : ""}
          </div>
        </div>
      </div>
      <div className="mt-3">
        <div className="mb-1 flex justify-between text-[11px] uppercase tracking-wider text-[var(--triad-muted)]">
          <span>Confidence</span>
          <span>{order.confidence ?? "—"}/100</span>
        </div>
        <div className="h-1.5 overflow-hidden rounded-full bg-[var(--triad-wash)]">
          <div
            className="h-full bg-[#0f766e]"
            style={{ width: `${Math.max(0, Math.min(100, order.confidence ?? 0))}%` }}
          />
        </div>
      </div>
      <p className="mt-3 text-sm text-[var(--triad-ink)]">{order.reason}</p>
      <p className="mt-2 font-mono text-xs text-[var(--triad-muted)]">
        At the buy: RSI {fmt(order.entryRsi)} · True Strength Index {fmt(order.entryTsi)} · Stoch RSI {fmt(order.entryStoch)}
      </p>
      {order.headline && (
        <p className="mt-2 text-xs text-[var(--triad-muted)]">Headline: {order.headline}</p>
      )}
    </article>
  );
}

function ClosedCard({ order }: { order: PaperOrder }) {
  const pnl =
    order.exitPrice == null ? null : (order.exitPrice / order.entryPrice - 1) * 100;
  const dollars =
    order.exitPrice == null ? null : (order.exitPrice - order.entryPrice) * order.shares;
  return (
    <article className="rounded-xl border border-[var(--triad-line)] p-4">
      <div className="text-xs uppercase tracking-[0.14em] text-[var(--triad-muted)]">
        {order.symbol} · {order.exitReason}
      </div>
      <StrategyTag order={order} />
      <div className="mt-2 grid gap-3 sm:grid-cols-2">
        <div>
          <div className="text-xs text-[var(--triad-muted)]">Bought</div>
          <div className="font-[family-name:var(--font-display)] text-3xl text-[var(--triad-ink)]">
            ${order.entryPrice.toFixed(2)}
          </div>
          <div className="text-xs text-[var(--triad-muted)]">{formatExactEt(order.entryTime)}</div>
          <div className="mt-1 font-mono text-xs text-[var(--triad-muted)]">
            {order.shares.toFixed(2)} shares · ${(order.shares * order.entryPrice).toFixed(0)}
          </div>
        </div>
        <div>
          <div className="text-xs text-[var(--triad-muted)]">Sold</div>
          <div className="font-[family-name:var(--font-display)] text-3xl text-[var(--triad-ink)]">
            {order.exitPrice == null ? "—" : `$${order.exitPrice.toFixed(2)}`}
          </div>
          <div className="text-xs text-[var(--triad-muted)]">
            {order.exitTime ? formatExactEt(order.exitTime) : ""}
          </div>
        </div>
      </div>
      <p className={`mt-3 font-mono text-sm ${pnl != null && pnl >= 0 ? "text-[#0f766e]" : "text-[#c2410c]"}`}>
        {pnl == null ? "" : `${pnl >= 0 ? "+" : ""}${pnl.toFixed(2)}%`}
        {dollars == null ? "" : ` · ${dollars >= 0 ? "+" : ""}$${dollars.toFixed(2)} on this lot`}
      </p>
      <p className="mt-2 text-sm text-[var(--triad-muted)]">{order.reason}</p>
      <p className="mt-2 font-mono text-xs text-[var(--triad-muted)]">
        At the buy: RSI {fmt(order.entryRsi)} · True Strength Index {fmt(order.entryTsi)} · Stoch RSI {fmt(order.entryStoch)}
      </p>
    </article>
  );
}

function NameOrders({
  orders,
  quote,
}: {
  orders: PaperOrder[];
  quote?: LeaderRow;
}) {
  if (!orders.length) {
    return (
      <p className="py-6 text-sm text-[var(--triad-muted)]">
        This name has no live paper order. Buys show up in Positions when the active rule fires.
      </p>
    );
  }
  const open = orders.filter((order) => order.status === "open");
  const closed = orders.filter((order) => order.status === "closed");
  return (
    <div className="space-y-3">
      {open.map((order) => (
        <OpenCard key={order.id} order={order} quote={quote} />
      ))}
      {closed.map((order) => (
        <ClosedCard key={order.id} order={order} />
      ))}
    </div>
  );
}

function StrategyTag({ order }: { order: PaperOrder }) {
  return (
    <span className="mt-1 inline-flex rounded-full bg-[var(--triad-wash)] px-2 py-0.5 text-[11px] text-[var(--triad-muted)]">
      Opened under {order.strategyLabel ?? "an earlier rule"}
    </span>
  );
}

function fmt(value: number | null) {
  return value == null ? "—" : value.toFixed(1);
}
