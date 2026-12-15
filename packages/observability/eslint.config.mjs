import base, { debt } from "../../eslint.config.base.mjs";

export default [
  ...base,
  ...debt([
    "@typescript-eslint/no-explicit-any",
    "@typescript-eslint/no-unused-vars",
  ]),
];
