import nextVitals from "eslint-config-next/core-web-vitals";

import {
  presetDebt,
  presetOverlay,
  staleDirectivesAsWarnings,
} from "../../eslint.config.base.mjs";

export default [
  ...nextVitals,
  ...presetOverlay,
  {
    ignores: ["next-env.d.ts"],
  },
  ...presetDebt([
    "@typescript-eslint/no-explicit-any",
    "react/no-unescaped-entities",
    "@typescript-eslint/no-unused-vars",
    "no-console",
    "react-hooks/set-state-in-effect",
    "@next/next/no-html-link-for-pages",
    "@typescript-eslint/ban-ts-comment",
    "react/display-name",
    "@next/next/no-assign-module-variable",
    "react-hooks/refs",
  ]),
  staleDirectivesAsWarnings,
];
