import base, { staleDirectivesAsWarnings } from "../../eslint.config.base.mjs";

export default [
  ...base,
  // The `no-restricted-globals` directives in src mark the sanctioned platform
  // fetch call sites for the fetch ban described in
  // docs/architecture/runtime-topology.md, which has not landed yet.
  staleDirectivesAsWarnings,
];
