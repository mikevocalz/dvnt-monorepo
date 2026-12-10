/**
 * Add an event to the device calendar via expo-calendar: permissions,
 * duplicate detection and graceful fallbacks. addTicketToCalendar and the
 * event page's Lynk card share addEventToCalendar.
 */

import { SafeCalendar as Calendar } from "@dvnt/app/lib/safe-native-modules";
import { Platform, Alert, Linking } from "react-native";
import { mmkv } from "@dvnt/app/lib/mmkv-zustand";
import type { Ticket } from "@dvnt/app/lib/stores/ticket-store";
import { calendarEventKey, isCalendarEventAdded } from "./calendar-key";

const CALENDAR_EVENTS_KEY = "@deviant/calendar_events";
const DEFAULT_EVENT_DURATION_MS = 3 * 60 * 60 * 1000;

/** Persist which tickets and events have been added to the calendar, by key. */
function getAddedEvents(): Record<string, string> {
  try {
    const raw = mmkv.getString(CALENDAR_EVENTS_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function markEventAdded(key: string, calendarEventId: string) {
  const map = getAddedEvents();
  map[key] = calendarEventId;
  mmkv.set(CALENDAR_EVENTS_KEY, JSON.stringify(map));
}

function isAlreadyAdded(eventId: string | number, legacyKeys: readonly string[]): boolean {
  return isCalendarEventAdded(getAddedEvents(), eventId, legacyKeys);
}

/** Get the default writable calendar */
async function getDefaultCalendarId(): Promise<string | null> {
  const calendars = await Calendar.getCalendarsAsync(
    Calendar.EntityTypes?.EVENT,
  );

  type CalendarRecord = { id: string; allowsModifications?: boolean; source?: { name?: string }; isPrimary?: boolean };
  const defaultCal = calendars.find(
    (c: CalendarRecord) =>
      c.allowsModifications &&
      (c.source?.name === "Default" ||
        c.source?.name === "iCloud" ||
        c.isPrimary),
  );

  if (defaultCal) return defaultCal.id;

  const writable = calendars.find((c: CalendarRecord) => c.allowsModifications);
  if (writable) return writable.id;

  // Android: create a local calendar
  if (Platform.OS === "android") {
    const newCalId = await Calendar.createCalendarAsync({
      title: "Deviant Events",
      color: "#fbbf24",
      entityType: Calendar.EntityTypes.EVENT,
      source: {
        isLocalAccount: true,
        name: "Deviant",
        type: Calendar.SourceType?.LOCAL ?? ("LOCAL" as any),
      },
      name: "deviant-events",
      ownerAccount: "deviant",
      accessLevel: Calendar.CalendarAccessLevel.OWNER,
    });
    return newCalId;
  }

  return null;
}

function openSettings() {
  Alert.alert(
    "Calendar Access Required",
    "Please enable calendar access in Settings to add this event.",
    [
      { text: "Cancel", style: "cancel" },
      {
        text: "Open Settings",
        onPress: () => {
          void Linking.openSettings().catch(() => {});
        },
      },
    ],
  );
}

function buildCalendarWindow(startValue?: string | null, endValue?: string | null) {
  const fallbackStart = new Date();
  const parsedStart = startValue ? new Date(startValue) : fallbackStart;
  const startDate = Number.isFinite(parsedStart.getTime())
    ? parsedStart
    : fallbackStart;
  const parsedEnd = endValue ? new Date(endValue) : null;
  const endDate =
    parsedEnd &&
    Number.isFinite(parsedEnd.getTime()) &&
    parsedEnd.getTime() > startDate.getTime()
      ? parsedEnd
      : new Date(startDate.getTime() + DEFAULT_EVENT_DURATION_MS);

  return { startDate, endDate };
}

export interface AddToCalendarResult {
  success: boolean;
  alreadyAdded?: boolean;
  error?: string;
}

export interface CalendarEventInput {
  /** The event's id: one dedupe key per event (calendar-key.ts). */
  eventId: string | number;
  /** Keys an older build may have stored this event under (a ticket id). */
  legacyKeys?: readonly string[];
  title: string;
  startsAt: string | null | undefined;
  endsAt?: string | null;
  location?: string | null;
  notes?: string;
}

/**
 * Add one event to the device calendar.
 * Returns { success, alreadyAdded, error }.
 */
export async function addEventToCalendar(
  input: CalendarEventInput,
): Promise<AddToCalendarResult> {
  try {
    // 0. Guard: Calendar module may not be in this native binary
    if (
      !Calendar?.requestCalendarPermissionsAsync ||
      !Calendar?.getCalendarsAsync ||
      !Calendar?.createEventAsync
    ) {
      return { success: false, error: "calendar_not_available" };
    }

    // 1. Check duplicate
    if (isAlreadyAdded(input.eventId, input.legacyKeys ?? [])) {
      return { success: true, alreadyAdded: true };
    }

    // 2. Request permissions
    const { status } = await Calendar.requestCalendarPermissionsAsync();
    if (status !== "granted") {
      openSettings();
      return { success: false, error: "permission_denied" };
    }

    // 3. Get calendar
    const calendarId = await getDefaultCalendarId();
    if (!calendarId) {
      return { success: false, error: "no_calendar" };
    }

    // 4. Build event
    const { startDate, endDate } = buildCalendarWindow(input.startsAt, input.endsAt);

    const calendarEventId = await Calendar.createEventAsync(calendarId, {
      title: input.title,
      startDate,
      endDate,
      location: input.location || undefined,
      notes: input.notes,
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      alarms: [{ relativeOffset: -60 }], // 1 hour before
    });

    // 5. Persist
    markEventAdded(calendarEventKey(input.eventId), calendarEventId);

    return { success: true };
  } catch (err: any) {
    console.error("[addEventToCalendar] Error:", err);
    return { success: false, error: err?.message || "unknown" };
  }
}

/** Add a ticket's event to the device calendar. */
export function addTicketToCalendar(ticket: Ticket): Promise<AddToCalendarResult> {
  const deepLink = `dvnt://ticket/${ticket.eventId}`;
  const notes = [
    ticket.tierName || ticket.tier?.toUpperCase() || "General Admission",
    `Ticket ID: ${ticket.id}`,
    "",
    `View ticket: ${deepLink}`,
  ]
    .filter(Boolean)
    .join("\n");
  return addEventToCalendar({
    eventId: ticket.eventId,
    legacyKeys: [ticket.id],
    title: ticket.eventTitle || "Event",
    startsAt: ticket.eventDate,
    endsAt: ticket.eventEndDate,
    location: ticket.eventLocation,
    notes,
  });
}
