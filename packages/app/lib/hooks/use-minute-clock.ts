/**
 * The current time, to the minute. One shared timer wakes subscribers on each
 * minute boundary, so a countdown re-renders its own component once a minute
 * instead of the screen every second.
 */
import { useSyncExternalStore } from "react";

const MINUTE_MS = 60_000;
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setTimeout> | null = null;
let current = 0;

const minuteOf = (ms: number) => Math.floor(ms / MINUTE_MS) * MINUTE_MS;

function schedule() {
  // A few milliseconds past the boundary, so an early timer cannot repeat the minute.
  timer = setTimeout(() => {
    current = minuteOf(Date.now());
    for (const listener of [...listeners]) listener();
    if (listeners.size > 0) schedule();
    else timer = null;
  }, MINUTE_MS - (Date.now() % MINUTE_MS) + 25);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (!timer) {
    current = minuteOf(Date.now());
    schedule();
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && timer) {
      clearTimeout(timer);
      timer = null;
    }
  };
}

function getSnapshot() {
  if (!timer) current = minuteOf(Date.now());
  return current;
}

// The server render has no viewer clock; 0 means "unknown" to callers.
const getServerSnapshot = () => 0;

/** Epoch milliseconds of the current minute; 0 while rendering on the server. */
export function useMinuteClock(): number {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
