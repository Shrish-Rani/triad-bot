"use client";

import { useEffect, useRef, useState } from "react";
import { tradeTitle, unseenTrades, type TradeAlert } from "@/lib/trade-alerts";
import { formatExactEt } from "@/lib/time";

const STORAGE_KEY = "triad-trade-alerts";

export function TradeAlerts({ alerts, loaded }: { alerts: TradeAlert[]; loaded: boolean }) {
  const seen = useRef(new Set<number>());
  const primed = useRef(false);
  const [enabled, setEnabled] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [banner, setBanner] = useState<TradeAlert | null>(null);

  useEffect(() => {
    const stored = window.localStorage.getItem(STORAGE_KEY) === "on";
    const allowed = typeof Notification !== "undefined" && Notification.permission === "granted";
    setEnabled(stored && allowed);
  }, []);

  useEffect(() => {
    if (!loaded) return;
    if (!primed.current) {
      for (const alert of alerts) {
        if (alert.kind === "buy" || alert.kind === "sell") seen.current.add(alert.id);
      }
      primed.current = true;
      return;
    }
    const fresh = unseenTrades(seen.current, alerts);
    for (const alert of fresh) seen.current.add(alert.id);
    if (!enabled || fresh.length === 0) return;
    const latest = fresh[fresh.length - 1];
    setBanner(latest);
    if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
    for (const alert of fresh) {
      const notice = new Notification(`TRIAD ${tradeTitle(alert)}`, {
        body: `${alert.message} Place the same order yourself. TRIAD does not send brokerage orders.`,
        tag: `triad-${alert.id}`,
      });
      notice.onclick = () => window.focus();
    }
  }, [alerts, enabled, loaded]);

  async function enable() {
    if (typeof Notification === "undefined") {
      setNote("This browser cannot show system alerts. Keep this page open and watch the banner.");
      return;
    }
    const permission = await Notification.requestPermission();
    if (permission !== "granted") {
      setNote("Alerts stay off until the browser allows notifications.");
      return;
    }
    window.localStorage.setItem(STORAGE_KEY, "on");
    setEnabled(true);
    setNote(null);
  }

  function disable() {
    window.localStorage.removeItem(STORAGE_KEY);
    setEnabled(false);
    setBanner(null);
  }

  return (
    <div className="mt-3 space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => void (enabled ? disable() : enable())}
          className="rounded-full bg-[var(--triad-ink)] px-3 py-1.5 text-xs text-white"
        >
          {enabled ? "Trade alerts on" : "Notify me when TRIAD trades"}
        </button>
        <p className="max-w-xl text-xs text-[var(--triad-muted)]">
          A buy or sell pings this browser with the symbol, shares, and price. You place the Robinhood order yourself. Anyone who turns this on sees the same public book.
        </p>
      </div>
      {note && <p className="text-xs text-[#c2410c]">{note}</p>}
      {enabled && banner && (
        <div className="rounded-xl border border-[var(--triad-line)] bg-[var(--triad-wash)] px-3 py-2 text-sm text-[var(--triad-ink)]">
          <div className="text-xs uppercase tracking-[0.14em] text-[var(--triad-muted)]">
            {tradeTitle(banner)} · {formatExactEt(banner.at)}
          </div>
          <p className="mt-1">{banner.message}</p>
        </div>
      )}
    </div>
  );
}
