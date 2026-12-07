import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { URL } from "node:url";

// Exercise the actual API method with an isolated read-only Supabase fixture.
// Extracting this dependency-free method avoids booting native auth modules.
const source = readFileSync(new URL("./tickets.ts", import.meta.url), "utf8");
const start = source.indexOf("  async getTicketTypes(eventId: string) {");
const end = source.indexOf("\n  },", start) + "\n  },".length;
assert.ok(start > 0 && end > start);
const method = source.slice(start, end).replace("eventId: string", "eventId");

function fixture(result: { data: unknown; error: unknown }) {
  const reads: unknown[][] = [];
  const query = {
    select(columns: string) { reads.push(["select", columns]); return query; },
    eq(column: string, value: number) { reads.push(["eq", column, value]); return query; },
    order(column: string, options: unknown) { reads.push(["order", column, options]); return Promise.resolve(result); },
  };
  const supabase = { from(table: string) { reads.push(["from", table]); return query; } };
  const read = new Function("supabase", "console", `return ({${method}}).getTicketTypes;`)(supabase, { error() {} });
  return { read, reads };
}

test("getTicketTypes preserves failed reads as errors for the retry UI", async () => {
  const failure = { code: "NETWORK", message: "Fixture read failed" };
  const { read, reads } = fixture({ data: null, error: failure });
  await assert.rejects(read("42"), (error) => error === failure);
  assert.deepEqual(reads.slice(0, 3), [["from", "ticket_types_public"], ["select", "*"], ["eq", "event_id", 42]]);
});

test("a successful empty ticket read remains distinguishable from failure", async () => {
  assert.deepEqual(await fixture({ data: [], error: null }).read("42"), []);
});

test("successful ticket reads preserve authoritative row IDs and prices", async () => {
  const rows = [{ id: "11111111-1111-4111-8111-111111111111", price_cents: 2500 }];
  assert.equal(await fixture({ data: rows, error: null }).read("42"), rows);
});

test("public buyers query active tiers only, including when the viewer is the host", async () => {
  const { read, reads } = fixture({ data: [], error: null });
  await read("42");
  assert.ok(reads.some(call => call[0] === "eq" && call[1] === "is_active" && call[2] === true));
});


const writeSource = readFileSync(new URL("./ticket-types.ts", import.meta.url), "utf8");
const mutationStart = writeSource.indexOf("  async update(");
const mutationEnd = writeSource.indexOf("\n  },", mutationStart) + "\n  },".length;
assert.ok(mutationStart > 0 && mutationEnd > mutationStart);
const updateMethod = stripTypeScriptTypes(`({${writeSource.slice(mutationStart, mutationEnd)}}).update`);

function updateFixture(result: { data: unknown; error: unknown }) {
  const calls: unknown[][] = [];
  const query = {
    update(values: unknown) { calls.push(["update", values]); return query; },
    eq(column: string, value: string | number) { calls.push(["eq", column, value]); return query; },
    select(columns: string) { calls.push(["select", columns]); return query; },
    abortSignal() { return query; },
    single() { return Promise.resolve(result); },
  };
  const supabase = { from(table: string) { calls.push(["from", table]); return query; } };
  const update = new Function("supabase", "console", "ensureBridgeAuth", "timeoutSignal",
    "MUTATION_TIMEOUT_MS", `return ${updateMethod};`)(supabase, { error() {} }, async () => {},
    () => undefined, 15_000);
  return { update, calls };
}

test("host editing confirms the chosen standalone category on the exact event/tier", async () => {
  const fixture = updateFixture({ data: { id: "tier-42", event_id: 42, is_active: true, category: "product" }, error: null });
  assert.equal(await fixture.update("42", "tier-42", { category: "product" }), true);
  assert.deepEqual(fixture.calls, [
    ["from", "ticket_types"], ["update", { category: "product" }], ["eq", "event_id", 42],
    ["eq", "id", "tier-42"], ["select", "id,event_id,is_active,category"],
  ]);
});

test("host editor does not report success for an unconfirmed category change", async () => {
  for (const category of ["admission", undefined]) {
    const fixture = updateFixture({ data: { id: "tier-42", event_id: 42, is_active: true, category }, error: null });
    await assert.rejects(fixture.update("42", "tier-42", { category: "product" }), /Ticket update was not confirmed/);
  }
});

test("category checking does not reject an unrelated soft deletion", async () => {
  const fixture = updateFixture({ data: { id: "tier-42", event_id: 42, is_active: false, category: "admission" }, error: null });
  assert.equal(await fixture.update("42", "tier-42", { is_active: false }), true);
});
