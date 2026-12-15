import { createScopedStore, fieldSetter, type Setter } from "./scoped-store";

/** Highlighted language on the language settings screen (`settings/language`). */
export interface LanguageState {
  selectedLanguage: string;
  setSelectedLanguage: Setter<string>;
}

export const languageStore = createScopedStore<LanguageState>(
  (set) => ({
    selectedLanguage: "",
    setSelectedLanguage: fieldSetter(set, "selectedLanguage"),
  }),
  "languageStore",
);
