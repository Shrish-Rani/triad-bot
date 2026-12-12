import { etParts } from "../time";

/** New York calendar date of an instant, as YYYY-MM-DD. */
export function etDate(ms: number): string {
  const { year, month, day } = etParts(ms);
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}
