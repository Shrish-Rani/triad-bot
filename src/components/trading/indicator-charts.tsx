"use client";

import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { IndicatorPoint, StrategyParams } from "@/lib/types";
import { formatDate } from "@/lib/format";

type Props = {
  series: IndicatorPoint[];
  params: StrategyParams;
};

function Panel({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <div className="rounded-xl border border-[var(--triad-line)] bg-white/70 p-3 backdrop-blur-sm">
      <div className="mb-2 font-mono text-[11px] uppercase tracking-[0.14em] text-[var(--triad-muted)]">
        {title}
      </div>
      <div className="h-[140px] w-full sm:h-[160px]">{children}</div>
    </div>
  );
}

export function IndicatorCharts({ series, params }: Props) {
  const data = series.map((p) => ({
    time: p.time,
    rsi: p.rsi,
    tsi: p.tsi,
    tsiSignal: p.tsiSignal,
    stochK: p.stochK,
    stochD: p.stochD,
  }));

  return (
    <div className="grid gap-3 lg:grid-cols-3">
      <Panel title="RSI">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{ top: 4, right: 4, left: 0, bottom: 0 }}>
            <CartesianGrid stroke="rgba(15, 68, 74, 0.08)" vertical={false} />
            <XAxis dataKey="time" hide />
            <YAxis domain={[0, 100]} width={28} tick={{ fontSize: 10, fill: "#5b6b6e" }} />
            <Tooltip labelFormatter={(v) => formatDate(Number(v))} />
            <ReferenceLine y={params.rsiOverbought} stroke="#c2410c" strokeDasharray="3 3" />
            <ReferenceLine y={params.rsiOversold} stroke="#0f766e" strokeDasharray="3 3" />
            <Line type="monotone" dataKey="rsi" stroke="#0f766e" strokeWidth={1.75} dot={false} isAnimationActive={false} />
          </LineChart>
        </ResponsiveContainer>
      </Panel>

      <Panel title="True Strength Index">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{ top: 4, right: 4, left: 0, bottom: 0 }}>
            <CartesianGrid stroke="rgba(15, 68, 74, 0.08)" vertical={false} />
            <XAxis dataKey="time" hide />
            <YAxis width={36} tick={{ fontSize: 10, fill: "#5b6b6e" }} />
            <Tooltip labelFormatter={(v) => formatDate(Number(v))} />
            <ReferenceLine y={0} stroke="#94a3a8" />
            <Line type="monotone" dataKey="tsi" stroke="#0f444a" strokeWidth={1.75} dot={false} isAnimationActive={false} />
            <Line type="monotone" dataKey="tsiSignal" stroke="#c2410c" strokeWidth={1.25} strokeDasharray="4 3" dot={false} isAnimationActive={false} />
          </LineChart>
        </ResponsiveContainer>
      </Panel>

      <Panel title="Stoch RSI">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{ top: 4, right: 4, left: 0, bottom: 0 }}>
            <CartesianGrid stroke="rgba(15, 68, 74, 0.08)" vertical={false} />
            <XAxis dataKey="time" hide />
            <YAxis domain={[0, 100]} width={28} tick={{ fontSize: 10, fill: "#5b6b6e" }} />
            <Tooltip labelFormatter={(v) => formatDate(Number(v))} />
            <ReferenceLine y={params.stochOverbought} stroke="#c2410c" strokeDasharray="3 3" />
            <ReferenceLine y={params.stochOversold} stroke="#0f766e" strokeDasharray="3 3" />
            <Line type="monotone" dataKey="stochK" stroke="#0f766e" strokeWidth={1.75} dot={false} isAnimationActive={false} />
            <Line type="monotone" dataKey="stochD" stroke="#b45309" strokeWidth={1.25} dot={false} isAnimationActive={false} />
          </LineChart>
        </ResponsiveContainer>
      </Panel>
    </div>
  );
}
