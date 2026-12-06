"use client";

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { StudyReport, StudyRow } from "@/lib/research";
import { formatDayEt } from "@/lib/time";

const COLOR: Record<StudyRow["id"], string> = {
  spy: "#64748b",
  triad: "#0f766e",
  trend: "#1d4ed8",
  bollinger: "#b45309",
  rsi: "#be123c",
};

function pct(value: number | null, digits = 1): string {
  if (value == null || !Number.isFinite(value)) return "—";
  return `${(value * 100).toFixed(digits)}%`;
}

function loss(value: number | null): string {
  if (value == null || !Number.isFinite(value)) return "—";
  return `${(-value * 100).toFixed(1)}%`;
}

export function ResearchPanel() {
  const [open, setOpen] = useState(false);
  const [report, setReport] = useState<StudyReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!open || report) return;
    let cancelled = false;
    setLoading(true);
    async function load() {
      try {
        const res = await fetch("/api/research");
        const body = (await res.json()) as StudyReport & { error?: string };
        if (!res.ok) throw new Error(body.error || "The study did not load.");
        if (!cancelled) {
          setReport(body);
          setError(null);
        }
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : "The study did not load.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [open, report]);

  const chart =
    report?.rows[0]?.curve.map((point, index) => {
      const row: Record<string, number> = { time: point.time };
      for (const series of report.rows) row[series.id] = series.curve[index]?.equity ?? point.equity;
      return row;
    }) ?? [];

  return (
    <section id="study" className="rounded-2xl border border-[var(--triad-line)] bg-white/85 p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-[family-name:var(--font-display)] text-2xl text-[var(--triad-ink)]">
            Ten-year study
          </h2>
          <p className="mt-1 max-w-3xl text-sm text-[var(--triad-muted)]">
            Sharpe, drawdown, and compound growth for the live rule against buying and holding SPY.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setOpen((value) => !value)}
          className="rounded-full bg-[var(--triad-ink)] px-3 py-1.5 text-xs text-white"
        >
          {open ? "Hide ten-year study" : "View ten-year study"}
        </button>
      </div>

      {open && loading && (
        <div className="mt-4 flex items-center gap-2 text-sm text-[var(--triad-muted)]">
          <Loader2 className="size-4 animate-spin" />
          Pricing the basket. The result is cached, so the next visit is immediate.
        </div>
      )}

      {open && error && !loading && (
        <p className="mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          {error}
        </p>
      )}

      {open && report && (
        <div className="mt-4 space-y-4">
          <p className="text-xs text-[var(--triad-muted)]">
            Test window {formatDayEt(report.start)} to {formatDayEt(report.end)} ({report.years.toFixed(1)} years).{" "}
            {report.priced.length} names priced{report.missing.length ? `, ${report.missing.length} missing` : ""}.
          </p>
          <div className="h-[280px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={chart} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid stroke="rgba(15, 68, 74, 0.08)" vertical={false} />
                <XAxis
                  dataKey="time"
                  tickFormatter={(value) =>
                    new Date(Number(value)).toLocaleDateString("en-US", {
                      timeZone: "America/New_York",
                      month: "short",
                      year: "2-digit",
                    })
                  }
                  minTickGap={48}
                  tick={{ fill: "#5b6b6e", fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  tickFormatter={(value: number) => `$${Math.round(value / 1000)}k`}
                  tick={{ fill: "#5b6b6e", fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                  width={46}
                />
                <Tooltip
                  formatter={(value, name) => [
                    typeof value === "number" ? `$${value.toLocaleString(undefined, { maximumFractionDigits: 0 })}` : "—",
                    report.rows.find((row) => row.id === name)?.label ?? String(name),
                  ]}
                  labelFormatter={(label) => formatDayEt(Number(label))}
                />
                <Legend formatter={(value) => report.rows.find((row) => row.id === value)?.label ?? value} />
                {report.rows.map((row) => (
                  <Line
                    key={row.id}
                    type="monotone"
                    dataKey={row.id}
                    stroke={COLOR[row.id]}
                    strokeWidth={row.id === report.bestId ? 2.4 : 1.5}
                    strokeDasharray={row.id === "trend" ? "5 4" : row.id === "bollinger" ? "2 3" : undefined}
                    dot={false}
                  />
                ))}
              </LineChart>
            </ResponsiveContainer>
          </div>

          <div className="grid gap-3 sm:hidden">
            {report.rows.map((row) => (
              <div
                key={row.id}
                className={`rounded-xl border border-[var(--triad-line)] p-3 ${row.id === report.bestId ? "bg-[var(--triad-wash)]" : ""}`}
              >
                <div className="text-sm text-[var(--triad-ink)]">{row.label}</div>
                <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 font-mono text-xs">
                  <div>CAGR {pct(row.cagr)}</div>
                  <div>Sharpe {row.sharpe == null ? "—" : row.sharpe.toFixed(2)}</div>
                  <div>Drawdown {loss(row.maxDrawdown)}</div>
                  <div>Win rate {pct(row.winRate, 0)}</div>
                  <div>Entries {row.entries}</div>
                  <div>End ${row.endingEquity.toLocaleString(undefined, { maximumFractionDigits: 0 })}</div>
                </dl>
              </div>
            ))}
          </div>
          <div className="hidden overflow-x-auto sm:block">
            <table className="w-full min-w-[640px] text-left text-sm">
              <thead>
                <tr className="text-xs uppercase tracking-wider text-[var(--triad-muted)]">
                  <th className="py-2 pr-3 font-medium">Rule</th>
                  <th className="py-2 pr-3 font-medium">CAGR</th>
                  <th className="py-2 pr-3 font-medium">Sharpe</th>
                  <th className="py-2 pr-3 font-medium">Max drawdown</th>
                  <th className="py-2 pr-3 font-medium">Win rate</th>
                  <th className="py-2 pr-3 font-medium">Entries</th>
                  <th className="py-2 font-medium">Ending</th>
                </tr>
              </thead>
              <tbody>
                {report.rows.map((row) => (
                  <tr
                    key={row.id}
                    className={row.id === report.bestId ? "bg-[var(--triad-wash)]" : undefined}
                  >
                    <td className="py-2 pr-3 text-[var(--triad-ink)]">{row.label}</td>
                    <td className="py-2 pr-3 font-mono">{pct(row.cagr)}</td>
                    <td className="py-2 pr-3 font-mono">{row.sharpe == null ? "—" : row.sharpe.toFixed(2)}</td>
                    <td className="py-2 pr-3 font-mono">{loss(row.maxDrawdown)}</td>
                    <td className="py-2 pr-3 font-mono">{pct(row.winRate, 0)}</td>
                    <td className="py-2 pr-3 font-mono">{row.entries}</td>
                    <td className="py-2 font-mono">
                      ${row.endingEquity.toLocaleString(undefined, { maximumFractionDigits: 0 })}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="space-y-2 text-sm leading-relaxed text-[var(--triad-ink)]">
            {report.rows.map((row) => (
              <p key={row.id}>
                <strong>{row.label}.</strong> {row.rule}
              </p>
            ))}
          </div>
          <p className="text-sm leading-relaxed text-[var(--triad-ink)]">{report.note}</p>
          <p className="text-xs leading-relaxed text-[var(--triad-muted)]">
            Sharpe is the mean monthly equity return divided by its sample standard deviation, then multiplied by the square root of 12. Cash earns zero, so this is not a Treasury-bill excess return. Drawdown is the worst decline from a prior peak on that monthly curve. CAGR compounds the first equity point to the last over the real elapsed years. Entries fill at the monthly close that generated the signal. A sale fills at the +5% target on the first later daily high that trades through it. Names: {report.priced.join(", ")}.
          </p>
        </div>
      )}
    </section>
  );
}
