"use client";

import {
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Scatter,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { Candle, TradeSignal } from "@/lib/types";
import { formatPrice } from "@/lib/format";
import { etParts, formatExactEt } from "@/lib/time";

type Props = {
  candles: Candle[];
  signals: TradeSignal[];
};

export function PriceChart({ candles, signals }: Props) {
  const buys = new Set(
    signals.filter((s) => s.side === "buy").map((s) => etParts(s.time).key),
  );
  const sells = new Set(
    signals.filter((s) => s.side === "sell").map((s) => etParts(s.time).key),
  );
  const data = candles.map((c) => {
    const key = etParts(c.time).key;
    return {
      time: c.time,
      close: c.close,
      buy: buys.has(key) ? c.close : undefined,
      sell: sells.has(key) ? c.close : undefined,
    };
  });

  return (
    <div className="h-[280px] w-full sm:h-[340px]">
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={data} margin={{ top: 12, right: 8, left: 0, bottom: 0 }}>
          <CartesianGrid stroke="rgba(15, 68, 74, 0.08)" vertical={false} />
          <XAxis
            dataKey="time"
            tickFormatter={(v) => formatExactEt(Number(v)).replace(/,.*$/, "")}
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
            labelFormatter={(v) => formatExactEt(Number(v))}
            formatter={(value, name) => [
              formatPrice(Number(value)),
              name === "close" ? "Close" : String(name),
            ]}
          />
          <Line
            type="monotone"
            dataKey="close"
            stroke="#0f444a"
            strokeWidth={2}
            dot={false}
            isAnimationActive={false}
          />
          <Scatter dataKey="buy" fill="#0f766e" r={5} isAnimationActive={false} />
          <Scatter dataKey="sell" fill="#c2410c" r={5} isAnimationActive={false} />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}
