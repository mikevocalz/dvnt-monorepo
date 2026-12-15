/**
 * Who holds the Speaker view's main tile, and who the off-page speaker chip
 * names. Pure: the caller feeds speaking sets from voice activity (useVAD on
 * both SDKs) with a timestamp and keeps the returned state in its store.
 *
 * Both decisions wait on the same hold (docs/lynk/one-room/03-system.md
 * section 4, "Speaker"; 10-feature-decisions.md design question 6): a person
 * must speak for 1.5 s before they take the main tile or the chip, and the
 * current holder must be quiet for 1 s before they lose it. Two people trading
 * short sentences therefore never flip the main tile.
 */

/** Speech needed before a person takes the main tile or the chip. Tuned on the device pass. */
export const SPEAKER_HOLD_IN_MS = 1500;
/** Quiet needed before the current holder gives up the main tile or the chip. Tuned on the device pass. */
export const SPEAKER_HOLD_OUT_MS = 1000;
/** The chip names whoever has spoken longest in this window. */
export const CHIP_WINDOW_MS = 5000;

export interface SpeechRun {
  readonly id: string;
  readonly start: number;
  readonly end: number;
}

export interface SpeechState {
  /** People speaking now, with the time their current run started. */
  readonly open: Readonly<Record<string, number>>;
  /** Finished runs that ended inside the last CHIP_WINDOW_MS. */
  readonly closed: readonly SpeechRun[];
}

export const EMPTY_SPEECH: SpeechState = { open: {}, closed: [] };

/** Record who is speaking at `now`. Runs that stop are closed; old runs are dropped. */
export function recordSpeech(state: SpeechState, speakingIds: readonly string[], now: number): SpeechState {
  const speaking = new Set(speakingIds);
  const open: Record<string, number> = {};
  const ended: SpeechRun[] = [];
  for (const [id, start] of Object.entries(state.open)) {
    if (speaking.has(id)) open[id] = start;
    else ended.push({ id, start, end: now });
  }
  for (const id of speaking) {
    if (open[id] === undefined) open[id] = now;
  }
  const horizon = now - CHIP_WINDOW_MS;
  const closed = [...state.closed, ...ended].filter((run) => run.end >= horizon);
  return { open, closed };
}

/** Milliseconds `id` has spoken inside the window ending at `now`. */
export function talkTime(state: SpeechState, id: string, now: number, windowMs: number = CHIP_WINDOW_MS): number {
  const from = now - windowMs;
  const overlap = (start: number, end: number) => Math.max(0, Math.min(end, now) - Math.max(start, from));
  const closed = state.closed
    .filter((run) => run.id === id)
    .reduce((sum, run) => sum + overlap(run.start, run.end), 0);
  const openStart = state.open[id];
  return closed + (openStart === undefined ? 0 : overlap(openStart, now));
}

/** 0 while `id` speaks; time since their last run ended; infinite when no run is on record. */
export function quietFor(state: SpeechState, id: string, now: number): number {
  if (state.open[id] !== undefined) return 0;
  const lastEnd = state.closed.reduce(
    (latest, run) => (run.id === id ? Math.max(latest, run.end) : latest),
    Number.NEGATIVE_INFINITY,
  );
  return now - lastEnd;
}

/** People with a run on record, speaking now first (latest start first), then by latest end. */
export function recentSpeakerIds(state: SpeechState): string[] {
  const speaking = Object.entries(state.open)
    .sort(([, a], [, b]) => b - a)
    .map(([id]) => id);
  const seen = new Set(speaking);
  const stopped = [...state.closed].sort((a, b) => b.end - a.end);
  const rest: string[] = [];
  for (const run of stopped) {
    if (seen.has(run.id)) continue;
    seen.add(run.id);
    rest.push(run.id);
  }
  return [...speaking, ...rest];
}

export interface MainSpeakerOptions {
  /** Everyone in the Lynk now. */
  readonly present: readonly string[];
  /** Who holds the main tile when nobody qualifies: the first host who is not you. */
  readonly fallback: string | null;
  readonly selfId: string;
}

/** Open runs of people who are present and not you, longest first. */
function openRuns(state: SpeechState, present: ReadonlySet<string>, selfId: string): Array<[string, number]> {
  return Object.entries(state.open)
    .filter(([id]) => id !== selfId && present.has(id))
    .sort(([idA, a], [idB, b]) => a - b || (idA < idB ? -1 : idA > idB ? 1 : 0));
}

/**
 * The person on the Speaker view's main tile after `now`.
 *
 * `previous` is the value this returned last time (null on the first call).
 * A pin is applied by the layout on top of this, so it is not an input here.
 * One exception to the hold: when the main person leaves, whoever is
 * speaking takes the tile at once (03-system.md section 4, "Speaker", edge
 * cases), since there is nobody left to hold it.
 */
export function nextMainSpeaker(
  previous: string | null,
  state: SpeechState,
  now: number,
  options: MainSpeakerOptions,
): string | null {
  const present = new Set(options.present);
  const runs = openRuns(state, present, options.selfId);
  const kept = previous !== null && previous !== options.selfId && present.has(previous) ? previous : null;
  if (previous !== null && kept === null) {
    return runs[0]?.[0] ?? options.fallback;
  }
  const main = kept ?? options.fallback;
  const candidate = runs.find(([id, start]) => id !== main && now - start >= SPEAKER_HOLD_IN_MS);
  if (candidate === undefined) return main;
  if (main === null || quietFor(state, main, now) >= SPEAKER_HOLD_OUT_MS) return candidate[0];
  return main;
}

export interface ChipSpeakerOptions {
  readonly present: readonly string[];
  readonly selfId: string;
}

/**
 * The person the off-page speaker chip names after `now`, or null.
 *
 * The layout decides whether that person is off the viewer's page; this only
 * applies the hold and the "longest in the last 5 s" rule (03-system.md
 * section 4, "Pin, spotlight and the off-page speaker").
 */
export function nextChipSpeaker(
  previous: string | null,
  state: SpeechState,
  now: number,
  options: ChipSpeakerOptions,
): string | null {
  const present = new Set(options.present);
  if (previous !== null && present.has(previous) && quietFor(state, previous, now) < SPEAKER_HOLD_OUT_MS) {
    return previous;
  }
  const held = openRuns(state, present, options.selfId).filter(([, start]) => now - start >= SPEAKER_HOLD_IN_MS);
  let best: string | null = null;
  let bestTime = -1;
  for (const [id] of held) {
    const time = talkTime(state, id, now);
    if (time > bestTime) {
      best = id;
      bestTime = time;
    }
  }
  return best;
}
