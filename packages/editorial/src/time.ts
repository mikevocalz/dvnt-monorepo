import type { CadenceConfig } from "./accounts.ts";
import { EDITORIAL_TIME_ZONE } from "./accounts.ts";

export interface ZonedWallTime {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
}

export interface EditorialSlot {
  key: string;
  editorialDate: string;
  localTime: string;
  publishAt: Date;
  sequence: number;
}

export type ZoneDisambiguation = "compatible" | "earlier" | "later" | "reject";

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(timeZone: string): Intl.DateTimeFormat {
  let cached = formatters.get(timeZone);
  if (!cached) {
    cached = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
    formatters.set(timeZone, cached);
  }
  return cached;
}

export function utcToZonedParts(instant: Date, timeZone: string = EDITORIAL_TIME_ZONE): ZonedWallTime {
  const parts = formatter(timeZone).formatToParts(instant);
  const values = new Map(parts.filter((part) => part.type !== "literal").map((part) => [part.type, part.value]));
  return {
    year: Number(values.get("year")),
    month: Number(values.get("month")),
    day: Number(values.get("day")),
    hour: Number(values.get("hour")),
    minute: Number(values.get("minute")),
  };
}

export function timeZoneOffsetMinutes(instant: Date, timeZone: string = EDITORIAL_TIME_ZONE): number {
  const zoned = utcToZonedParts(instant, timeZone);
  const zonedAsUtc = Date.UTC(zoned.year, zoned.month - 1, zoned.day, zoned.hour, zoned.minute);
  const instantMinute = Math.floor(instant.getTime() / 60_000) * 60_000;
  return Math.round((zonedAsUtc - instantMinute) / 60_000);
}

function sameWallTime(left: ZonedWallTime, right: ZonedWallTime): boolean {
  return left.year === right.year && left.month === right.month && left.day === right.day && left.hour === right.hour && left.minute === right.minute;
}

function exactCandidates(wall: ZonedWallTime, timeZone: string): Date[] {
  const wallEpoch = Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute);
  const seeds = [-12, -6, 0, 6, 12].map((hours) => new Date(wallEpoch + hours * 3_600_000));
  const found = new Map<number, Date>();

  for (const seed of seeds) {
    const firstOffset = timeZoneOffsetMinutes(seed, timeZone);
    const first = new Date(wallEpoch - firstOffset * 60_000);
    for (const candidate of [first, new Date(wallEpoch - timeZoneOffsetMinutes(first, timeZone) * 60_000)]) {
      if (sameWallTime(utcToZonedParts(candidate, timeZone), wall)) {
        found.set(candidate.getTime(), candidate);
      }
    }
  }

  return [...found.values()].sort((a, b) => a.getTime() - b.getTime());
}

function addWallMinutes(wall: ZonedWallTime, minutes: number): ZonedWallTime {
  const shifted = new Date(Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute + minutes));
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
    hour: shifted.getUTCHours(),
    minute: shifted.getUTCMinutes(),
  };
}

export function zonedTimeConversion(
  wall: ZonedWallTime,
  timeZone: string = EDITORIAL_TIME_ZONE,
  disambiguation: ZoneDisambiguation = "compatible",
): { utc: Date; matchedWallTime: ZonedWallTime; resolution: "exact" | "earlier" | "later" | "shifted_forward" } {
  const candidates = exactCandidates(wall, timeZone);
  if (candidates.length > 0) {
    if (candidates.length > 1 && disambiguation === "reject") {
      throw new Error("Ambiguous local time");
    }
    const useEarlier = disambiguation === "earlier" || disambiguation === "compatible";
    const utc = useEarlier ? candidates[0]! : candidates[candidates.length - 1]!;
    return { utc, matchedWallTime: wall, resolution: candidates.length > 1 ? (useEarlier ? "earlier" : "later") : "exact" };
  }

  if (disambiguation === "reject") throw new Error("Nonexistent local time");
  if (disambiguation === "earlier" || disambiguation === "later") {
    throw new Error("Nonexistent local time cannot use ambiguous-time disambiguation");
  }

  for (let minutes = 1; minutes <= 180; minutes += 1) {
    const shiftedWall = addWallMinutes(wall, minutes);
    const shifted = exactCandidates(shiftedWall, timeZone);
    if (shifted.length > 0) {
      return { utc: shifted[0]!, matchedWallTime: shiftedWall, resolution: "shifted_forward" };
    }
  }
  throw new Error("Unable to resolve local time within three hours");
}

export function zonedTimeToUtc(wall: ZonedWallTime, timeZone: string = EDITORIAL_TIME_ZONE, disambiguation: ZoneDisambiguation = "compatible"): Date {
  return zonedTimeConversion(wall, timeZone, disambiguation).utc;
}

export function editorialDateForInstant(instant: Date, timeZone: string = EDITORIAL_TIME_ZONE): string {
  const parts = utcToZonedParts(instant, timeZone);
  return `${parts.year.toString().padStart(4, "0")}-${parts.month.toString().padStart(2, "0")}-${parts.day.toString().padStart(2, "0")}`;
}

export function parseEditorialDate(date: string): { year: number; month: number; day: number } {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) throw new Error(`Invalid editorial date: ${date}`);
  return { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) };
}

export function addEditorialDays(date: string, days: number): string {
  const parts = parseEditorialDate(date);
  const shifted = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + days, 12));
  return `${shifted.getUTCFullYear().toString().padStart(4, "0")}-${(shifted.getUTCMonth() + 1).toString().padStart(2, "0")}-${shifted.getUTCDate().toString().padStart(2, "0")}`;
}

export function dayOfWeekForEditorialDate(date: string): number {
  const parts = parseEditorialDate(date);
  return new Date(Date.UTC(parts.year, parts.month - 1, parts.day, 12)).getUTCDay();
}

export function localTimeString(hour: number, minute: number): string {
  return `${hour.toString().padStart(2, "0")}:${minute.toString().padStart(2, "0")}`;
}

export function computeEditorialSlots(accountId: string, editorialDate: string, cadence: CadenceConfig): EditorialSlot[] {
  if (cadence.daysOfWeek && !cadence.daysOfWeek.includes(dayOfWeekForEditorialDate(editorialDate))) return [];
  const date = parseEditorialDate(editorialDate);
  const times: { hour: number; minute: number }[] = [];

  if (cadence.kind === "interval") {
    const start = cadence.times[0];
    if (!start || !cadence.intervalMinutes || !cadence.occurrences) throw new Error("Interval cadence requires start, intervalMinutes and occurrences");
    for (let index = 0; index < cadence.occurrences; index += 1) {
      const shifted = addWallMinutes({ ...date, hour: start.hour, minute: start.minute }, index * cadence.intervalMinutes);
      times.push({ hour: shifted.hour, minute: shifted.minute });
    }
  } else {
    times.push(...cadence.times);
  }

  return times.map((time, index) => {
    const publishAt = zonedTimeToUtc({ ...date, hour: time.hour, minute: time.minute }, cadence.timeZone);
    return {
      key: `${accountId}:${editorialDate}:${localTimeString(time.hour, time.minute)}`,
      editorialDate,
      localTime: localTimeString(time.hour, time.minute),
      publishAt,
      sequence: index,
    };
  });
}

export function cosmicHoroscopeSlots(accountId: string, editorialDate: string): EditorialSlot[] {
  return computeEditorialSlots(accountId, editorialDate, {
    timeZone: EDITORIAL_TIME_ZONE,
    kind: "interval",
    times: [{ hour: 5, minute: 0 }],
    intervalMinutes: 45,
    occurrences: 12,
  });
}

export function isExpiredForFreshness(publishAt: Date, now: Date, freshnessHours = 3): boolean {
  return now.getTime() - publishAt.getTime() > freshnessHours * 3_600_000;
}
