import test from "node:test";
import assert from "node:assert/strict";
import { excludeEditorialAccounts } from "./editorial-discovery.ts";

test("editorial accounts are excluded without changing member discovery order", () => {
  const memberA = { id: "a", username: "a", accountKind: "member" };
  const editorial = { id: "ed", username: "editorial", accountKind: "editorial" };
  const memberB = { id: "b", username: "b" };
  const nestedEditorial = { id: "wrapped", user: { id: "ed2", account_kind: "editorial" } };

  assert.deepEqual(
    excludeEditorialAccounts([memberA, editorial, memberB, nestedEditorial]),
    [memberA, memberB],
  );
});

test("unmarked discovery rows are retained rather than guessed editorial", () => {
  const rows = [
    { id: "one", username: "cosmic" },
    { id: "two", username: "member" },
  ];
  assert.deepEqual(excludeEditorialAccounts(rows), rows);
});
