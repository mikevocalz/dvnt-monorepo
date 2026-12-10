import base, { debt } from "../../eslint.config.base.mjs";

export default [
  ...base,
  ...debt([
    "@typescript-eslint/no-explicit-any",
    "no-useless-escape",
    "no-control-regex",
  ]),
];
