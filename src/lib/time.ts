const ET = "America/New_York";

type EtParts = { year: number; month: number; day: number; key: string };

const dateFormat = new Intl.DateTimeFormat("en-US", {
  timeZone: ET,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
/** Candle timestamps repeat across every symbol and bar grouping; bounded so it cannot grow forever. */
const partsMemo = new Map<number, EtParts>();
const MEMO_LIMIT = 50_000;

export function etParts(ms: number): EtParts {
  const hit = partsMemo.get(ms);
  if (hit) return { ...hit };
  const parts = Object.fromEntries(
    dateFormat.formatToParts(new Date(ms)).map((p) => [p.type, p.value]),
  );
  const year = Number(parts.year);
  const month = Number(parts.month);
  const day = Number(parts.day);
  const out = { year, month, day, key: `${year}-${parts.month}-${parts.day}` };
  if (partsMemo.size >= MEMO_LIMIT) partsMemo.clear();
  partsMemo.set(ms, out);
  return { ...out };
}

/** Monday-start week key in America/New_York. */
export function etWeekKey(ms: number): string {
  const { year, month, day } = etParts(ms);
  const date = new Date(Date.UTC(year, month - 1, day));
  const weekday = (date.getUTCDay() + 6) % 7;
  date.setUTCDate(date.getUTCDate() - weekday + 3);
  const isoYear = date.getUTCFullYear();
  const firstThursday = new Date(Date.UTC(isoYear, 0, 4));
  const week =
    1 +
    Math.round(
      ((date.getTime() - firstThursday.getTime()) / 86_400_000 -
        3 +
        ((firstThursday.getUTCDay() + 6) % 7)) /
        7,
    );
  return `${isoYear}-W${String(week).padStart(2, "0")}`;
}

export function etMonthKey(ms: number): string {
  const { year, month } = etParts(ms);
  return `${year}-${String(month).padStart(2, "0")}`;
}

/** UTC instant for a wall-clock time in America/New_York. */
export function etWallTime(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second = 0,
): number {
  const desired = Date.UTC(year, month - 1, day, hour, minute, second);
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone: ET,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  const read = (ms: number) => {
    const p = Object.fromEntries(
      fmt.formatToParts(new Date(ms)).map((x) => [x.type, x.value]),
    );
    return Date.UTC(
      Number(p.year),
      Number(p.month) - 1,
      Number(p.day),
      Number(p.hour),
      Number(p.minute),
      Number(p.second),
    );
  };
  return desired - (read(desired) - desired);
}

/** Cash-session close on the same New York date as `ms`. */
export function sessionCloseEt(ms: number): number {
  const { year, month, day } = etParts(ms);
  return etWallTime(year, month, day, 16, 0, 0);
}

export function formatExactEt(ms: number): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: ET,
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
    timeZoneName: "short",
  }).format(new Date(ms));
}

export function formatDayEt(ms: number): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: ET,
    month: "short",
    day: "numeric",
  }).format(new Date(ms));
}
