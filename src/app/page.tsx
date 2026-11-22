import { Suspense } from "react";
import { TradingDashboard } from "@/components/trading/dashboard";
import { analyzeMarket } from "@/lib/analyze";
import { Loader2 } from "lucide-react";

async function DashboardLoader() {
  const initialData = await analyzeMarket({
    symbol: "BTCUSDT",
    interval: "4h",
  });

  return <TradingDashboard initialData={initialData} />;
}

function DashboardFallback() {
  return (
    <div className="triad-shell flex min-h-screen items-center justify-center gap-2 text-[var(--triad-muted)]">
      <Loader2 className="size-5 animate-spin" />
      Computing RSI · TSI · Stoch RSI confluence…
    </div>
  );
}

export default function Home() {
  return (
    <Suspense fallback={<DashboardFallback />}>
      <DashboardLoader />
    </Suspense>
  );
}
