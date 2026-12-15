import { createScopedStore, fieldSetter, type Setter } from "./scoped-store";

/** URL tester on the deep link debug screen (`(protected)/debug-deeplinks`). */
export interface DebugDeeplinksState {
  url: string;
  result: string | null;
  setUrl: Setter<string>;
  setResult: Setter<string | null>;
}

export const debugDeeplinksStore = createScopedStore<DebugDeeplinksState>(
  (set) => ({
    url: "",
    result: null,
    setUrl: fieldSetter(set, "url"),
    setResult: fieldSetter(set, "result"),
  }),
  "debugDeeplinksStore",
);
