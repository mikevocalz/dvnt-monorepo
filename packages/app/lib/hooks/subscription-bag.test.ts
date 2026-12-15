import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { URL } from "node:url";
import { createSubscriptionBag } from "./subscription-bag.ts";

const listener = (log: string[], name: string) => ({ remove() { log.push(name); } });

/** The shape of the notifications effect: register two listeners, hand back a cleanup. */
function registerBoth(log: string[], second: () => { remove(): void }): () => void {
  const subscriptions = createSubscriptionBag();
  try {
    subscriptions.add(listener(log, "received"));
    subscriptions.add(second());
  } catch {
    // The effect logs and carries on; the cleanup below must still exist.
  }
  return subscriptions.removeAll;
}

test("when the second registration throws, the first listener is still removed on cleanup", () => {
  const removed: string[] = [];
  const cleanup = registerBoth(removed, () => { throw new Error("native module unavailable"); });
  cleanup();
  assert.deepEqual(removed, ["received"]);
});

test("both listeners are removed when both registered", () => {
  const removed: string[] = [];
  registerBoth(removed, () => listener(removed, "response"))();
  assert.deepEqual(removed, ["received", "response"]);
});

test("a listener whose removal throws does not keep the others attached", () => {
  const removed: string[] = [];
  const errors: unknown[] = [];
  const subscriptions = createSubscriptionBag((error) => errors.push(error));
  subscriptions.add({ remove() { throw new Error("already removed"); } });
  subscriptions.add(listener(removed, "response"));
  subscriptions.removeAll();
  assert.deepEqual(removed, ["response"]);
  assert.equal(errors.length, 1);
});

test("cleanup running twice removes each listener once", () => {
  const removed: string[] = [];
  const cleanup = registerBoth(removed, () => listener(removed, "response"));
  cleanup();
  cleanup();
  assert.deepEqual(removed, ["received", "response"]);
});

test("the notifications effect returns its cleanup from outside the try", () => {
  const source = readFileSync(new URL("./use-notifications.ts", import.meta.url), "utf8");
  const effect = source.slice(source.indexOf("const subscriptions = createSubscriptionBag("));
  const tryAt = effect.indexOf("try {");
  const catchAt = effect.indexOf('console.error("[Notifications] Error in useEffect:"');
  const returnAt = effect.indexOf("return subscriptions.removeAll;");
  assert.ok(tryAt > 0 && catchAt > tryAt, "registration is still guarded");
  assert.ok(returnAt > catchAt, "cleanup is returned after the catch, so a throw cannot skip it");
  assert.match(effect, /subscriptions\.add\(\s*Notifications\.addNotificationReceivedListener/);
  assert.match(effect, /subscriptions\.add\(\s*Notifications\.addNotificationResponseReceivedListener/);
});
