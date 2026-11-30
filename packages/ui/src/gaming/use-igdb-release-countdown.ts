import { useEffect, useMemo, useState } from "react";
import { igdbReleaseCountdownAt } from "./igdb-game-card-data";

/**
 * Minute-resolution countdown shared by the native and web renderers. The
 * date math stays in the pure helper so tests do not need a renderer.
 */
export function useIgdbReleaseCountdown(releaseDate?: string) {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!releaseDate) return undefined;
    setNow(Date.now());
    const interval = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(interval);
  }, [releaseDate]);

  return useMemo(
    () => igdbReleaseCountdownAt(releaseDate, now),
    [releaseDate, now],
  );
}
