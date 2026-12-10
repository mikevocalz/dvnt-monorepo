import js from "@eslint/js";
import tsPlugin from "@typescript-eslint/eslint-plugin";
import reactHooks from "eslint-plugin-react-hooks";
import globals from "globals";

export const SOURCE_FILES = ["**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}"];
export const TS_FILES = ["**/*.{ts,tsx,mts,cts}"];
const PRESET_TS_FILES = ["**/*.ts", "**/*.tsx"];

export const sharedIgnores = {
  name: "dvnt/ignores",
  ignores: [
    "**/node_modules/**",
    "**/dist/**",
    "**/build/**",
    "**/out/**",
    "**/coverage/**",
    "**/.turbo/**",
    "**/.expo/**",
    "**/.next/**",
    "**/.vercel/**",
    "**/android/**",
    "**/ios/**",
    "**/*.d.ts",
  ],
};

// NYC-Tron UI import rules (docs in the library: llms.txt, docs/MIGRATION.md).
//
// These sit on `@typescript-eslint/no-restricted-imports`, not the core rule:
// a later `no-restricted-imports` entry replaces an earlier one for the same
// file instead of adding to it, and packages/app and packages/ui each already
// own the core rule for their boundary checks (one of them as a warning).
export const tronImportBans = {
  paths: [
    {
      name: "@nyc-tron/ui",
      message:
        "Import each NYC-Tron component from its own subpath (`@nyc-tron/ui/components/Button`). The root barrel pulls every component, including ones whose optional peers this app does not install.",
    },
  ],
  patterns: [
    {
      group: ["@nyc-tron/ui/components/theme", "@nyc-tron/ui/components/theme/**"],
      message:
        "TronThemeProvider and NightScope import `uniwind`, which this app does not run (NativeWind 5). DVNT is dark-only and defines the tokens in packages/app/theme/tron-tokens.css.",
    },
    {
      group: ["@nyc-tron/ui/components/forge", "@nyc-tron/ui/components/forge/**"],
      message:
        "`components/forge` was removed from @nyc-tron/ui in 1.0.0-rc.3 (moved to @nitro-forge/editor-controls). Three inputs stayed under `@nyc-tron/ui/components/shell`.",
    },
  ],
};

// `@ts-expect-error` stays legal because it fails the build once the error it
// covers is gone; `@ts-ignore` and `@ts-nocheck` never do.
export const sharedTsRules = {
  "@typescript-eslint/no-restricted-imports": ["error", tronImportBans],
  "@typescript-eslint/no-explicit-any": "error",
  "@typescript-eslint/ban-ts-comment": [
    "error",
    {
      "ts-ignore": true,
      "ts-nocheck": true,
      "ts-expect-error": "allow-with-description",
    },
  ],
  "@typescript-eslint/no-unused-vars": [
    "error",
    {
      argsIgnorePattern: "^_",
      varsIgnorePattern: "^_",
      caughtErrorsIgnorePattern: "^_",
      ignoreRestSiblings: true,
    },
  ],
};

export const sharedCoreRules = {
  "no-console": ["error", { allow: ["warn", "error", "info"] }],
  "react-hooks/rules-of-hooks": "error",
};

export const sharedRules = { ...sharedCoreRules, ...sharedTsRules };

// Command-line scripts report through stdout; that is their interface, not a
// stray debug statement.
const scriptOutput = {
  name: "dvnt/script-output",
  files: ["**/scripts/**"],
  rules: { "no-console": "off" },
};

// Expo and Next ship their own parser and plugin instances, and ESLint refuses
// to register a second copy of a plugin under the same name. Workspaces built
// on those presets take the shared ignores and rules from here and leave the
// plugin wiring to the preset.
export const presetOverlay = [
  sharedIgnores,
  {
    name: "dvnt/linter-options",
    linterOptions: { reportUnusedDisableDirectives: "error" },
  },
  { name: "dvnt/shared-core", files: SOURCE_FILES, rules: sharedCoreRules },
  { name: "dvnt/shared-ts", files: PRESET_TS_FILES, rules: sharedTsRules },
  scriptOutput,
];

const JS_FILES = ["**/*.{js,jsx,mjs,cjs}"];

// Core rules typescript-eslint switches off for TypeScript because the
// compiler already checks them (`no-undef`, `no-redeclare`, ...). Restating a
// severity for one of these must not switch it back on for TypeScript files.
const compilerCheckedRules = new Set(
  Object.entries(tsPlugin.configs["flat/eslint-recommended"].rules)
    .filter(([, severity]) => severity === "off")
    .map(([ruleId]) => ruleId),
);

// Existing violations a workspace has not paid down yet, reported as warnings
// so they stay visible without blocking. A bare severity keeps the options the
// rule was configured with upstream. Deleting an id makes it blocking again.
//
// Presets register `@typescript-eslint` for TypeScript files only, and naming
// one of its rules for a file without the plugin is a config error, hence
// `tsFiles`.
export function debt(ruleIds, tsFiles = SOURCE_FILES) {
  const severities = (ids) => Object.fromEntries(ids.map((id) => [id, "warn"]));
  const isTsRule = (id) => id.startsWith("@typescript-eslint/");
  return [
    {
      name: "dvnt/debt",
      files: SOURCE_FILES,
      rules: severities(
        ruleIds.filter((id) => !isTsRule(id) && !compilerCheckedRules.has(id)),
      ),
    },
    {
      name: "dvnt/debt-js",
      files: JS_FILES,
      rules: severities(ruleIds.filter((id) => compilerCheckedRules.has(id))),
    },
    { name: "dvnt/debt-ts", files: tsFiles, rules: severities(ruleIds.filter(isTsRule)) },
  ];
}

export const presetDebt = (ruleIds) => debt(ruleIds, PRESET_TS_FILES);

// Directives left behind for rules this workspace does not run are noise to
// clean up, not a reason to fail the build.
export const staleDirectivesAsWarnings = {
  name: "dvnt/stale-directives",
  linterOptions: { reportUnusedDisableDirectives: "warn" },
};

// Shared source carries inline directives for plugins that only one consumer's
// config loads (`@next/next` in files the Next.js app renders, for example).
// ESLint treats a directive naming an unregistered rule as a hard error, so a
// workspace registers this under those plugin names: every rule id resolves
// and none does anything.
const inertRule = { create: () => ({}) };
export const inertPlugin = {
  rules: new Proxy({}, { get: () => inertRule, has: () => true }),
};

export const base = [
  sharedIgnores,
  {
    name: "dvnt/linter-options",
    linterOptions: { reportUnusedDisableDirectives: "error" },
  },
  { name: "dvnt/js-recommended", files: SOURCE_FILES, ...js.configs.recommended },
  ...tsPlugin.configs["flat/recommended"].map((config) => ({
    ...config,
    files: config.files ?? SOURCE_FILES,
  })),
  {
    name: "dvnt/shared",
    files: SOURCE_FILES,
    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "module",
      parserOptions: { ecmaFeatures: { jsx: true } },
      globals: { ...globals.browser, ...globals.node },
    },
    plugins: { "react-hooks": reactHooks },
    rules: sharedRules,
  },
  scriptOutput,
  {
    name: "dvnt/commonjs",
    files: ["**/*.cjs"],
    languageOptions: { sourceType: "commonjs" },
    rules: { "@typescript-eslint/no-require-imports": "off" },
  },
];

export default base;
