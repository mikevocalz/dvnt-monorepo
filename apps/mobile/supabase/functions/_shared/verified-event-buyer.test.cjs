// Synthetic account attributes for offline DVNT tests only. Use the real age
// and event policies; never add a test shortcut to either production policy.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { decideVerifiedAdmission } = require("./verified-admission.ts");
const { canAccessEvent } = require("./event-access.ts");
const { admitsLinkedProductCart } = require("./linked-admission-product.ts");

const buyer = "synthetic-dvnt-adult-buyer";
const now = new Date("2026-12-04T00:00:00Z");
const record = { user_id: buyer, status: "passed", date_of_birth: "1995-01-01" };
const policy = { enforce: true };

function fixture(invited) {
  const rows = {
    events: [{ id: 7, host_id: "synthetic-host", visibility: "public", status: "active", nsfw: true, is_hidden: true }],
    event_invites: invited ? [{ event_id: 7, invited_user_id: buyer, status: "accepted" }] : [],
  };
  return { from(table) {
    const checks = [];
    const query = {
      select: () => query, limit: () => query,
      eq: (key, value) => { checks.push(row => row[key] === value); return query; },
      in: (key, list) => { checks.push(row => list.includes(row[key])); return query; },
      maybeSingle: async () => ({ data: (rows[table] ?? []).find(row => checks.every(match => match(row))) ?? null, error: null }),
    };
    return query;
  }};
}
test("an invited, verified 18+ test buyer can use the hidden-event admission and product cart", async () => {
  assert.equal(decideVerifiedAdmission({ userId: buyer, record, policy, now }).reason, "verified");
  assert.equal(await canAccessEvent(fixture(true), 7, buyer), true);
  const catalog = [
    { id: "admission", event_id: 7, category: "admission" },
    { id: "extension", event_id: 7, category: "product", online_sale_mode: "with_admission" },
  ];
  assert.equal(admitsLinkedProductCart(7, buyer, [
    { tierId: "admission", category: "admission", quantity: 1 },
    { tierId: "extension", category: "product", quantity: 1 },
  ], catalog), true);
});
test("verified status grants neither a private-event invitation nor another account's verification", async () => {
  assert.equal(await canAccessEvent(fixture(false), 7, buyer), false);
  assert.equal(await canAccessEvent(fixture(true), 7, null), false);
  assert.equal(decideVerifiedAdmission({ userId: "different-account", record, policy, now }).state, "blocked");
  assert.equal(decideVerifiedAdmission({ userId: buyer, record: { ...record, date_of_birth: "2010-03-15" }, policy, now }).reason, "underage");
});
