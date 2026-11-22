"use client";

import {
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  ReferenceDot,
} from "recharts";
import type { Candle, TradeSignal } from "@/lib/types";
import { formatDate, formatPrice } from "@/lib/format";

type Props = {
  candles: Candle[];
  signals: TradeSignal[];
};

export function PriceChart({ candles, signals }: Props) {
  const signalMap = new Map(signals.map((s) => [s.time, s]));
  const data = candles.map((c) => {
    const s = signalMap.get(c.time);
    return {
      time: c.time,
      close: c.close,
      buy: s?.side === "buy" ? c.close : null,
      sell: s?.side === "sell" ? c.close : null,
    };
  });

  return (
    <div className="h-[280px] w-full sm:h-[340px]">
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={data} margin={{ top: 12, right: 8, left: 0, bottom: 0 }}>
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
            domain={["auto", "auto"]}
            tickFormatter={(v) => formatPrice(Number(v))}
            width={72}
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
            formatter={(value) => [formatPrice(Number(value)), "Close"]}
          />
          <Line
            type="monotone"
            dataKey="close"
            stroke="#0f444a"
            strokeWidth={2}
            dot={false}
            isAnimationActive={false}
          />
          {data.map((d) =>
            d.buy != null ? (
              <ReferenceDot
                key={`b-${d.time}`}
                x={d.time}
                y={d.buy}
                r={5}
                fill="#0f766e"
                stroke="#ecfdf5"
                strokeWidth={2}
              />
            ) : null,
          )}
          {data.map((d) =>
            d.sell != null ? (
              <ReferenceDot
                key={`s-${d.time}`}
                x={d.time}
                y={d.sell}
                r={5}
                fill="#c2410c"
                stroke="#fff7ed"
                strokeWidth={2}
              />
            ) : null,
          )}
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}
