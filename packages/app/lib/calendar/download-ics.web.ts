import { buildIcs, icsFileName, type IcsEvent } from "./ics";

/** Downloads a one-event .ics file. False when the event has no usable start time. */
export function downloadIcs(event: IcsEvent): boolean {
  const ics = buildIcs(event);
  if (!ics) return false;
  const url = URL.createObjectURL(new Blob([ics], { type: "text/calendar" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = icsFileName(event.title);
  a.click();
  URL.revokeObjectURL(url);
  return true;
}
