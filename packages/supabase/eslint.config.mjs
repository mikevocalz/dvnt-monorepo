import base, { debt } from "../../eslint.config.base.mjs";

export default [
  ...base,
  ...debt([
    "no-console",
  ]),
];
