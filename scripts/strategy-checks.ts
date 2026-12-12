/**
 * Focused checks for the strategy registry and live switch. Runs on the in-memory PGlite book and
 * the frozen daily snapshot in research/time-limit/data. Never touches a real database: it
 * refuses to run with DATABASE_URL set.
 *
 *   npx tsx scripts/strategy-checks.ts
 */
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { loadUniverse } from "../research/time-limit/data";
import { installIntlCache } from "../research/time-limit/intl-cache";
import type { NewsRead } from "../src/lib/headlines";
import { calcTsi } from "../src/lib/indicators";
import { setActiveStrategyForTests, activeStrategyId, DEFAULT_STRATEGY_ID } from "../src/lib/strategy/active";
import { clearEvalCache, completedDaily, entryWindowOpen, evalCacheStats, evaluateLive } from "../src/lib/strategy/live";
import { STRATEGIES } from "../src/lib/strategy/registry";
import { aggregate, evaluateBars } from "../src/lib/strategy/rules";
import { positionDollars } from "../src/lib/strategy/sizing";
import { etWallTime } from "../src/lib/time";
import type { Candle } from "../src/lib/types";

if (process.env.DATABASE_URL) throw new Error("strategy-checks uses the in-memory book only; unset DATABASE_URL");

let failed = 0;
function check(name: string, ok: boolean, detail = "") {
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
}

const quiet: NewsRead = { status: "quiet", headline: null, relevant: [] } as unknown as NewsRead;
const adverse: NewsRead = {
  status: "adverse",
  headline: { title: "Company cuts guidance", publisher: "Test", time: Date.now(), link: "https://example.com" },
  relevant: [],
} as unknown as NewsRead;

async function main() {
  installIntlCache();
  const universe = loadUniverse();
  const bySymbol = new Map(universe.series.map((s) => [s.symbol, s.daily]));
  const v2 = STRATEGIES["monthly-stoch-v2"];
  const w1 = STRATEGIES["weekly-v1"];

  // 1. Signed TSI.
  {
    const falling: Candle[] = Array.from({ length: 400 }, (_, i) => {
      const close = 200 - i * 0.3 + Math.sin(i / 3);
      return { time: Date.UTC(2020, 0, 1) + i * 86_400_000, open: close, high: close + 1, low: close - 1, close, volume: 0 };
    });
    const bars = evaluateBars(falling, { ...w1.rule, minBars: 30 });
    const last = bars.at(-1)!;
    const raw = calcTsi(aggregate(falling, "week").map((b) => b.close), 25, 13, 7).tsi.at(-1)!;
    check("TSI keeps its sign on a falling series", last.tsi != null && last.tsi < 0 && Math.abs(last.tsi - raw) < 1e-9, `tsi ${last.tsi?.toFixed(2)}`);
  }

  // 2. Completed-bar timing: nothing from the unfinished month reaches a monthly-stoch-v2 decision.
  {
    const daily = bySymbol.get("AAPL")!;
    const now = daily.at(-1)!.time + 3_600_000;
    const done = completedDaily(daily, "month", now);
    const lastDone = done.at(-1)!.time;
    const monthStart = etWallTime(new Date(now).getUTCFullYear(), new Date(now).getUTCMonth() + 1, 1, 0, 0);
    check("completed candles stop before the current month", lastDone < monthStart && done.length < daily.length);
    const crashed = daily.map((c) => (c.time >= monthStart ? { ...c, open: c.open * 0.5, high: c.high * 0.5, low: c.low * 0.3, close: c.close * 0.3 } : c));
    const a = evaluateLive(v2, "AAPL", daily, now);
    const b = evaluateLive(v2, "AAPL", crashed, now);
    check(
      "unfinished-month prices cannot change a monthly-stoch-v2 decision",
      a.setup.buy === b.setup.buy && a.setup.confidence === b.setup.confidence && a.barTime === b.barTime && a.barTime! < monthStart,
    );
    const c = evaluateLive(STRATEGIES["monthly-v1"], "AAPL", daily, now);
    const d = evaluateLive(STRATEGIES["monthly-v1"], "AAPL", crashed, now);
    check("monthly-v1 rollback still reads the unfinished bar (as deployed before)", c.setup.stoch !== d.setup.stoch);
    let leaks = 0;
    for (const s of universe.series.slice(0, 120)) {
      const ev = evaluateBars(completedDaily(s.daily, "month", now), v2.rule);
      for (const bar of ev) if (bar.time >= monthStart) leaks++;
    }
    check("no evaluated monthly bar ends inside the current month (120 symbols)", leaks === 0);
  }

  // 3. Sizing and cash caps.
  {
    let bad = 0;
    for (let c = 78; c <= 100; c++) {
      for (const cash of [0, 49.99, 50, 400, 3_000, 10_000]) {
        for (const spec of [v2.sizing, { kind: "fixed", fraction: 0.2 } as const, { kind: "confidence-capped", cap: 0.2 } as const]) {
          const d = positionDollars(spec, c, 10_000, cash);
          if (d > cash + 1e-9 || (d > 0 && d < 50) || Math.abs(Math.round(d * 100) - d * 100) > 1e-6) bad++;
        }
      }
    }
    check("position size never exceeds cash, never under $50, whole cents", bad === 0);
    check("confidence sizing is 12% at 78 and 62% at 100", positionDollars(v2.sizing, 78, 10_000, 10_000) === 1200 && positionDollars(v2.sizing, 100, 10_000, 10_000) === 6200);
  }

  // 4. Repeated signals: one entry per signal run under episode re-entry.
  {
    let tested = 0;
    let ok = 0;
    for (const s of universe.series) {
      const bars = evaluateBars(completedDaily(s.daily, "month", Date.UTC(2026, 11, 12)), v2.rule);
      for (let i = 1; i < bars.length - 1; i++) {
        if (!(bars[i].buy && bars[i + 1].buy && !bars[i - 1].buy)) continue;
        const entry = bars[i].time + 86_400_000;
        const cut = s.daily.filter((c) => c.time <= bars[i + 1].time);
        const now = bars[i + 1].time + 5 * 86_400_000;
        const again = evaluateLive(v2, s.symbol, cut, now, entry);
        const fresh = evaluateLive(v2, s.symbol, cut, now, null);
        tested++;
        if (!again.setup.buy && again.signalBuy && fresh.setup.buy) ok++;
      }
      if (tested >= 25) break;
    }
    check("a ticker is not re-bought while its monthly signal run continues", tested > 0 && ok === tested, `${ok}/${tested} runs`);
    const reentered = evaluateLive(w1, "AAPL", bySymbol.get("AAPL")!, Date.now(), Date.now());
    check("weekly-v1 rollback keeps its deployed every-bar re-entry", reentered.armed);
  }

  // 5. Session gate.
  {
    const wed10 = etWallTime(2026, 12, 9, 10, 0);
    check(
      "finished-bar entries only in the regular session on a fresh quote",
      entryWindowOpen(v2, wed10, wed10 - 60_000) &&
        !entryWindowOpen(v2, wed10, wed10 - 30 * 60_000) &&
        !entryWindowOpen(v2, etWallTime(2026, 12, 12, 11, 0), etWallTime(2026, 12, 12, 11, 0)) &&
        !entryWindowOpen(v2, etWallTime(2026, 12, 9, 8, 0), etWallTime(2026, 12, 9, 8, 0)) &&
        entryWindowOpen(w1, etWallTime(2026, 12, 12, 11, 0), null),
    );
  }

  // 6. Cache: same input hits, a corrected candle or a new bar misses, decisions unchanged.
  {
    clearEvalCache();
    const daily = bySymbol.get("MSFT")!;
    const now = daily.at(-1)!.time + 3_600_000;
    const first = evaluateLive(v2, "MSFT", daily, now);
    const second = evaluateLive(v2, "MSFT", daily, now);
    check("identical input is served from the cache", evalCacheStats.hits === 1 && evalCacheStats.misses === 1 && JSON.stringify(first) === JSON.stringify(second));
    const corrected = daily.map((c, i) => (i === 100 ? { ...c, close: c.close * 1.01 } : c));
    evaluateLive(v2, "MSFT", corrected, now);
    check("a corrected historical candle invalidates the entry", evalCacheStats.misses === 2);
    const later = daily.at(-1)!.time + 25 * 86_400_000;
    const extra = [...daily, { ...daily.at(-1)!, time: daily.at(-1)!.time + 24 * 86_400_000 }];
    evaluateLive(v2, "MSFT", extra, later);
    check("a newly finished month invalidates the entry", evalCacheStats.misses === 3);
    let diffs = 0;
    for (const s of universe.series.slice(0, 200)) {
      const t = s.daily.at(-1)!.time + 3_600_000;
      clearEvalCache();
      const cold = evaluateLive(v2, s.symbol, s.daily, t);
      const warm = evaluateLive(v2, s.symbol, s.daily, t);
      const direct = evaluateBars(completedDaily(s.daily, "month", t), v2.rule).at(-1);
      if (JSON.stringify(cold) !== JSON.stringify(warm) || (direct && direct.buy !== cold.signalBuy && t - direct.time < 45 * 86_400_000)) diffs++;
    }
    check("cached decisions equal uncached decisions (200 symbols)", diffs === 0);
  }

  // 7. Paper book: duplicates, exit priority, switching and rollback with open lots.
  {
    const { reconcilePaper, listPaperOrders, bookState, markOpen } = await import("../src/lib/paper");
    const { sql } = await import("../src/lib/db");
    const buy = (confidence = 90) => ({ ...evaluateLive(v2, "AAPL", bySymbol.get("AAPL")!, Date.now()).setup, buy: true, confidence });
    const at = Date.now() - 60_000;

    setActiveStrategyForTests("weekly-v1");
    const both = await Promise.all([
      reconcilePaper({ symbol: "AAA", name: "A", price: 100, priceTime: at, profitPct: 5, stopPct: null, setup: buy(), news: quiet }),
      reconcilePaper({ symbol: "AAA", name: "A", price: 100, priceTime: at, profitPct: 5, stopPct: null, setup: buy(), news: quiet }),
    ]);
    let orders = await listPaperOrders();
    check("two simultaneous buys of one ticker fill once", orders.filter((o) => o.symbol === "AAA").length === 1 && both.filter((r) => r.state === "opened").length === 1);
    const legacy = orders.find((o) => o.symbol === "AAA")!;
    check("a lot opened under weekly-v1 records weekly-v1", legacy.strategyId === "weekly-v1");
    await sql("update paper_orders set target_price = 104 where id = $1", [legacy.id]);
    const before = JSON.stringify(await sql("select * from paper_orders order by id"));

    setActiveStrategyForTests("monthly-stoch-v2");
    check("switching does not rewrite existing lots", JSON.stringify(await sql("select * from paper_orders order by id")) === before);
    await markOpen("AAA", 104.5, at + 1_000, 5, null);
    orders = await listPaperOrders();
    const exited = orders.find((o) => o.id === legacy.id)!;
    check("an old lot keeps its stored target after the switch", exited.status === "closed" && exited.exitReason === "profit" && exited.strategyId === "weekly-v1");

    await reconcilePaper({ symbol: "BBB", name: "B", price: 50, priceTime: at, profitPct: 5, stopPct: null, setup: buy(), news: quiet });
    await reconcilePaper({ symbol: "BBB", name: "B", price: 55, priceTime: at + 2_000, profitPct: 5, stopPct: null, setup: { ...buy(), buy: false }, news: adverse });
    orders = await listPaperOrders();
    const bbb = orders.find((o) => o.symbol === "BBB")!;
    check("a new lot records monthly-stoch-v2", bbb.strategyId === "monthly-stoch-v2");
    check("target beats news when both trigger on one quote", bbb.exitReason === "profit");

    await reconcilePaper({ symbol: "CCC", name: "C", price: 20, priceTime: at, profitPct: 5, stopPct: null, setup: buy(), news: quiet });
    await reconcilePaper({ symbol: "CCC", name: "C", price: 19, priceTime: at + 3_000, profitPct: 5, stopPct: null, setup: { ...buy(), buy: false }, news: adverse });
    orders = await listPaperOrders();
    check("an adverse headline sells a lot below its target", orders.find((o) => o.symbol === "CCC")!.exitReason === "news");

    await reconcilePaper({ symbol: "DDD", name: "D", price: 30, priceTime: at, profitPct: 5, stopPct: null, setup: buy(), news: quiet });
    await markOpen("DDD", 30.5, at + 4_000, 5, null);
    orders = await listPaperOrders();
    check("no time exit: a lot below target and without news stays open", orders.find((o) => o.symbol === "DDD")!.status === "open");

    const blocked = await reconcilePaper({ symbol: "EEE", name: "E", price: 10, priceTime: at, profitPct: 5, stopPct: null, setup: buy(), news: adverse });
    check("an adverse headline blocks a new buy", blocked.state === "avoid");

    const snapshot = JSON.stringify(await sql("select * from paper_orders order by id"));
    const cash = (await bookState()).cash;
    setActiveStrategyForTests("weekly-v1");
    const view = await bookState();
    check(
      "rollback to weekly-v1 changes no history and reports the rolled-back strategy",
      JSON.stringify(await sql("select * from paper_orders order by id")) === snapshot && view.cash === cash && view.strategy.id === "weekly-v1",
    );
    setActiveStrategyForTests(null);
    check("default active strategy is monthly-stoch-v2", activeStrategyId() === DEFAULT_STRATEGY_ID && DEFAULT_STRATEGY_ID === "monthly-stoch-v2");
  }

  // 8. Migration 004 labels pre-existing lots from their reasons and leaves everything else alone.
  {
    const db = new PGlite();
    for (const f of ["001", "002", "003"]) {
      const file = (await import("node:fs")).readdirSync("migrations").find((n) => n.startsWith(f))!;
      await db.exec(readFileSync(`migrations/${file}`, "utf8"));
    }
    const cols = "symbol, name, status, entry_price, entry_time, shares, reason";
    await db.query(`insert into paper_orders (${cols}) values ('LII','L','open',300,now(),1,'Bought. Weekly True Strength Index -12 near its low.')`);
    await db.query(`insert into paper_orders (${cols}) values ('AXON','A','closed',500,now(),1,'Monthly TSI and Stoch RSI at absolute lows.')`);
    const before = (await db.query("select id, symbol, status, entry_price, shares, reason from paper_orders order by id")).rows;
    await db.exec(readFileSync("migrations/004_strategy_ids.sql", "utf8"));
    await db.exec(readFileSync("migrations/004_strategy_ids.sql", "utf8"));
    const after = (await db.query<{ strategy_id: string }>("select id, symbol, status, entry_price, shares, reason, strategy_id from paper_orders order by id")).rows;
    check(
      "migration 004 backfills strategy ids, is repeatable, and keeps lots unchanged",
      after[0].strategy_id === "weekly-v1" &&
        after[1].strategy_id === "monthly-v1" &&
        JSON.stringify(after.map((row) => Object.fromEntries(Object.entries(row).filter(([k]) => k !== "strategy_id")))) === JSON.stringify(before),
    );
    await db.close();
  }

  // 9. Entry day and same-day ranking, through the real scanner with a pretend clock.
  {
    const daily = universe.series.map((s) => s.daily).find((d) => {
      const bars = evaluateBars(completedDaily(d, "month", Date.UTC(2026, 11, 5)), v2.rule);
      return bars.at(-1)?.buy;
    });
    if (!daily) {
      check("entry day rule", false, "no November monthly-stoch-v2 signal in the snapshot");
    } else {
      const dec = daily.filter((c) => c.time >= Date.UTC(2026, 11, 1, 12));
      const cut = (n: number) => daily.filter((c) => c.time <= dec[n].time);
      const day1 = evaluateLive(v2, "X", cut(0), dec[0].time + 3_600_000);
      const day2 = evaluateLive(v2, "X", cut(1), dec[1].time + 3_600_000);
      check(
        "finished-bar buys only on the first session after the bar",
        day1.setup.buy && day1.entryDay && day2.signalBuy && !day2.entryDay && !day2.setup.buy,
      );
    }

    const { executeSymbols, setMarketFetcher } = await import("../src/lib/scan");
    const { listPaperOrders, bookState } = await import("../src/lib/paper");
    const { sql } = await import("../src/lib/db");
    await sql("update paper_orders set status = 'closed', exit_price = entry_price, exit_time = now(), exit_reason = 'test' where status = 'open'");
    const before = new Set((await listPaperOrders()).map((o) => o.id));
    const clock = etWallTime(2026, 12, 1, 10, 0);
    const realNow = Date.now;
    const realFetch = globalThis.fetch;
    Date.now = () => clock;
    globalThis.fetch = (async () => new Response("", { status: 503 })) as typeof fetch;
    setMarketFetcher(async (yahoo, _i, range) => {
      const d = universe.series.find((s) => s.yahoo === yahoo)?.daily.filter((c) => c.time <= clock);
      if (!d?.length) return null;
      const last = d.at(-1)!;
      return { candles: range === "5d" ? d.slice(-5) : d, quote: { price: last.close, time: clock - 60_000, changePct: 0, currency: "USD" } };
    });
    try {
      await executeSymbols(universe.series.map((s) => s.symbol));
    } finally {
      Date.now = realNow;
      globalThis.fetch = realFetch;
      setMarketFetcher(null);
    }
    const opened = (await listPaperOrders()).filter((o) => !before.has(o.id)).sort((a, b) => a.id - b.id);
    const ranked = opened.every(
      (o, i) => i === 0 || (opened[i - 1].confidence ?? 0) > (o.confidence ?? 0) ||
        ((opened[i - 1].confidence ?? 0) === (o.confidence ?? 0) && (opened[i - 1].entryRsi ?? 50) <= (o.entryRsi ?? 50)),
    );
    const view = await bookState();
    check(
      "first-session scan buys in confidence order, within 10 slots and cash",
      opened.length > 0 && opened.length <= 10 && ranked && view.cash >= 0 && opened.every((o) => o.strategyId === "monthly-stoch-v2"),
      `${opened.length} buys: ${opened.map((o) => `${o.symbol} ${o.confidence}`).join(", ")}; cash $${view.cash.toFixed(2)}`,
    );
  }

  console.log(failed ? `\n${failed} check(s) failed` : "\nAll strategy checks passed");
  process.exit(failed ? 1 : 0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
