import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { existsSync } from "node:fs";
import { URL, fileURLToPath, pathToFileURL } from "node:url";
import { QueryClient } from "@tanstack/react-query";
import { getActiveQueryClient, registerActiveQueryClient } from "../../api/src/activeQueryClient.ts";

const { registerHooks } = createRequire(import.meta.url)("node:module");
const url = (source: string) => `data:text/javascript,${encodeURIComponent(source)}`;
const stubs: Record<string, string> = {
  "@dvnt/auth": url("export const authClient = { getSession: async () => ({ data: null }), signIn: {}, signUp: {}, signOut: async () => ({}) };"),
  "./stores/auth-store": url("export const useAuthStore = { subscribe: () => () => {}, getState: () => ({ user: null }) };"),
};
const hooks = registerHooks({ resolve(specifier: string, context: { parentURL?: string }, next: (s: string, c: unknown) => unknown) {
  if (context.parentURL?.includes("/packages/app/lib/")) {
    if (stubs[specifier]) return { url: stubs[specifier], shortCircuit: true };
    if (specifier.startsWith(".") && !/\.[cm]?[jt]s$/.test(specifier)) {
      const file = fileURLToPath(new URL(`${specifier}.ts`, context.parentURL));
      if (existsSync(file)) return { url: pathToFileURL(file).href, shortCircuit: true };
    }
  }
  return next(specifier, context);
} });
after(() => hooks.deregister());

const stored = new Map<string, string>();
const order: string[] = [];
Reflect.set(globalThis, "localStorage", {
  getItem: (key: string) => stored.get(key) ?? null,
  setItem: (key: string, value: string) => { stored.set(key, value); },
  removeItem: (key: string) => { order.push(`remove:${key}`); stored.delete(key); },
});

const auth = await import("./auth-client.web.ts");
const lifecycle = await import("./auth/session-lifecycle.ts");
// The registry publishes only in a browser. Set after the adapter loads so its
// cross-tab wiring, which needs a real document, stays out of this test.
Reflect.set(globalThis, "window", globalThis);

function providerClient() {
  const client = new QueryClient();
  const clear = client.clear.bind(client);
  client.clear = () => { order.push("clear"); clear(); };
  registerActiveQueryClient(client);
  return client;
}

beforeEach(() => { stored.clear(); order.length = 0; });

test("sign-out empties the client the web provider created, which nobody passed to setQueryClient", () => {
  const client = providerClient();
  assert.equal(auth.getQueryClient(), null, "the web app never calls setQueryClient");
  assert.equal(getActiveQueryClient(), client);
  client.setQueryData(["messages", "previous-account"], [{ body: "private" }]);
  client.setQueryData(["tickets"], [{ qr: "payload" }]);

  auth.clearAllCachedData();

  assert.equal(client.getQueryCache().getAll().length, 0);
  assert.equal(client.getQueryData(["messages", "previous-account"]), undefined);
});

test("the persisted snapshot is removed after the in-memory clear, so a later save cannot restore it", () => {
  const client = providerClient();
  client.setQueryData(["profile"], { email: "previous@example.com" });
  stored.set("dvnt-query-cache", "previous account snapshot");
  // Stands in for the persister: every cache event re-saves what is in memory.
  const unsubscribe = client.getQueryCache().subscribe(() => {
    stored.set("dvnt-query-cache", JSON.stringify(client.getQueryCache().getAll().map(q => q.state.data)));
  });

  auth.clearAllCachedData();
  unsubscribe();

  assert.deepEqual(order, ["clear", "remove:dvnt-query-cache"]);
  assert.equal(stored.has("dvnt-query-cache"), false);
});

test("a response in flight for the previous account is cancelled and never lands in the cache", async () => {
  const client = providerClient();
  let aborted = false;
  let release: (value: string) => void = () => {};
  const pending = client.fetchQuery({
    queryKey: ["messages", "inbox"],
    retry: false,
    queryFn: ({ signal }) => new Promise<string>((resolve) => {
      signal.addEventListener("abort", () => { aborted = true; });
      release = resolve;
    }),
  }).catch(() => "cancelled");

  auth.clearAllCachedData();
  release("previous account inbox");
  await pending;
  await new Promise((resolve) => setTimeout(resolve, 0));

  assert.equal(aborted, true);
  assert.equal(client.getQueryData(["messages", "inbox"]), undefined);
  assert.equal(client.getQueryCache().getAll().length, 0);
});

test("a different account arriving without a sign-out clears the cache; the same account does not", () => {
  const client = providerClient();
  lifecycle.publishSessionBoundary({ ready: true, authId: "account-a" });
  client.setQueryData(["profile"], { name: "A" });

  lifecycle.publishSessionBoundary({ ready: false });
  lifecycle.publishSessionBoundary({ ready: true, authId: "account-a" });
  assert.deepEqual(client.getQueryData(["profile"]), { name: "A" }, "a token refresh for the same account keeps its cache");

  lifecycle.publishSessionBoundary({ ready: true, authId: "account-b" });
  assert.equal(client.getQueryData(["profile"]), undefined);
});

test("a server render never publishes its client into the shared slot", () => {
  const client = providerClient();
  Reflect.deleteProperty(globalThis, "window");
  try {
    registerActiveQueryClient(new QueryClient());
    assert.equal(getActiveQueryClient(), client);
  } finally {
    Reflect.set(globalThis, "window", globalThis);
  }
});
