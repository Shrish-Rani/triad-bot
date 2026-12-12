/**
 * The strategy code builds a new Intl.DateTimeFormat for every date it buckets.
 * Replaying it bar by bar over ten years makes that the whole runtime, so this
 * reuses formatters with identical arguments and memoizes their output per instant.
 * Formatting results are unchanged.
 */
const Original = Intl.DateTimeFormat;
const formatters = new Map<string, Intl.DateTimeFormat>();

function cached(locales?: string | string[], options?: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = JSON.stringify([locales ?? null, options ?? null]);
  const hit = formatters.get(key);
  if (hit) return hit;
  const formatter = new Original(locales, options);
  const parts = new Map<number, Intl.DateTimeFormatPart[]>();
  const text = new Map<number, string>();
  const formatToParts = formatter.formatToParts.bind(formatter);
  const format = formatter.format.bind(formatter);
  Object.defineProperty(formatter, "formatToParts", {
    value: (date?: Date | number) => {
      const ms = date == null ? Date.now() : typeof date === "number" ? date : date.getTime();
      let out = parts.get(ms);
      if (!out) {
        out = formatToParts(ms);
        parts.set(ms, out);
      }
      return out.map((part) => ({ ...part }));
    },
  });
  Object.defineProperty(formatter, "format", {
    value: (date?: Date | number) => {
      const ms = date == null ? Date.now() : typeof date === "number" ? date : date.getTime();
      let out = text.get(ms);
      if (out == null) {
        out = format(ms);
        text.set(ms, out);
      }
      return out;
    },
  });
  formatters.set(key, formatter);
  return formatter;
}

export function installIntlCache() {
  const Patched = function (this: unknown, locales?: string | string[], options?: Intl.DateTimeFormatOptions) {
    return cached(locales, options);
  } as unknown as typeof Intl.DateTimeFormat;
  Object.assign(Patched, Original);
  Patched.supportedLocalesOf = Original.supportedLocalesOf;
  Object.defineProperty(Intl, "DateTimeFormat", { value: Patched, configurable: true, writable: true });
}

export function uninstallIntlCache() {
  Object.defineProperty(Intl, "DateTimeFormat", { value: Original, configurable: true, writable: true });
}
