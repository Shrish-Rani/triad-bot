import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { BarEval } from "../../src/lib/strategy/rules";
import type { SizingSpec } from "../../src/lib/strategy/sizing";
import type { Candle } from "../../src/lib/types";
import { addDays, etDate, type Universe } from "../time-limit/data";
import { confidenceRanker, simulate, summarize, withSignals, type Market, type Ranker, type Signal, type Summary } from "./engine";
import { labelSignal, LABEL_DAYS, sessionIndex } from "./labels";
import type { Evals } from "./signals";
import type { AllEvals, Family } from "./stages";
import { EXECS, medianOf, PRIMARY, runSuite, type SuiteResult } from "./suite";

export const FEATURES = [
  "tsi", "tsiChange", "tsiMinusSignal", "stoch", "stochChange", "rsi", "rsiAboveLow",
  "tsiVsLongLimit", "stochVsLongLimit", "tsiVsShortLimit", "stochVsShortLimit",
  "ret63", "vol63", "aboveLow252", "spyVsSma200", "spyRet63", "confidence",
] as const;
export const FOLD_YEARS = [2021, 2022, 2023, 2024, 2025, 2026];
const LAMBDAS = [100, 10, 1];

type Row = { symbol: string; id: string; date: string; deadline: string; x: (number | null)[]; y: 0 | 1 | null };
type SpyRow = { date: string; close: number };

function spySeries(): SpyRow[] {
  const rows = JSON.parse(readFileSync(path.join(process.cwd(), "research/strategy-upgrade/data/SPY.json"), "utf8")) as { time: number; close: number }[];
  return rows.map((r) => ({ date: etDate(r.time), close: r.close }));
}

function dailyFeatures(daily: Candle[], d: number) {
  if (d < 252) return { ret63: null, vol63: null, aboveLow252: null };
  const ret63 = daily[d].close / daily[d - 63].close - 1;
  const logs: number[] = [];
  for (let i = d - 62; i <= d; i++) logs.push(Math.log(daily[i].close / daily[i - 1].close));
  const mean = logs.reduce((s, v) => s + v, 0) / logs.length;
  const vol63 = Math.sqrt(logs.reduce((s, v) => s + (v - mean) ** 2, 0) / (logs.length - 1)) * Math.sqrt(252);
  let low = Infinity;
  for (let i = d - 251; i <= d; i++) low = Math.min(low, daily[i].low);
  return { ret63, vol63, aboveLow252: daily[d].close / low - 1 };
}

/** Feature values known at the signal bar's close. */
export function features(e: BarEval, prev: BarEval | undefined, daily: Candle[], spy: SpyRow[], spyIdx: number): (number | null)[] {
  const diff = (a: number | null, b: number | null | undefined) => (a == null || b == null ? null : a - b);
  const df = dailyFeatures(daily, e.lastDaily);
  let spyVsSma200: number | null = null;
  let spyRet63: number | null = null;
  if (spyIdx >= 200) {
    let sum = 0;
    for (let i = spyIdx - 199; i <= spyIdx; i++) sum += spy[i].close;
    spyVsSma200 = spy[spyIdx].close / (sum / 200) - 1;
    spyRet63 = spy[spyIdx].close / spy[spyIdx - 63].close - 1;
  }
  return [
    e.tsi, diff(e.tsi, prev?.tsi), diff(e.tsi, e.tsiSignal), e.stoch, diff(e.stoch, prev?.stoch), e.rsi, diff(e.rsi, e.rsiLow),
    diff(e.tsi, e.tsiLongLimit), diff(e.stoch, e.stochLongLimit), diff(e.tsi, e.tsiShortLimit), diff(e.stoch, e.stochShortLimit),
    df.ret63, df.vol63, df.aboveLow252, spyVsSma200, spyRet63, e.confidence,
  ];
}

export function buildRows(market: Market, universe: Universe, evals: Evals, signals: Record<string, Signal[]>, dataEnd: string): Row[] {
  const spy = spySeries();
  const index = sessionIndex(market);
  const daily = new Map(universe.series.map((s) => [s.symbol, s.daily]));
  const rows: Row[] = [];
  for (const [symbol, list] of Object.entries(signals)) {
    const byIndex = new Map(evals[symbol].map((e, n) => [e.index, n]));
    for (const s of list) {
      if (!s.buy) continue;
      const n = byIndex.get(s.index)!;
      const e = evals[symbol][n];
      let lo = 0;
      let hi = spy.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (spy[mid].date <= s.date) lo = mid + 1;
        else hi = mid;
      }
      const label = labelSignal(market, symbol, s, dataEnd, index);
      rows.push({
        symbol,
        id: s.id,
        date: s.date,
        deadline: label.entryDate ? addDays(label.entryDate, LABEL_DAYS) : "9999-12-31",
        x: features(e, evals[symbol][n - 1], daily.get(symbol)!, spy, lo - 1),
        y: label.hit == null ? null : label.hit ? 1 : 0,
      });
    }
  }
  return rows.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
}

export type Model = { means: number[]; stds: number[]; weights: number[]; intercept: number; lambda: number };

function standardize(rows: Row[]) {
  const k = FEATURES.length;
  const means = Array(k).fill(0);
  const stds = Array(k).fill(1);
  for (let j = 0; j < k; j++) {
    const vals = rows.map((r) => r.x[j]).filter((v): v is number => v != null && Number.isFinite(v));
    const m = vals.reduce((s, v) => s + v, 0) / Math.max(1, vals.length);
    const sd = Math.sqrt(vals.reduce((s, v) => s + (v - m) ** 2, 0) / Math.max(1, vals.length - 1));
    means[j] = m;
    stds[j] = sd > 1e-12 ? sd : 1;
  }
  return { means, stds };
}

const z = (x: (number | null)[], means: number[], stds: number[]) => x.map((v, j) => (v == null || !Number.isFinite(v) ? 0 : (v - means[j]) / stds[j]));

function solve(a: number[][], b: number[]): number[] {
  const n = b.length;
  const m = a.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(m[r][c]) > Math.abs(m[p][c])) p = r;
    [m[c], m[p]] = [m[p], m[c]];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = m[r][c] / m[c][c];
      for (let k = c; k <= n; k++) m[r][k] -= f * m[c][k];
    }
  }
  return m.map((row, i) => row[n] / row[i]);
}

/** Ridge-penalized logistic regression by Newton's method; the intercept is not penalized. */
export function fitLogistic(rows: Row[], lambda: number): Model {
  const { means, stds } = standardize(rows);
  const X = rows.map((r) => [1, ...z(r.x, means, stds)]);
  const y = rows.map((r) => r.y!);
  const k = X[0].length;
  let w = Array(k).fill(0);
  for (let iter = 0; iter < 25; iter++) {
    const g = Array(k).fill(0);
    const H = Array.from({ length: k }, () => Array(k).fill(0));
    X.forEach((xi, i) => {
      const p = 1 / (1 + Math.exp(-xi.reduce((s, v, j) => s + v * w[j], 0)));
      const wt = p * (1 - p);
      for (let a = 0; a < k; a++) {
        g[a] += (p - y[i]) * xi[a];
        for (let b = a; b < k; b++) H[a][b] += wt * xi[a] * xi[b];
      }
    });
    for (let a = 0; a < k; a++) {
      for (let b = 0; b < a; b++) H[a][b] = H[b][a];
      if (a > 0) {
        H[a][a] += lambda;
        g[a] += lambda * w[a];
      }
    }
    const step = solve(H, g);
    w = w.map((v, j) => v - step[j]);
    if (Math.max(...step.map(Math.abs)) < 1e-8) break;
  }
  return { means, stds, intercept: w[0], weights: w.slice(1), lambda };
}

export function predict(model: Model, x: (number | null)[]): number {
  const zx = z(x, model.means, model.stds);
  return 1 / (1 + Math.exp(-(model.intercept + zx.reduce((s, v, j) => s + v * model.weights[j], 0))));
}

const logLoss = (p: number[], y: number[]) =>
  -p.reduce((s, pi, i) => s + (y[i] ? Math.log(Math.max(pi, 1e-9)) : Math.log(Math.max(1 - pi, 1e-9))), 0) / Math.max(1, p.length);

/** Picks the ridge strength on a purged, time-ordered split inside the training rows only. */
function chooseLambda(train: Row[]): number {
  const dates = train.map((r) => r.date);
  const cut = dates[Math.floor(dates.length * 0.75)];
  const inner = train.filter((r) => r.deadline < cut);
  const val = train.filter((r) => r.date >= cut);
  if (inner.length < 50 || val.length < 20) return LAMBDAS[0];
  let best = LAMBDAS[0];
  let bestLoss = Infinity;
  for (const lambda of LAMBDAS) {
    const m = fitLogistic(inner, lambda);
    const loss = logLoss(val.map((r) => predict(m, r.x)), val.map((r) => r.y!));
    if (loss < bestLoss) {
      bestLoss = loss;
      best = lambda;
    }
  }
  return best;
}

export function auc(p: number[], y: number[]): number | null {
  const pos = p.filter((_, i) => y[i] === 1);
  const neg = p.filter((_, i) => y[i] === 0);
  if (!pos.length || !neg.length) return null;
  const all = p.map((v, i) => ({ v, y: y[i] })).sort((a, b) => a.v - b.v);
  let rank = 0;
  let sumPos = 0;
  for (let i = 0; i < all.length; ) {
    let j = i;
    while (j < all.length && all[j].v === all[i].v) j++;
    const avg = (i + j + 1) / 2;
    for (let k = i; k < j; k++) if (all[k].y === 1) sumPos += avg;
    rank = j;
    i = j;
  }
  void rank;
  return (sumPos - (pos.length * (pos.length + 1)) / 2) / (pos.length * neg.length);
}

export type FoldPrediction = { symbol: string; id: string; date: string; fold: number; p: number; y: 0 | 1 | null; trainRows: number; lambda: number };

export function walkForward(rows: Row[]) {
  const preds: FoldPrediction[] = [];
  const folds: { year: number; trainRows: number; trainPositives: number; lambda: number; testRows: number; testLabeled: number; auc: number | null; brier: number | null; baseBrier: number | null }[] = [];
  for (const year of FOLD_YEARS) {
    const start = `${year}-01-01`;
    const train = rows.filter((r) => r.y != null && r.deadline < start);
    const test = rows.filter((r) => r.date >= start && r.date <= `${year}-12-31`);
    if (train.length < 100 || new Set(train.map((r) => r.y)).size < 2) {
      folds.push({ year, trainRows: train.length, trainPositives: train.filter((r) => r.y === 1).length, lambda: NaN, testRows: test.length, testLabeled: 0, auc: null, brier: null, baseBrier: null });
      continue;
    }
    const lambda = chooseLambda(train);
    const model = fitLogistic(train, lambda);
    const base = train.filter((r) => r.y === 1).length / train.length;
    const ps = test.map((r) => predict(model, r.x));
    test.forEach((r, i) => preds.push({ symbol: r.symbol, id: r.id, date: r.date, fold: year, p: ps[i], y: r.y, trainRows: train.length, lambda }));
    const labeled = test.map((r, i) => ({ p: ps[i], y: r.y })).filter((r) => r.y != null) as { p: number; y: 0 | 1 }[];
    folds.push({
      year,
      trainRows: train.length,
      trainPositives: train.filter((r) => r.y === 1).length,
      lambda,
      testRows: test.length,
      testLabeled: labeled.length,
      auc: auc(labeled.map((r) => r.p), labeled.map((r) => r.y)),
      brier: labeled.length ? labeled.reduce((s, r) => s + (r.p - r.y) ** 2, 0) / labeled.length : null,
      baseBrier: labeled.length ? labeled.reduce((s, r) => s + (base - r.y) ** 2, 0) / labeled.length : null,
    });
  }
  const labeled = preds.filter((p) => p.y != null) as (FoldPrediction & { y: 0 | 1 })[];
  const sorted = [...labeled].sort((a, b) => a.p - b.p);
  const bins = Array.from({ length: 5 }, (_, b) => {
    const slice = sorted.slice(Math.floor((b * sorted.length) / 5), Math.floor(((b + 1) * sorted.length) / 5));
    return {
      bin: b + 1,
      n: slice.length,
      meanPredicted: slice.reduce((s, r) => s + r.p, 0) / Math.max(1, slice.length),
      observedRate: slice.reduce((s, r) => s + r.y, 0) / Math.max(1, slice.length),
    };
  });
  const maxGap = Math.max(...bins.map((b) => Math.abs(b.meanPredicted - b.observedRate)));
  return {
    preds,
    folds,
    pooledAuc: auc(labeled.map((r) => r.p), labeled.map((r) => r.y)),
    calibration: bins,
    calibrated: maxGap <= 0.05,
    maxCalibrationGap: maxGap,
  };
}

type MlInput = {
  market: Market;
  universe: Universe;
  all: AllEvals;
  dataEnd: string;
  finalists: SuiteResult[];
  sizing: Record<Family, SizingSpec>;
  chosen: Record<Family, { option: string; signals: Record<string, Signal[]>; reentry: "episode" | "every"; changes: number }>;
  cHold: Partial<Record<Family, number | null>>;
};

export type MlTarget = {
  family: Family;
  sizingLabel: string;
  episodes: number;
  labeledRows: number;
  censoredRows: number;
  walk: ReturnType<typeof walkForward>;
  forwardYears: { year: number; confidence: number; model: number }[];
  span: Record<string, { confidence: Summary; model: Summary }>;
  hitRate: { confidence: number | null; model: number | null };
  decision: { median: boolean; dd: boolean; wins: number; auc: boolean; adopt: boolean };
};

function hitRate(s: Summary & { trades?: unknown }, trades: { exitReason: string }[]): number | null {
  void s;
  const closed = trades.filter((t) => t.exitReason !== "open at end");
  return closed.length ? closed.filter((t) => t.exitReason.startsWith("target")).length / closed.length : null;
}

export async function runMl(input: MlInput) {
  const targets: MlTarget[] = [];
  let candidate: SuiteResult | null = null;
  const log: FoldPrediction[] = [];
  for (const finalist of input.finalists.filter((f) => f.candidate.id.endsWith("-best"))) {
    const family = finalist.candidate.id.replace(/-best$/, "") as Family;
    const evals = family === "monthly" ? input.all.monthly : input.all.weekly;
    const rows = buildRows(input.market, input.universe, evals, finalist.candidate.signals, input.dataEnd);
    const walk = walkForward(rows);
    log.push(...walk.preds.map((p) => ({ ...p, symbol: `${family}:${p.symbol}` })));
    const prob = new Map(walk.preds.map((p) => [p.id, p.p]));
    const ranker: Ranker = (a, b) => {
      const pa = prob.get(a.signal.id);
      const pb = prob.get(b.signal.id);
      if (pa != null && pb != null && pa !== pb) return pb - pa;
      return confidenceRanker(a, b);
    };
    const prepared = withSignals(input.market, finalist.candidate.signals);
    const run = (from: string, to: string, r: Ranker | undefined, exec = EXECS[0]) =>
      simulate(prepared, {
        id: `ml-${family}-${from}`, from, to, holdDays: finalist.candidate.holdDays, fill: exec.fill, sizing: finalist.candidate.sizing,
        slippageBp: exec.slippageBp, targetFill: exec.targetFill, reentry: finalist.candidate.reentry, ranker: r,
      });
    const forwardYears = FOLD_YEARS.map((y) => {
      const to = y === 2026 ? input.dataEnd : `${y}-12-31`;
      return {
        year: y,
        confidence: summarize(run(`${y}-01-01`, to, undefined)).totalReturnPct,
        model: summarize(run(`${y}-01-01`, to, ranker)).totalReturnPct,
      };
    });
    const span: MlTarget["span"] = {};
    let hit = { confidence: null as number | null, model: null as number | null };
    for (const exec of EXECS) {
      const rc = run("2021-01-01", input.dataEnd, undefined, exec);
      const rm = run("2021-01-01", input.dataEnd, ranker, exec);
      span[exec.id] = { confidence: summarize(rc), model: summarize(rm) };
      if (exec.id === PRIMARY) hit = { confidence: hitRate(span[exec.id].confidence, rc.trades), model: hitRate(span[exec.id].model, rm.trades) };
    }
    const wins = forwardYears.filter((y) => y.model > y.confidence).length;
    const median = medianOf(forwardYears.map((y) => y.model)) > medianOf(forwardYears.map((y) => y.confidence));
    const dd = span[PRIMARY].model.maxDrawdownPct >= span[PRIMARY].confidence.maxDrawdownPct;
    const aucOk = (walk.pooledAuc ?? 0) >= 0.55;
    const decision = { median, dd, wins, auc: aucOk, adopt: median && dd && wins >= 4 && aucOk };
    let prevBuy = false;
    let episodes = 0;
    for (const list of Object.values(finalist.candidate.signals)) {
      prevBuy = false;
      for (const s of list) {
        if (s.buy && !prevBuy) episodes++;
        prevBuy = s.buy;
      }
    }
    targets.push({
      family,
      sizingLabel: JSON.stringify(finalist.candidate.sizing),
      episodes,
      labeledRows: rows.filter((r) => r.y != null).length,
      censoredRows: rows.filter((r) => r.y == null).length,
      walk,
      forwardYears,
      span,
      hitRate: hit,
      decision,
    });
    if (decision.adopt && !candidate) {
      candidate = runSuite(input.market, {
        ...finalist.candidate,
        id: `${family}-ml`,
        label: `${finalist.candidate.label} + logistic ranking (confidence ranking before 2021)`,
        ranker,
        changes: finalist.candidate.changes + 1,
      }, input.dataEnd);
    }
  }
  writeFileSync(
    path.join(process.cwd(), "research/strategy-upgrade/out/ml-predictions.csv"),
    ["family_symbol,signal_id,signal_date,fold,predicted,label", ...log.map((p) => `${p.symbol},${p.id},${p.date},${p.fold},${p.p.toFixed(6)},${p.y ?? ""}`)].join("\n") + "\n",
  );
  return { targets, candidate };
}
