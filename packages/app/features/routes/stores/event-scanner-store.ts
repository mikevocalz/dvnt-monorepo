import type { ScanAddonSummary } from "@dvnt/app/lib/api/tickets";
import type { ScanCredentialKind } from "@dvnt/app/lib/tickets/scan-verdict";
import { createScopedStore, fieldSetter, type Setter } from "./scoped-store";

export type ScanResult = {
  type: "success" | "error" | "already_scanned" | "not_found";
  /** "addon" when the scanned QR was an order_addons redemption. */
  kind?: ScanCredentialKind;
  name?: string;
  tierName?: string;
  message?: string;
  /** Server rejection code / typed no-verdict reason — drives the title. */
  reason?: string | null;
  /** Order add-ons shown on the result card ("VIP table ×1 — unredeemed"). */
  addons?: ScanAddonSummary[];
  /** already_scanned: the ORIGINAL check-in facts from the server CAS. */
  checkedInAt?: string | null;
  checkedInByName?: string | null;
  /** Duplicate verdict painted from LOCAL knowledge (<300ms) pending server. */
  optimistic?: boolean;
};

export type ScanHistoryEntry = {
  id: string;
  type: ScanResult["type"];
  name?: string;
  tierName?: string;
  timestamp: number;
};

/** Torch, current verdict, count and history on the camera scanner (`events/[id]/scanner`). */
export interface EventScannerState {
  torchOn: boolean;
  scanResult: ScanResult | null;
  scanCount: number;
  scanHistory: ScanHistoryEntry[];
  showHistory: boolean;
  setTorchOn: Setter<boolean>;
  setScanResult: Setter<ScanResult | null>;
  setScanCount: Setter<number>;
  setScanHistory: Setter<ScanHistoryEntry[]>;
  setShowHistory: Setter<boolean>;
}

export const eventScannerStore = createScopedStore<EventScannerState>(
  (set) => ({
    torchOn: false,
    scanResult: null,
    scanCount: 0,
    scanHistory: [],
    showHistory: false,
    setTorchOn: fieldSetter(set, "torchOn"),
    setScanResult: fieldSetter(set, "scanResult"),
    setScanCount: fieldSetter(set, "scanCount"),
    setScanHistory: fieldSetter(set, "scanHistory"),
    setShowHistory: fieldSetter(set, "showHistory"),
  }),
  "eventScannerStore",
);
