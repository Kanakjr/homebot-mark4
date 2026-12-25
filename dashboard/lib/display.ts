/** Small wording helpers for what the pages show: days, series names and times. */

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * A short label for ISO days ("25 Dec"). Pass every day in the range: when they span two
 * years the year is added. Keep keying and sorting on the ISO day itself.
 */
export function dayLabeler(days: readonly string[]): (day: string) => string {
  const withYear = new Set(days.map((d) => d.slice(0, 4))).size > 1;
  return (day) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(day);
    if (!m || !MONTHS[Number(m[2]) - 1]) return day;
    return `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]}${withYear ? ` ${m[1]}` : ""}`;
  };
}

/** An entity or series id as words: "sensor.total_down" becomes "Total down". */
export function readableName(id: string): string {
  const words = id
    .replace(/^[a-z_]+\./, "")
    .replace(/(?:_[0-9a-f]{2}){5}_([0-9a-f]{2})(?=_|$)/, " $1") // of a hardware address the last part is enough
    .replace(/_+/g, " ")
    .trim();
  return words ? words[0].toUpperCase() + words.slice(1) : id;
}

/**
 * A server timestamp as a readable local date (and time, when it has one).
 * Text that isn't a timestamp is returned as it came.
 */
export function readableWhen(raw: string, locale?: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/.exec(raw.trim());
  if (!m) return raw;
  const [, y, mo, d, h, min, sec, zone] = m;
  // Without a zone the parts are local time; a bare date must not be read as midnight UTC.
  const date = zone ? new Date(raw.trim().replace(" ", "T")) : new Date(+y, +mo - 1, +d, +(h ?? 0), +(min ?? 0), +(sec ?? 0));
  if (Number.isNaN(date.getTime()) || +mo < 1 || +mo > 12 || +d < 1 || +d > 31) return raw;
  return date.toLocaleString(locale, {
    day: "numeric",
    month: "short",
    year: "numeric",
    ...(h ? { hour: "numeric", minute: "2-digit" } : {}),
  });
}

/** 24000 as "24k", for the numbers beside a chart. */
export const shortNumber = (n: number): string =>
  new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(n).toLowerCase();
