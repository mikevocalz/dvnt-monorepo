const assert = require("node:assert/strict");
const { test } = require("node:test");
const { admitsLinkedProductCart } = require("./linked-admission-product.ts");

const catalog = [
  { id: "entry", event_id: 7, category: "admission" },
  { id: "extended", event_id: 7, category: "product", online_sale_mode: "with_admission" },
  { id: "bottle", event_id: 7, category: "product" },
  { id: "other", event_id: 8, category: "admission" },
];
const entry = { tierId: "entry", category: "admission", quantity: 2 };
const extra = { tierId: "extended", category: "product", quantity: 1 };
const bottle = { tierId: "bottle", category: "product", quantity: 1 };

test("signed-in eligible attendees can add a linked product to admission", () => {
  assert.equal(admitsLinkedProductCart(7, "buyer", [entry, extra], catalog), true);
});
test("guest or product-only checkout cannot buy the linked item", () => {
  assert.equal(admitsLinkedProductCart(7, null, [entry, extra], catalog), false);
  assert.equal(admitsLinkedProductCart(7, "buyer", [extra], catalog), false);
  assert.equal(admitsLinkedProductCart(7, "buyer", [bottle, extra], catalog), false);
});
test("relabeling, cross-event admission and over-limit additions cannot satisfy the rule", () => {
  assert.equal(admitsLinkedProductCart(7, "buyer", [{ ...extra, category: "admission" }], catalog), false);
  assert.equal(admitsLinkedProductCart(7, "buyer", [{ ...entry, tierId: "other" }, extra], catalog), false);
  assert.equal(admitsLinkedProductCart(7, "buyer", [entry, { ...extra, quantity: 3 }], catalog), false);
  assert.equal(admitsLinkedProductCart(7, "buyer", [entry, extra, { ...extra, quantity: 2 }], catalog), false);
  assert.equal(admitsLinkedProductCart(7, "buyer", [entry, { ...extra, quantity: NaN }], catalog), false);
});
test("Bottle Fee and legacy standalones retain their independent sale behavior", () => {
  assert.equal(admitsLinkedProductCart(7, "buyer", [bottle], catalog), true);
  assert.equal(admitsLinkedProductCart(7, null, [bottle], catalog), true);
});
