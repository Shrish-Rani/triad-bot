import type { Company } from "./sp500";
import { nameNeedles } from "./sp500";
import type { Headline } from "./yahoo";

const NEGATIVE = [
  "affair",
  "scandal",
  "fraud",
  "indict",
  "arrest",
  "criminal",
  "investigation",
  "probe",
  "lawsuit",
  "sued",
  "bankrupt",
  "chapter 11",
  "default",
  "recall",
  "ousted",
  "fired",
  "plunge",
  "plunged",
  "plunges",
  "crashed",
  "crash",
  "guidance cut",
  "misses estimates",
  "missed estimates",
  "downgrade",
  "downgraded",
  "layoff",
  "layoffs",
  "restatement",
  "delist",
  "data breach",
  "hacked",
  "allegation",
  "alleged",
  "accused",
  "misconduct",
  "embezzl",
  "bribe",
  "short report",
  "securities fraud",
  "steps down",
  "stepped down",
  "resigns",
  "resigned",
  "convicted",
  "guilty",
  "sec charges",
  "accounting irregular",
];

const POSITIVE = [
  "reinstat",
  "rebound",
  "surges",
  "surged",
  "surge",
  "climbs",
  "rallies",
  "rallied",
  "beats estimates",
  "beat estimates",
  "upgraded",
  "upgrade",
  "record high",
  "raises guidance",
  "acquitted",
  "cleared",
  "exonerat",
  "snaps back",
];

export type NewsRead = {
  status: "clear" | "adverse" | "quiet";
  headline: Headline | null;
  relevant: Headline[];
};

function mentions(title: string, needles: string[]): boolean {
  return needles.some((needle) => {
    if (needle.length >= 6) return title.toLowerCase().includes(needle);
    return new RegExp(`(?:^|[^a-z0-9])${needle}(?:$|[^a-z0-9])`, "i").test(
      title,
    );
  });
}

function tone(title: string): "bad" | "good" | "neutral" {
  const t = title.toLowerCase();
  const bad = NEGATIVE.some((w) => t.includes(w));
  const good = POSITIVE.some((w) => t.includes(w));
  if (bad && !good) return "bad";
  if (good && !bad) return "good";
  return "neutral";
}

const FRESH_MS = 16 * 60 * 60 * 1000;

export function readNews(company: Company, headlines: Headline[], now = Date.now()): NewsRead {
  const needles = nameNeedles(company);
  const relevant = headlines
    .filter(
      (h) =>
        h.time <= now + 5 * 60_000 &&
        now - h.time <= FRESH_MS &&
        mentions(h.title, needles),
    )
    .sort((a, b) => b.time - a.time);

  const adverse = relevant.find((h) => tone(h.title) === "bad") ?? null;
  if (adverse) return { status: "adverse", headline: adverse, relevant };
  return {
    status: relevant.length ? "clear" : "quiet",
    headline: relevant[0] ?? null,
    relevant,
  };
}
