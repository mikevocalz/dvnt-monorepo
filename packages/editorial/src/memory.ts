export type MemoryKind = "topic" | "headline" | "caption" | "series" | "correction" | "performance" | "imagery" | "subject" | "category_mix" | "rejected_draft";

export interface MemoryEntryBase {
  accountId: string;
  kind: MemoryKind;
  key: string;
  value: string;
  occurredAt: string;
  metadata?: Readonly<Record<string, string | number | boolean>>;
}

export interface TopicMemoryEntry extends MemoryEntryBase { kind: "topic" }
export interface HeadlineMemoryEntry extends MemoryEntryBase { kind: "headline" }
export interface CaptionMemoryEntry extends MemoryEntryBase { kind: "caption" }
export interface SeriesMemoryEntry extends MemoryEntryBase { kind: "series" }
export interface CorrectionMemoryEntry extends MemoryEntryBase { kind: "correction" }
export interface PerformanceMemoryEntry extends MemoryEntryBase { kind: "performance" }

export type AccountMemoryEntry =
  | TopicMemoryEntry
  | HeadlineMemoryEntry
  | CaptionMemoryEntry
  | SeriesMemoryEntry
  | CorrectionMemoryEntry
  | PerformanceMemoryEntry
  | MemoryEntryBase;

export interface AccountMemoryState {
  accountId: string;
  topics: readonly TopicMemoryEntry[];
  headlines: readonly HeadlineMemoryEntry[];
  captions: readonly CaptionMemoryEntry[];
  series: readonly SeriesMemoryEntry[];
  corrections: readonly CorrectionMemoryEntry[];
  performance: readonly PerformanceMemoryEntry[];
  other: readonly MemoryEntryBase[];
}

export function normalizeMemoryKey(value: string): string {
  return value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim().replace(/\s+/g, " ");
}

export function createEmptyAccountMemory(accountId: string): AccountMemoryState {
  return { accountId, topics: [], headlines: [], captions: [], series: [], corrections: [], performance: [], other: [] };
}

function assertAccount(state: AccountMemoryState, accountId: string): void {
  if (state.accountId !== accountId) throw new Error(`Memory isolation violation: state belongs to ${state.accountId}, not ${accountId}`);
}

function assertEntryAccount(state: AccountMemoryState, entry: AccountMemoryEntry): void {
  if (entry.accountId !== state.accountId) throw new Error(`Memory isolation violation: entry belongs to ${entry.accountId}, not ${state.accountId}`);
}

export function writeMemoryEntry(state: AccountMemoryState, entry: AccountMemoryEntry): AccountMemoryState {
  assertEntryAccount(state, entry);
  const normalized = { ...entry, key: normalizeMemoryKey(entry.key) };
  switch (entry.kind) {
    case "topic": return { ...state, topics: [normalized as TopicMemoryEntry, ...state.topics] };
    case "headline": return { ...state, headlines: [normalized as HeadlineMemoryEntry, ...state.headlines] };
    case "caption": return { ...state, captions: [normalized as CaptionMemoryEntry, ...state.captions] };
    case "series": return { ...state, series: [normalized as SeriesMemoryEntry, ...state.series] };
    case "correction": return { ...state, corrections: [normalized as CorrectionMemoryEntry, ...state.corrections] };
    case "performance": return { ...state, performance: [normalized as PerformanceMemoryEntry, ...state.performance] };
    default: return { ...state, other: [normalized, ...state.other] };
  }
}

export function recordTopic(state: AccountMemoryState, topic: string, occurredAt: string, metadata?: MemoryEntryBase["metadata"]): AccountMemoryState {
  return writeMemoryEntry(state, { accountId: state.accountId, kind: "topic", key: topic, value: topic, occurredAt, metadata });
}

export function recordHeadline(state: AccountMemoryState, headline: string, occurredAt: string, metadata?: MemoryEntryBase["metadata"]): AccountMemoryState {
  return writeMemoryEntry(state, { accountId: state.accountId, kind: "headline", key: headline, value: headline, occurredAt, metadata });
}

export function recordCaption(state: AccountMemoryState, caption: string, occurredAt: string, metadata?: MemoryEntryBase["metadata"]): AccountMemoryState {
  return writeMemoryEntry(state, { accountId: state.accountId, kind: "caption", key: caption, value: caption, occurredAt, metadata });
}

export function recordSeriesState(state: AccountMemoryState, series: string, value: string, occurredAt: string, metadata?: MemoryEntryBase["metadata"]): AccountMemoryState {
  return writeMemoryEntry(state, { accountId: state.accountId, kind: "series", key: series, value, occurredAt, metadata });
}

export function recordCorrection(state: AccountMemoryState, contentId: string, correction: string, occurredAt: string): AccountMemoryState {
  return writeMemoryEntry(state, { accountId: state.accountId, kind: "correction", key: contentId, value: correction, occurredAt });
}

export function recordPerformance(state: AccountMemoryState, contentId: string, value: string, occurredAt: string, metadata?: MemoryEntryBase["metadata"]): AccountMemoryState {
  return writeMemoryEntry(state, { accountId: state.accountId, kind: "performance", key: contentId, value, occurredAt, metadata });
}

export function entriesForKind(state: AccountMemoryState, kind: MemoryKind): readonly AccountMemoryEntry[] {
  switch (kind) {
    case "topic": return state.topics;
    case "headline": return state.headlines;
    case "caption": return state.captions;
    case "series": return state.series;
    case "correction": return state.corrections;
    case "performance": return state.performance;
    default: return state.other.filter((entry) => entry.kind === kind);
  }
}

export function hasMemoryValue(state: AccountMemoryState, kind: MemoryKind, value: string): boolean {
  const key = normalizeMemoryKey(value);
  return entriesForKind(state, kind).some((entry) => entry.key === key || normalizeMemoryKey(entry.value) === key);
}

export function recentMemoryEntries(state: AccountMemoryState, kind: MemoryKind, limit: number): readonly AccountMemoryEntry[] {
  return entriesForKind(state, kind).slice(0, Math.max(0, limit));
}

export function readSeriesState(state: AccountMemoryState, series: string): SeriesMemoryEntry | undefined {
  const key = normalizeMemoryKey(series);
  return state.series.find((entry) => entry.key === key);
}

export function isolatedMemoryView(state: AccountMemoryState, accountId: string): AccountMemoryState {
  assertAccount(state, accountId);
  return state;
}

export interface AccountMemoryStore {
  read(accountId: string): Promise<AccountMemoryState>;
  write(entry: AccountMemoryEntry): Promise<AccountMemoryState>;
}

export class InMemoryAccountMemoryStore implements AccountMemoryStore {
  private readonly states = new Map<string, AccountMemoryState>();

  async read(accountId: string): Promise<AccountMemoryState> {
    const existing = this.states.get(accountId);
    if (existing) return isolatedMemoryView(existing, accountId);
    const empty = createEmptyAccountMemory(accountId);
    this.states.set(accountId, empty);
    return empty;
  }

  async write(entry: AccountMemoryEntry): Promise<AccountMemoryState> {
    const current = await this.read(entry.accountId);
    const next = writeMemoryEntry(current, entry);
    this.states.set(entry.accountId, next);
    return next;
  }
}
