import { readFileSync } from "node:fs";
import path from "node:path";

export type Company = {
  symbol: string;
  yahoo: string;
  name: string;
  sector: string;
};

const ALIASES: Record<string, string[]> = {
  GOOGL: ["google", "alphabet"],
  GOOG: ["google", "alphabet"],
  META: ["facebook"],
  "BRK.B": ["berkshire"],
  "BF.B": ["brown-forman", "forman"],
  QQQ: ["qqq", "invesco", "nasdaq-100"],
  "^IXIC": ["nasdaq", "ixic", "composite"],
};

const EXTRA: Company[] = [
  {
    symbol: "QQQ",
    yahoo: "QQQ",
    name: "Invesco QQQ Trust",
    sector: "Nasdaq-100 ETF",
  },
  {
    symbol: "^IXIC",
    yahoo: "^IXIC",
    name: "Nasdaq Composite",
    sector: "Index",
  },
];

let cached: Company[] | null = null;

function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += c;
      continue;
    }
    if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(cell);
      cell = "";
    } else if (c === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else if (c !== "\r") cell += c;
  }
  if (cell.length || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

export function loadSp500(): Company[] {
  if (cached) return cached;
  const file = path.join(process.cwd(), "data", "sp500.csv");
  const rows = parseCsv(readFileSync(file, "utf8"));
  const header = rows[0]?.map((h) => h.trim()) ?? [];
  const s = header.indexOf("Symbol");
  const n = header.indexOf("Security");
  const g = header.indexOf("GICS Sector");
  cached = rows
    .slice(1)
    .filter((r) => r[s] && r[n])
    .map((r) => {
      const symbol = r[s].trim();
      return {
        symbol,
        yahoo: symbol.replaceAll(".", "-"),
        name: r[n].trim(),
        sector: (r[g] ?? "").trim(),
      };
    });
  const seen = new Set(cached.map((company) => company.symbol.toUpperCase()));
  cached = [...EXTRA.filter((company) => !seen.has(company.symbol.toUpperCase())), ...cached];
  return cached;
}

export function findCompany(symbol: string): Company | null {
  const key = symbol.trim().toUpperCase();
  return loadSp500().find((c) => c.symbol.toUpperCase() === key) ?? null;
}

const STOP = new Set([
  "inc",
  "incorporated",
  "corp",
  "corporation",
  "co",
  "company",
  "plc",
  "class",
  "the",
  "group",
  "holdings",
  "ltd",
  "limited",
  "common",
  "stock",
]);

export function nameNeedles(company: Company): string[] {
  const cleaned = company.name
    .toLowerCase()
    .replace(/\(.*?\)/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  const words = cleaned
    .split(/\s+/)
    .filter((w) => w.length >= 4 && !STOP.has(w));
  const ticker = company.symbol.toLowerCase().replaceAll(".", "").replaceAll("^", "");
  const aliases = ALIASES[company.symbol] ?? [];
  const shortName = cleaned.length <= 5 ? [cleaned.replace(/\s+/g, "")] : [];
  return Array.from(new Set([ticker, ...words, ...aliases, ...shortName]));
}
