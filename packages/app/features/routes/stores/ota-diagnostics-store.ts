import { createScopedStore, fieldSetter, type Setter } from "./scoped-store";

export interface OtaSnapshot {
  capturedAt: string;
  // Static (set at build/launch time)
  isEnabled: boolean;
  isEmbeddedLaunch: boolean;
  emergencyLaunchReason: string | null;
  updateId: string | null;
  channel: string | null;
  runtimeVersion: string | null;
  createdAt: string | null;
  // Dynamic (from check/fetch)
  checkResult: string | null;
  fetchResult: string | null;
  checkError: string | null;
  fetchError: string | null;
  isChecking: boolean;
  isFetching: boolean;
  // Env
  appVersion: string;
  appEnv: string;
}

/** Captured expo-updates snapshot on the OTA diagnostics screen (`(protected)/debug-ota`). */
export interface OtaDiagnosticsState {
  snapshot: OtaSnapshot;
  setSnapshot: Setter<OtaSnapshot>;
}

/** Replaced by the screen's captured snapshot when the store is created. */
const EMPTY_SNAPSHOT: OtaSnapshot = {
  capturedAt: "",
  isEnabled: false,
  isEmbeddedLaunch: false,
  emergencyLaunchReason: null,
  updateId: null,
  channel: null,
  runtimeVersion: null,
  createdAt: null,
  checkResult: null,
  fetchResult: null,
  checkError: null,
  fetchError: null,
  isChecking: false,
  isFetching: false,
  appVersion: "",
  appEnv: "",
};

export const otaDiagnosticsStore = createScopedStore<OtaDiagnosticsState>(
  (set) => ({
    snapshot: EMPTY_SNAPSHOT,
    setSnapshot: fieldSetter(set, "snapshot"),
  }),
  "otaDiagnosticsStore",
);
