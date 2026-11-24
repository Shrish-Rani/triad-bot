import type { Company } from "./sp500";
import { nameNeedles } from "./sp500";
import type { Headline } from "./yahoo";

const FRESH_MS = 16 * 60 * 60 * 1000;

function mentions(title: string, needles: string[]): boolean {
  return needles.some((needle) => {
    if (needle.length >= 6) return title.toLowerCase().includes(needle);
    return new RegExp(`(?:^|[^a-z0-9])${needle}(?:$|[^a-z0-9])`, "i").test(title);
  });
}

function decode(text: string): string {
  return text
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .trim();
}

/** Company headlines from the last 16 hours. Older stories are dropped. */
export async function fetchFreshNews(company: Company): Promise<Headline[]> {
  const label = company.name.replace(/\(.*?\)/g, "").trim();
  const query = `"${label}" stock when:1d`;
  const url = `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=en-US&gl=US&ceid=US:en`;
  try {
    const res = await fetch(url, {
      headers: { "user-agent": "Mozilla/5.0", accept: "application/rss+xml, application/xml, text/xml" },
      cache: "no-store",
      signal: AbortSignal.timeout(12_000),
    });
    if (!res.ok) return [];
    const xml = await res.text();
    const needles = nameNeedles(company);
    const now = Date.now();
    const blocks = xml.split("<item>").slice(1);
    const headlines: Headline[] = [];
    for (const block of blocks) {
      const title = decode(block.match(/<title>([\s\S]*?)<\/title>/)?.[1] ?? "");
      const link = decode(block.match(/<link>([\s\S]*?)<\/link>/)?.[1] ?? "");
      const pub = block.match(/<pubDate>([\s\S]*?)<\/pubDate>/)?.[1]?.trim() ?? "";
      const source = decode(block.match(/<source[^>]*>([\s\S]*?)<\/source>/)?.[1] ?? "Google News");
      const time = Date.parse(pub);
      if (!title || !Number.isFinite(time)) continue;
      if (time > now + 5 * 60_000) continue;
      if (now - time > FRESH_MS) continue;
      if (!mentions(title, needles)) continue;
      headlines.push({
        title,
        publisher: source,
        time,
        link: link.startsWith("https://") ? link : "",
      });
    }
    headlines.sort((a, b) => b.time - a.time);
    return headlines.slice(0, 6);
  } catch {
    return [];
  }
}
