import type { AppTraceEvent } from "@dvnt/app/lib/diagnostics/app-trace";
import { createScopedStore, fieldSetter, type Setter } from "./scoped-store";

/** Trace event list on the telemetry dev preview (`(public)/dev/telemetry`). */
export interface TelemetryPreviewState {
  events: AppTraceEvent[];
  setEvents: Setter<AppTraceEvent[]>;
}

export const telemetryPreviewStore = createScopedStore<TelemetryPreviewState>(
  (set) => ({
    events: [],
    setEvents: fieldSetter(set, "events"),
  }),
  "telemetryPreviewStore",
);
