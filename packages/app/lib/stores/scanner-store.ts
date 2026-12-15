import type { ScanCredentialKind } from "@dvnt/app/lib/tickets/scan-verdict";
import { create } from "zustand"
import type { ScanAddonSummary } from "@dvnt/app/lib/api/tickets"

/**
 * Ticket scanner UI state (web). Project rule: screen-local UI state lives in
 * Zustand, never component state. Mirrors the native scanner screen's local state:
 * the current scan-result overlay, the running scanned count, and the recent
 * scan history list. The data path (scan / check-in mutation) is untouched —
 * this store only holds the transient result + history that native kept in
 * component state.
 */

export type ScanResultType = "success" | "error" | "already_scanned" | "not_found"

export interface ScanResult {
  type: ScanResultType
  /** "addon" when the scanned QR was an order_addons redemption. */
  kind?: ScanCredentialKind
  name?: string
  tierName?: string
  message?: string
  /**
   * The server's rejection code, or the client's typed no-verdict reason.
   *
   * Load-bearing: the card's TITLE is derived from it, so a missing reason
   * turns an already-scanned ticket into "Not a ticket for tonight" — telling
   * a door a legitimate guest is carrying a forgery. Every setScanResult call
   * must pass it, including the offline paths.
   */
  reason?: string | null
  /** Order add-ons shown on the result card ("VIP table ×1 — unredeemed"). */
  addons?: ScanAddonSummary[]
  /** WS-4: holder's SUBSCRIPTION tier label — distinct from `tierName`, which
   *  is the ticket tier. Both appear on the card; they are different axes. */
  planLabel?: string | null
  /** WS-4: plan accent, so the badge reads at a door in the dark. */
  planColor?: string | null
  /** WS-4: perk labels already resolved by the server ("Skip the line"). */
  perkLabels?: string[]
  /** already_scanned: the ORIGINAL check-in facts from the server CAS. */
  checkedInAt?: string | null
  checkedInByName?: string | null
  /**
   * True while the duplicate verdict comes from LOCAL knowledge only
   * (offline store's already-scanned set) — the <300ms first paint.
   * Server confirmation replaces the result with optimistic: false.
   */
  optimistic?: boolean
}

export interface ScanHistoryEntry {
  id: string
  type: ScanResultType
  kind?: ScanCredentialKind
  name?: string
  tierName?: string
  timestamp: number
}

interface ScannerState {
  scanResult: ScanResult | null
  scanCount: number
  scanHistory: ScanHistoryEntry[]
  /**
   * The typed-code fallback's field. Here rather than in component state because
   * the project rule is Zustand for screen state — and because the door needs
   * it to survive the verdict overlay mounting over the input.
   */
  manualToken: string
  setManualToken: (value: string) => void
  /**
   * Last message the camera engine reported.
   *
   * The modern engine renders its own issue panel; the LEGACY one has no UI at
   * all and this callback is its only channel. Kept here so the message
   * survives the engine remounting under it.
   */
  scannerError: string | null
  setScannerError: (message: string | null) => void
  /** Which surface the door is on. One screen, two modes — never two routes. */
  mode: "scan" | "list"
  setMode: (mode: "scan" | "list") => void
  setScanResult: (result: ScanResult | null) => void
  clearResult: () => void
  recordSuccess: (entry: Omit<ScanHistoryEntry, "id" | "type" | "timestamp">) => void
  recordHistory: (type: ScanResultType) => void
  reset: () => void
}

export const useScannerStore = create<ScannerState>((set) => ({
  scanResult: null,
  scanCount: 0,
  scanHistory: [],
  manualToken: "",
  setManualToken: (manualToken) => set({ manualToken }),
  scannerError: null,
  setScannerError: (scannerError) => set({ scannerError }),
  mode: "scan",
  setMode: (mode) => set({ mode }),
  setScanResult: (scanResult) => set({ scanResult }),
  clearResult: () => set({ scanResult: null }),
  recordSuccess: (entry) =>
    set((s) => ({
      scanCount: s.scanCount + 1,
      scanHistory: [
        {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          type: "success" as const,
          kind: entry.kind,
          name: entry.name,
          tierName: entry.tierName,
          timestamp: Date.now(),
        },
        ...s.scanHistory,
      ].slice(0, 50),
    })),
  recordHistory: (type) =>
    set((s) => ({
      scanHistory: [
        {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          type,
          timestamp: Date.now(),
        },
        ...s.scanHistory,
      ].slice(0, 50),
    })),
  reset: () =>
    set({
      scanResult: null,
      scanCount: 0,
      scanHistory: [],
      manualToken: "",
      mode: "scan",
    }),
}))
