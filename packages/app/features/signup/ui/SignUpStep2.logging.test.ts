import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { URL } from "node:url";

// Web builds ship console calls as written, so anything logged on this screen
// is readable in the member's browser console and in any session recorder.
const source = readFileSync(new URL("./SignUpStep2.tsx", import.meta.url), "utf8");

test("the sign-up identity step never writes the member's details to the console", () => {
  assert.deepEqual(source.match(/console\.(log|debug|info)\s*\(/g) ?? [], []);
});

test("no remaining console call is handed the email, username or date of birth", () => {
  const calls = source.match(/console\.\w+\([^;]*;/g) ?? [];
  for (const call of calls)
    assert.doesNotMatch(call, /formData\.(email|username|dateOfBirth)|dobComparison|parsedId/, call);
});
