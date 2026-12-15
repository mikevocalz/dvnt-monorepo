import { createScopedStore, fieldSetter, type Setter } from "../../../lib/stores/scoped-store";

/** Selected option on the theme settings screen (`settings/theme`); DVNT is dark-only. */
export interface ThemeState {
  selectedTheme: "dark";
  setSelectedTheme: Setter<"dark">;
}

export const themeStore = createScopedStore<ThemeState>(
  (set) => ({
    selectedTheme: "dark",
    setSelectedTheme: fieldSetter(set, "selectedTheme"),
  }),
);
