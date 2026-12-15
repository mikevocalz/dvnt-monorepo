import { createScopedStore, fieldSetter, type Setter } from "../../../lib/stores/scoped-store";

export interface TestResult {
  name: string;
  status: "pending" | "running" | "pass" | "fail";
  statusCode?: number;
  hasAuth?: boolean;
  error?: string;
  responsePreview?: string;
}

/** API test runner on the debug screen (`(protected)/debug`). */
export interface DebugState {
  isRunning: boolean;
  apiBase: string;
  results: TestResult[];
  setIsRunning: Setter<boolean>;
  setApiBase: Setter<string>;
  setResults: Setter<TestResult[]>;
}

export const debugStore = createScopedStore<DebugState>(
  (set) => ({
    isRunning: false,
    apiBase: "",
    results: [],
    setIsRunning: fieldSetter(set, "isRunning"),
    setApiBase: fieldSetter(set, "apiBase"),
    setResults: fieldSetter(set, "results"),
  }),
);
