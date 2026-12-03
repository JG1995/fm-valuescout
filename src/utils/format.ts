/**
 * Shared presentation formatters. Every displayed value goes through here so
 * two screens cannot render the same fact differently — see the "Value & Number
 * Formatting" section of `.wiki/DESIGN.md`.
 */

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/**
 * Relative snapshot age for history and other "loaded" lines. The absolute
 * stamp belongs in a `title` attribute via {@link formatAbsoluteUtc}.
 */
export function formatRelativeAge(isoUtc: string, now = Date.now()): string {
  const then = Date.parse(isoUtc);
  if (Number.isNaN(then)) {
    return "unknown";
  }

  const elapsed = now - then;
  if (elapsed < MINUTE_MS) {
    return "just now";
  }
  if (elapsed < HOUR_MS) {
    const minutes = Math.floor(elapsed / MINUTE_MS);
    return `${minutes} min ago`;
  }
  if (elapsed < DAY_MS) {
    const hours = Math.floor(elapsed / HOUR_MS);
    return `${hours} ${hours === 1 ? "hour" : "hours"} ago`;
  }
  const days = Math.floor(elapsed / DAY_MS);
  if (days === 1) {
    return "yesterday";
  }
  return `${days} days ago`;
}

/** Absolute UTC stamp for `title` attributes: `2026-07-29 20:14 UTC`. */
export function formatAbsoluteUtc(isoUtc: string): string {
  const parsed = new Date(isoUtc);
  if (Number.isNaN(parsed.getTime())) {
    return isoUtc;
  }
  return `${parsed.toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

/** Canonical in-game date as `11th June 2027`. */
export function formatLongGameDate(value: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return value;

  const [, yearText, monthText, dayText] = match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return value;
  }

  const remainder = day % 100;
  let suffix = "th";
  if (remainder < 11 || remainder > 13) {
    if (day % 10 === 1) suffix = "st";
    if (day % 10 === 2) suffix = "nd";
    if (day % 10 === 3) suffix = "rd";
  }
  const monthName = new Intl.DateTimeFormat("en-GB", {
    month: "long",
    timeZone: "UTC",
  }).format(date);
  return `${day}${suffix} ${monthName} ${year}`;
}

/** Canonical `YYYY-MM-DD` date as `30 Jun 2027`, for dated rows in a list. */
export function formatShortDate(value: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return value;

  const date = new Date(
    Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])),
  );
  if (date.toISOString().slice(0, 10) !== value) return value;
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(date);
}

/**
 * Time left from a count of days: `in 12 days`, then whole months once two
 * have passed (`in 10 months`). Months round down, so the label never
 * overstates the time.
 */
export function formatDaysRemaining(days: number): string {
  if (days < 0) return "expired";
  if (days === 0) return "today";
  if (days === 1) return "in 1 day";
  if (days < 61) return `in ${days} days`;
  return `in ${Math.floor(days / 30.44)} months`;
}

/** Integer counts with thousands separators: `1,247`. */
export function formatCount(value: number): string {
  return value.toLocaleString("en-GB");
}

/** Absent data and zero are different facts, so missing values render as an em dash. */
export function formatMissable(value: string | number | null | undefined) {
  return value === null || value === undefined || value === "" ? "—" : value;
}

/** Dump preferredFoot is lowercase (`right` / `left` / `either`); display title-cases. */
export function formatPreferredFoot(value: string | null | undefined) {
  if (value === null || value === undefined || value === "") {
    return "—";
  }
  return value.charAt(0).toUpperCase() + value.slice(1).toLowerCase();
}

/**
 * Money per DESIGN.md: pound prefix, abbreviated by magnitude. FM's amounts
 * are in pounds whatever currency the game shows, and are not converted.
 */
export function formatMoney(value: number): string {
  if (value < 1_000) {
    return `£${value}`;
  }
  if (value < 1_000_000) {
    return `£${Math.round(value / 1_000)}k`;
  }
  const millions = value / 1_000_000;
  if (value < 100_000_000) {
    const rounded = Math.round(millions * 10) / 10;
    return Number.isInteger(rounded)
      ? `£${rounded}M`
      : `£${rounded.toFixed(1)}M`;
  }
  return `£${Math.round(millions)}M`;
}

/** Birth date from FM day-of-year, with optional age: `21/03/2001 (25)`. */
export function formatPlayerDob(
  birthYear: number,
  birthDayOfYear: number,
  age: number | null,
): string {
  const date = new Date(Date.UTC(birthYear, 0, birthDayOfYear));
  const day = String(date.getUTCDate()).padStart(2, "0");
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const dob = `${day}/${month}/${birthYear}`;
  return age === null ? dob : `${dob} (${age})`;
}
