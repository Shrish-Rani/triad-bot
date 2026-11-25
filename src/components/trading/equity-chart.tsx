"use client";

import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { formatDate, formatPrice } from "@/lib/format";

type Props = {
  equity: number[];
  times: number[];
};

export function EquityChart({ equity, times }: Props) {
  const data = equity.map((value, i) => ({
    time: times[i],
    value,
  }));

  return (
    <div className="h-[200px] w-full">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
          <defs>
            <linearGradient id="eqFill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#0f766e" stopOpacity={0.28} />
              <stop offset="100%" stopColor="#0f766e" stopOpacity={0.02} />
            </linearGradient>
          </defs>
          <CartesianGrid stroke="rgba(15, 68, 74, 0.08)" vertical={false} />
          <XAxis
            dataKey="time"
            tickFormatter={formatDate}
            minTickGap={48}
            tick={{ fill: "#5b6b6e", fontSize: 11 }}
            axisLine={false}
            tickLine={false}
          />
          <YAxis
            domain={[(min: number) => Math.max(0, min - 250), (max: number) => max + 250]}
            tickFormatter={(v) => `$${Math.round(Number(v)).toLocaleString()}`}
            width={64}
            tick={{ fill: "#5b6b6e", fontSize: 11 }}
            axisLine={false}
            tickLine={false}
          />
          <Tooltip
            contentStyle={{
              background: "#f7faf9",
              border: "1px solid #d5e0dd",
              borderRadius: 8,
              fontSize: 12,
            }}
            labelFormatter={(v) => formatDate(Number(v))}
            formatter={(value) => [`$${formatPrice(Number(value))}`, "Equity"]}
          />
          <Area
            type="monotone"
            dataKey="value"
            stroke="#0f766e"
            strokeWidth={2}
            fill="url(#eqFill)"
            isAnimationActive={false}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}
