import test from "node:test";
import assert from "node:assert/strict";
import { isNavItemCurrent, wrapFocus } from "./focus-wrap.ts";

const items = ["close", "home", "events", "login"];

test("Tab wraps at both ends of an open drawer", () => {
  assert.equal(wrapFocus(items, "login", false), "close");
  assert.equal(wrapFocus(items, "close", true), "login");
});

test("Tab moves normally between the ends", () => {
  assert.equal(wrapFocus(items, "home", false), null);
  assert.equal(wrapFocus(items, "events", true), null);
});

test("focus that escaped the drawer is pulled back in", () => {
  assert.equal(wrapFocus(items, "page-link", false), "close");
  assert.equal(wrapFocus(items, null, true), "login");
});

test("a drawer with nothing focusable leaves focus alone", () => {
  assert.equal(wrapFocus([], "anything", false), null);
});

test("a nav item is current on its route and its children only", () => {
  assert.equal(isNavItemCurrent("/events", "/events"), true);
  assert.equal(isNavItemCurrent("/events/42", "/events"), true);
  assert.equal(isNavItemCurrent("/events-archive", "/events"), false);
  assert.equal(isNavItemCurrent("/faq", "/"), false);
  assert.equal(isNavItemCurrent("/", "/"), true);
});
