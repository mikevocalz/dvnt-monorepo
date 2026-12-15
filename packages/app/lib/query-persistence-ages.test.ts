import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { URL } from "node:url";
import {
  HOLDER_TICKET_MAX_AGE_MS, SESSION_RESTORE_MAX_AGE_MS, dropExpiredQueries, isHolderTicketKey,
} from "./query-persistence-ages.ts";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const now = Date.UTC(2026, 11, 9, 22, 0, 0);
const query = (queryKey: unknown[], fetchedAgo: number) => ({ queryKey, state: { dataUpdatedAt: now - fetchedAgo, data: queryKey } });
const keys = (snapshot: { clientState?: { queries?: Array<{ queryKey?: readonly unknown[] }> } }) =>
  (snapshot.clientState?.queries ?? []).map((q) => q.queryKey?.join("/"));

function snapshot(savedAgo: number) {
  return {
    buster: "v13",
    timestamp: now - savedAgo,
    clientState: {
      mutations: [],
      queries: [
        query(["tickets", "17", "mine"], savedAgo),
        query(["tickets", "17", "event", "42"], savedAgo),
        query(["tickets", "roster", "42"], savedAgo),
        query(["tickets", "financials", "42"], savedAgo),
        query(["messages", "conversations"], savedAgo),
        query(["stories"], savedAgo),
        query(["profile", "17"], savedAgo),
        query(["events", "list"], savedAgo),
      ],
    },
  };
}

test("a cold start the day after buying still has the holder's passes for the door", () => {
  assert.deepEqual(keys(dropExpiredQueries(snapshot(1 * DAY), now)), ["tickets/17/mine", "tickets/17/event/42"]);
});

test("private content is never restored from a snapshot older than the session limit", () => {
  for (const savedAgo of [SESSION_RESTORE_MAX_AGE_MS + 1, 2 * 60 * MINUTE, 1 * DAY, 6 * DAY]) {
    const restored = keys(dropExpiredQueries(snapshot(savedAgo), now));
    for (const family of ["messages", "stories", "profile", "events", "tickets/roster", "tickets/financials"])
      assert.equal(restored.some((key) => key?.startsWith(family)), false, `${family} after ${savedAgo}ms`);
  }
});

test("a recent snapshot restores everything, exactly as before", () => {
  assert.equal(dropExpiredQueries(snapshot(10 * MINUTE), now).clientState.queries.length, 8);
  assert.equal(dropExpiredQueries(snapshot(SESSION_RESTORE_MAX_AGE_MS), now).clientState.queries.length, 8);
});

test("passes are aged by when they were fetched, not by when the snapshot was last saved", () => {
  const recent = snapshot(5 * MINUTE);
  recent.clientState.queries[0] = query(["tickets", "17", "mine"], HOLDER_TICKET_MAX_AGE_MS + 1);
  const restored = keys(dropExpiredQueries(recent, now));
  assert.equal(restored.includes("tickets/17/mine"), false);
  assert.equal(restored.includes("tickets/17/event/42"), true);
});

test("a query or snapshot with no readable age is treated as expired", () => {
  const broken = {
    timestamp: "yesterday",
    clientState: { queries: [
      { queryKey: ["tickets", "17", "mine"], state: {} },
      { queryKey: ["messages"], state: { dataUpdatedAt: now } },
    ] },
  };
  assert.deepEqual(keys(dropExpiredQueries(broken, now)), []);
});

test("only the holder's own pass keys get the long window", () => {
  assert.equal(isHolderTicketKey(["tickets", "17", "mine"]), true);
  assert.equal(isHolderTicketKey(["tickets", "17", "event", "42", "category", "vip"]), true);
  for (const key of [["tickets"], ["tickets", "roster", "42"], ["tickets", "types", "42"],
    ["tickets", "financials", "42"], ["tickets", "17", "transfers"], ["messages", "17", "mine"], []])
    assert.equal(isHolderTicketKey(key), false, key.join("/"));
  assert.equal(isHolderTicketKey(undefined), false);
});

test("the persister restores through the age rule and keeps the snapshot for the pass window", () => {
  const source = readFileSync(new URL("./query-persistence.ts", import.meta.url), "utf8");
  assert.match(source, /deserialize: \(raw\) =>\s*dropExpiredQueries\(filterPersistedClient\(JSON\.parse\(raw\)\), Date\.now\(\)\)/);
  assert.match(source, /maxAge: HOLDER_TICKET_MAX_AGE_MS/);
  assert.doesNotMatch(source, /maxAge: 30 \* 60 \* 1000/);
});
