"use client";

import { useCallback, useEffect, useMemo, useState, useTransition } from "react";
import { Activity, ArrowDownRight, ArrowUpRight, Loader2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Slider } from "@/components/ui/slider";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { SYMBOL_OPTIONS } from "@/lib/market-data";
import { DEFAULT_PARAMS, type MarketSymbol, type StrategyParams } from "@/lib/types";
import { formatPct, formatPrice, formatTime } from "@/lib/format";
import { PriceChart } from "./price-chart";
import { IndicatorCharts } from "./indicator-charts";
import { EquityChart } from "./equity-chart";
import type { AnalyzeResponse } from "./types";

const INTERVALS = [
  { value: "1h", label: "1H" },
  { value: "4h", label: "4H" },
  { value: "1d", label: "1D" },
] as const;

export function TradingDashboard() {
  const [symbol, setSymbol] = useState<MarketSymbol>("BTCUSDT");
  const [interval, setInterval] = useState<"1h" | "4h" | "1d">("4h");
  const [params, setParams] = useState<StrategyParams>(DEFAULT_PARAMS);
  const [data, setData] = useState<AnalyzeResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [loadedOnce, setLoadedOnce] = useState(false);

  const query = useMemo(() => {
    const q = new URLSearchParams({
      symbol,
      interval,
      rsiPeriod: String(params.rsiPeriod),
      rsiOversold: String(params.rsiOversold),
      rsiOverbought: String(params.rsiOverbought),
      tsiLong: String(params.tsiLong),
      tsiShort: String(params.tsiShort),
      tsiSignalPeriod: String(params.tsiSignalPeriod),
      stochRsiPeriod: String(params.stochRsiPeriod),
      stochKPeriod: String(params.stochKPeriod),
      stochDPeriod: String(params.stochDPeriod),
      stochOversold: String(params.stochOversold),
      stochOverbought: String(params.stochOverbought),
      minConfluence: String(params.minConfluence),
    });
    return q.toString();
  }, [symbol, interval, params]);

  const load = useCallback(() => {
    startTransition(async () => {
      setError(null);
      try {
        const res = await fetch(`/api/analyze?${query}`);
        if (!res.ok) throw new Error(`Analyze failed (${res.status})`);
        const json = (await res.json()) as AnalyzeResponse;
        setData(json);
        setLoadedOnce(true);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Failed to load market data");
      }
    });
  }, [query]);

  useEffect(() => {
    load();
  }, [load]);

  const latest = data?.latest;
  const backtest = data?.backtest;

  return (
    <div className="triad-shell">
      <header className="triad-hero">
        <div className="triad-hero-grid" aria-hidden />
        <div className="relative mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 pb-10 pt-10 sm:px-6 sm:pt-14">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="font-[family-name:var(--font-display)] text-5xl tracking-tight text-[var(--triad-ink)] sm:text-6xl">
                TRIAD
              </p>
              <p className="mt-2 max-w-xl text-base text-[var(--triad-muted)] sm:text-lg">
                Confluence bot for RSI, TSI, and Stochastic RSI — paper trades when two or more oscillators agree.
              </p>
            </div>
            <div className="flex items-center gap-2">
              {data && (
                <Badge
                  variant="outline"
                  className="border-[var(--triad-line)] bg-white/70 font-mono text-[11px] uppercase tracking-wider"
                >
                  {data.source === "live" ? "Live feed" : "Demo series"}
                </Badge>
              )}
              <Button
                variant="outline"
                size="sm"
                onClick={load}
                disabled={pending}
                className="border-[var(--triad-line)] bg-white/80"
              >
                {pending ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <RefreshCw className="size-4" />
                )}
                Refresh
              </Button>
            </div>
          </div>

          <div className="flex flex-wrap gap-3">
            <Select
              value={symbol}
              onValueChange={(v) => setSymbol(v as MarketSymbol)}
            >
              <SelectTrigger className="w-[160px] border-[var(--triad-line)] bg-white/80">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {SYMBOL_OPTIONS.map((s) => (
                  <SelectItem key={s.value} value={s.value}>
                    {s.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            <div className="flex overflow-hidden rounded-lg border border-[var(--triad-line)] bg-white/80">
              {INTERVALS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setInterval(opt.value)}
                  className={`px-3 py-2 text-sm font-medium transition-colors ${
                    interval === opt.value
                      ? "bg-[var(--triad-ink)] text-white"
                      : "text-[var(--triad-muted)] hover:bg-black/5"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </header>

      <main className="relative mx-auto w-full max-w-6xl space-y-6 px-4 pb-16 sm:px-6">
        {error && (
          <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
            {error}
          </div>
        )}

        {!loadedOnce && pending && (
          <div className="flex items-center gap-2 rounded-xl border border-[var(--triad-line)] bg-white/70 px-4 py-8 text-[var(--triad-muted)]">
            <Loader2 className="size-4 animate-spin" />
            Computing indicators and paper trades…
          </div>
        )}

        {data && latest && backtest && (
          <>
            <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <SignalCard latest={latest} />
              <StatCard
                label="Paper return"
                value={formatPct(backtest.totalReturnPct)}
                tone={backtest.totalReturnPct >= 0 ? "up" : "down"}
              />
              <StatCard
                label="Win rate"
                value={`${backtest.winRate.toFixed(1)}%`}
              />
              <StatCard
                label="Max drawdown"
                value={`${backtest.maxDrawdownPct.toFixed(1)}%`}
                tone="down"
              />
            </section>

            <section className="rounded-2xl border border-[var(--triad-line)] bg-white/75 p-4 shadow-[0_20px_60px_-40px_rgba(15,68,74,0.45)] backdrop-blur-sm sm:p-5">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-[family-name:var(--font-display)] text-xl text-[var(--triad-ink)]">
                  Price & signals
                </h2>
                <div className="flex gap-3 text-xs text-[var(--triad-muted)]">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="size-2.5 rounded-full bg-[#0f766e]" /> Buy
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="size-2.5 rounded-full bg-[#c2410c]" /> Sell
                  </span>
                </div>
              </div>
              <PriceChart candles={data.candles} signals={data.signals} />
            </section>

            <IndicatorCharts series={data.series} params={data.params} />

            <section className="grid gap-4 lg:grid-cols-[1.1fr_0.9fr]">
              <div className="rounded-2xl border border-[var(--triad-line)] bg-white/75 p-4 sm:p-5">
                <h2 className="mb-3 font-[family-name:var(--font-display)] text-xl text-[var(--triad-ink)]">
                  Equity curve
                </h2>
                <EquityChart
                  equity={backtest.equity}
                  times={backtest.equityTimes}
                />
                <div className="mt-3 grid grid-cols-3 gap-2 text-center text-xs">
                  <MiniStat
                    label="Trades"
                    value={String(backtest.trades.length)}
                  />
                  <MiniStat
                    label="Profit factor"
                    value={
                      backtest.profitFactor == null
                        ? "∞"
                        : backtest.profitFactor.toFixed(2)
                    }
                  />
                  <MiniStat
                    label="Ending cash"
                    value={`$${formatPrice(backtest.endingCash)}`}
                  />
                </div>
              </div>

              <div className="rounded-2xl border border-[var(--triad-line)] bg-white/75 p-4 sm:p-5">
                <h2 className="mb-3 font-[family-name:var(--font-display)] text-xl text-[var(--triad-ink)]">
                  Strategy controls
                </h2>
                <div className="space-y-5">
                  <Control
                    label={`Min confluence: ${params.minConfluence}/3`}
                    value={[params.minConfluence]}
                    min={1}
                    max={3}
                    step={1}
                    onChange={([v]) =>
                      setParams((p) => ({ ...p, minConfluence: v }))
                    }
                  />
                  <Control
                    label={`RSI oversold ≤ ${params.rsiOversold}`}
                    value={[params.rsiOversold]}
                    min={10}
                    max={40}
                    step={1}
                    onChange={([v]) =>
                      setParams((p) => ({ ...p, rsiOversold: v }))
                    }
                  />
                  <Control
                    label={`RSI overbought ≥ ${params.rsiOverbought}`}
                    value={[params.rsiOverbought]}
                    min={60}
                    max={90}
                    step={1}
                    onChange={([v]) =>
                      setParams((p) => ({ ...p, rsiOverbought: v }))
                    }
                  />
                  <Control
                    label={`Stoch oversold ≤ ${params.stochOversold}`}
                    value={[params.stochOversold]}
                    min={5}
                    max={35}
                    step={1}
                    onChange={([v]) =>
                      setParams((p) => ({ ...p, stochOversold: v }))
                    }
                  />
                  <Control
                    label={`Stoch overbought ≥ ${params.stochOverbought}`}
                    value={[params.stochOverbought]}
                    min={65}
                    max={95}
                    step={1}
                    onChange={([v]) =>
                      setParams((p) => ({ ...p, stochOverbought: v }))
                    }
                  />
                  <Button
                    variant="outline"
                    className="w-full border-[var(--triad-line)]"
                    onClick={() => setParams(DEFAULT_PARAMS)}
                  >
                    Reset defaults
                  </Button>
                </div>
              </div>
            </section>

            <Tabs defaultValue="signals" className="rounded-2xl border border-[var(--triad-line)] bg-white/75 p-4 sm:p-5">
              <TabsList className="mb-4 bg-[var(--triad-wash)]">
                <TabsTrigger value="signals">Recent signals</TabsTrigger>
                <TabsTrigger value="trades">Paper trades</TabsTrigger>
                <TabsTrigger value="rules">Rules</TabsTrigger>
              </TabsList>

              <TabsContent value="signals" className="mt-0">
                <SignalTable signals={data.signals.slice(-12).reverse()} />
              </TabsContent>
              <TabsContent value="trades" className="mt-0">
                <TradeTable trades={backtest.trades.slice().reverse()} />
              </TabsContent>
              <TabsContent value="rules" className="mt-0 space-y-3 text-sm leading-relaxed text-[var(--triad-muted)]">
                <p>
                  <strong className="text-[var(--triad-ink)]">Buy</strong> when at least{" "}
                  {params.minConfluence} of: RSI ≤ {params.rsiOversold}, TSI above its signal
                  (cross or bullish), Stoch RSI ≤ {params.stochOversold}.
                </p>
                <p>
                  <strong className="text-[var(--triad-ink)]">Sell</strong> when at least{" "}
                  {params.minConfluence} of: RSI ≥ {params.rsiOverbought}, TSI below its signal
                  (cross or bearish), Stoch RSI ≥ {params.stochOverbought}.
                </p>
                <p>
                  Paper trading opens a long on buy confluence and closes on sell confluence.
                  No leverage, 95% of cash per entry. Educational / simulation only — not financial advice.
                </p>
              </TabsContent>
            </Tabs>
          </>
        )}
      </main>
    </div>
  );
}

function SignalCard({
  latest,
}: {
  latest: AnalyzeResponse["latest"];
}) {
  const tone =
    latest.side === "buy"
      ? "up"
      : latest.side === "sell"
        ? "down"
        : "flat";

  return (
    <div className="rounded-2xl border border-[var(--triad-line)] bg-white/80 p-4">
      <div className="mb-2 flex items-center justify-between text-xs uppercase tracking-[0.12em] text-[var(--triad-muted)]">
        <span>Live signal</span>
        <Activity className="size-3.5" />
      </div>
      <div className="flex items-center gap-2">
        <span
          className={`font-[family-name:var(--font-display)] text-3xl uppercase ${
            tone === "up"
              ? "text-[#0f766e]"
              : tone === "down"
                ? "text-[#c2410c]"
                : "text-[var(--triad-ink)]"
          }`}
        >
          {latest.side}
        </span>
        {tone === "up" && <ArrowUpRight className="size-5 text-[#0f766e]" />}
        {tone === "down" && <ArrowDownRight className="size-5 text-[#c2410c]" />}
      </div>
      <p className="mt-1 font-mono text-sm text-[var(--triad-ink)]">
        ${formatPrice(latest.price)} · score {latest.score}/3
      </p>
      <p className="mt-2 line-clamp-2 text-xs text-[var(--triad-muted)]">
        {latest.reasons.join(" · ")}
      </p>
    </div>
  );
}

function StatCard({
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
      <div className="text-xs uppercase tracking-[0.12em] text-[var(--triad-muted)]">
        {label}
      </div>
      <div
        className={`mt-2 font-[family-name:var(--font-display)] text-3xl ${
          tone === "up"
            ? "text-[#0f766e]"
            : tone === "down"
              ? "text-[#c2410c]"
              : "text-[var(--triad-ink)]"
        }`}
      >
        {value}
      </div>
    </div>
  );
}

function MiniStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg bg-[var(--triad-wash)] px-2 py-2">
      <div className="text-[10px] uppercase tracking-wider text-[var(--triad-muted)]">
        {label}
      </div>
      <div className="mt-0.5 font-mono text-sm text-[var(--triad-ink)]">{value}</div>
    </div>
  );
}

function Control({
  label,
  value,
  min,
  max,
  step,
  onChange,
}: {
  label: string;
  value: number[];
  min: number;
  max: number;
  step: number;
  onChange: (v: number[]) => void;
}) {
  return (
    <div>
      <div className="mb-2 text-xs text-[var(--triad-muted)]">{label}</div>
      <Slider value={value} min={min} max={max} step={step} onValueChange={onChange} />
    </div>
  );
}

function SignalTable({
  signals,
}: {
  signals: AnalyzeResponse["signals"];
}) {
  if (!signals.length) {
    return (
      <p className="py-6 text-center text-sm text-[var(--triad-muted)]">
        No confluence signals in this window. Try lowering min confluence.
      </p>
    );
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[560px] text-left text-sm">
        <thead className="text-[11px] uppercase tracking-wider text-[var(--triad-muted)]">
          <tr className="border-b border-[var(--triad-line)]">
            <th className="py-2 pr-3 font-medium">Time (ET)</th>
            <th className="py-2 pr-3 font-medium">Side</th>
            <th className="py-2 pr-3 font-medium">Price</th>
            <th className="py-2 pr-3 font-medium">Score</th>
            <th className="py-2 font-medium">Reasons</th>
          </tr>
        </thead>
        <tbody>
          {signals.map((s) => (
            <tr key={`${s.time}-${s.side}`} className="border-b border-[var(--triad-line)]/60">
              <td className="py-2.5 pr-3 font-mono text-xs">{formatTime(s.time)}</td>
              <td className={`py-2.5 pr-3 font-medium uppercase ${s.side === "buy" ? "text-[#0f766e]" : "text-[#c2410c]"}`}>
                {s.side}
              </td>
              <td className="py-2.5 pr-3 font-mono">${formatPrice(s.price)}</td>
              <td className="py-2.5 pr-3 font-mono">{s.score}/3</td>
              <td className="py-2.5 text-xs text-[var(--triad-muted)]">{s.reasons.join(", ")}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function TradeTable({
  trades,
}: {
  trades: AnalyzeResponse["backtest"]["trades"];
}) {
  if (!trades.length) {
    return (
      <p className="py-6 text-center text-sm text-[var(--triad-muted)]">
        No completed paper trades yet.
      </p>
    );
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[560px] text-left text-sm">
        <thead className="text-[11px] uppercase tracking-wider text-[var(--triad-muted)]">
          <tr className="border-b border-[var(--triad-line)]">
            <th className="py-2 pr-3 font-medium">Entry (ET)</th>
            <th className="py-2 pr-3 font-medium">Exit</th>
            <th className="py-2 pr-3 font-medium">Entry $</th>
            <th className="py-2 pr-3 font-medium">Exit $</th>
            <th className="py-2 font-medium">P&amp;L</th>
          </tr>
        </thead>
        <tbody>
          {trades.map((t) => (
            <tr key={`${t.entryTime}-${t.exitTime}`} className="border-b border-[var(--triad-line)]/60">
              <td className="py-2.5 pr-3 font-mono text-xs">{formatTime(t.entryTime)}</td>
              <td className="py-2.5 pr-3 font-mono text-xs">{formatTime(t.exitTime)}</td>
              <td className="py-2.5 pr-3 font-mono">${formatPrice(t.entryPrice)}</td>
              <td className="py-2.5 pr-3 font-mono">${formatPrice(t.exitPrice)}</td>
              <td className={`py-2.5 font-mono ${t.pnl >= 0 ? "text-[#0f766e]" : "text-[#c2410c]"}`}>
                {formatPct(t.pnlPct)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
