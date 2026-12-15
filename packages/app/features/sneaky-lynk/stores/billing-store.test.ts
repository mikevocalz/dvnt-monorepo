import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath, URL } from "node:url";
import vm from "node:vm";
import { CHECKOUT_REFUSAL_COPY, useSneakyBillingStore } from "./billing-store.ts";

const requireFromRepo = createRequire(import.meta.url);
const APP = fileURLToPath(new URL("../../../", import.meta.url));

test("a retry of the same plan reuses its request id; a new attempt gets a new one", () => {
  const store = useSneakyBillingStore.getState();
  store.endCheckoutAttempt();
  const first = store.checkoutRequestId("host_50");
  assert.match(first, /^[A-Za-z0-9_-]{8,64}$/, "the server accepts the id");
  assert.equal(useSneakyBillingStore.getState().checkoutRequestId("host_50"), first);
  const other = useSneakyBillingStore.getState().checkoutRequestId("host_25");
  assert.notEqual(other, first, "another plan is another attempt");
  useSneakyBillingStore.getState().endCheckoutAttempt();
  assert.notEqual(useSneakyBillingStore.getState().checkoutRequestId("host_25"), other);
});

test("refusal copy is plain and calm", () => {
  assert.ok(CHECKOUT_REFUSAL_COPY.subscription_payment_pending);
  assert.ok(CHECKOUT_REFUSAL_COPY.already_subscribed);
  for (const copy of Object.values(CHECKOUT_REFUSAL_COPY)) {
    assert.doesNotMatch(copy.title + copy.body, /!/);
  }
});

// ── Server: the real sneaky-billing-checkout handler ────────────────────────
// Transpiled with the repo's TypeScript and run in a VM with a fake database
// and a fake Stripe. Each scenario is one way the function refuses.
type CheckoutWorld = {
  existing?: Record<string, unknown> | null;
  plan?: Record<string, unknown>;
  slot?: Record<string, unknown> | null;
  stripeSession?: Record<string, unknown>;
};
const PLAN = { id: "host_25", price_cents: 1500, interval: "month", stripe_price_id: "price_t1", stripe_product_id: "prod_t1" };
const PRICE = { id: "price_t1", active: true, currency: "usd", unit_amount: 1500, type: "recurring", recurring: { interval: "month", interval_count: 1 }, product: "prod_t1" };
async function checkout(world: CheckoutWorld): Promise<Record<string, any>> {
  const ts = requireFromRepo("typescript");
  const db = {
    from(table: string) {
      const read = () => table === "sneaky_subscription_plans" ? (world.plan ?? PLAN)
        : table === "sneaky_subscriptions" ? world.existing ?? null
        : table === "stripe_customers" ? { stripe_customer_id: "cus_1" }
        : null;
      const q: any = {
        select: () => q, eq: () => q, is: () => q,
        single: async () => ({ data: read(), error: null }),
        maybeSingle: async () => ({ data: read(), error: null }),
        upsert: () => ({ select: () => ({ maybeSingle: async () => ({ data: world.slot ?? null, error: null }) }) }),
      };
      return q;
    },
    rpc: async () => ({ data: true, error: null }),
  };
  let handler: ((req: Request) => Promise<Response>) | undefined;
  const source = ts.transpileModule(readFileSync(new URL("../../../../../apps/mobile/supabase/functions/sneaky-billing-checkout/index.ts", import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  vm.runInNewContext(source, {
    exports: {}, console: { log() {}, warn() {}, error() {} }, Response, Request, URLSearchParams, Date, crypto,
    Deno: { env: { get: () => "fixture" }, serve: (fn: typeof handler) => { handler = fn; } },
    fetch: async (url: string) => {
      const path = new URL(url).pathname;
      if (path.startsWith("/v1/prices/")) return Response.json(PRICE);
      if (path.startsWith("/v1/checkout/sessions/")) return Response.json(world.stripeSession ?? {});
      throw new Error(`unexpected Stripe call ${path}`);
    },
    require: (name: string) => {
      if (name.includes("supabase-js")) return { createClient: () => db };
      if (name.endsWith("verify-session.ts")) return { verifySession: async () => "user-1" };
      throw new Error(`unexpected import ${name}`);
    },
  });
  const res = await handler!(new Request("http://fixture", {
    method: "POST", headers: { Authorization: "Bearer fixture" },
    body: JSON.stringify({ plan_id: "host_25", request_id: "request-0001" }),
  }));
  return res.json();
}

test("every refusal the billing screens have copy for is one sneaky-billing-checkout returns", async () => {
  const slot = { host_id: "user-1", slot_id: "slot-1", plan_id: "host_25", attempt_id: "request-0001",
    stripe_customer_id: "cus_1", stripe_price_id: "price_t1", stripe_session_id: "cs_old", created_at: new Date().toISOString() };
  const scenarios: Record<string, CheckoutWorld> = {
    a_bill_is_owed: { existing: { status: "past_due", plan_id: "host_25", stripe_subscription_id: "sub_1" } },
    same_plan_is_live: { existing: { status: "active", plan_id: "host_25", stripe_subscription_id: "sub_1" } },
    price_does_not_match: { plan: { ...PLAN, price_cents: 999 } },
    another_checkout_is_open: { slot, stripeSession: { id: "cs_someone_else" } },
  };
  const returned = new Set<string>();
  for (const [name, world] of Object.entries(scenarios)) {
    const body = await checkout(world);
    assert.equal(typeof body.code, "string", `${name}: ${JSON.stringify(body)}`);
    assert.ok(CHECKOUT_REFUSAL_COPY[body.code], `${name}: no copy for "${body.code}"`);
    returned.add(body.code);
  }
  assert.deepEqual([...returned].sort(), Object.keys(CHECKOUT_REFUSAL_COPY).sort());
});

// ── Clients: both checkout screens, rendered ────────────────────────────────
// The real screen is bundled with esbuild; React, react-dom and zustand are
// the repo's own. Supabase, auth, toasts, entitlements and native UI are
// replaced at the import boundary by the objects below.
type Invoke = { name: string; body: Record<string, unknown> };
const boundary: { invokes: Invoke[]; toasts: string[][]; reply: unknown; closed: number } = { invokes: [], toasts: [], reply: null, closed: 0 };
function boundaries(React: any) {
  const h = React.createElement;
  const node = (tag: string) => ({ children, onPress, onClick, disabled, accessibilityRole, accessibilityLabel }: any) =>
    h(tag, { onClick: disabled ? undefined : onPress ?? onClick, role: accessibilityRole, "aria-label": accessibilityLabel, disabled }, children);
  const chain: any = new Proxy({}, { get: () => () => chain });
  const icons = (names: string[]) => Object.fromEntries(names.map((n) => [n, () => null]));
  return {
    "react-native": { View: node("div"), Text: node("span"), Pressable: node("button"), ScrollView: node("div"),
      ActivityIndicator: () => null, Platform: { OS: "web" }, Linking: {}, useWindowDimensions: () => ({ width: 390, height: 844 }) },
    "react-native-reanimated": { View: node("div"), FadeIn: chain, FadeInUp: chain, FadeOut: chain },
    "react-native-safe-area-context": { useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) },
    "lucide-react-native": icons(["Zap", "X", "Shield", "Check", "Users", "Crown", "ChevronRight", "Circle", "CircleDot", "Globe", "Store"]),
    "lucide-react": icons(["ChevronLeft", "Crown", "Check", "ExternalLink", "RefreshCw", "Shield", "Zap", "AlertCircle"]),
    "expo-web-browser": {},
    "@dvnt/app/lib/api/lynk-seat-cap": { useLynkRoomSeatCap: () => 50 },
    "@nyc-tron/ui/components/feedback/Spinner": { Spinner: () => null },
    "@tanstack/react-query": { useQuery: () => ({}), useQueryClient: () => ({}) },
    "solito/navigation": { useRouter: () => ({ back() {}, push() {} }) },
    "@dvnt/ui": { Dialog: ({ open, title, children }: any) => (open ? h("div", { role: "dialog", "aria-label": title }, children) : null) },
    "@dvnt/app/lib/supabase/client": { supabase: { functions: { invoke: async (name: string, options: { body: Record<string, unknown> }) => {
      boundary.invokes.push({ name, body: options.body });
      return { data: boundary.reply, error: null };
    } } } },
    "@dvnt/app/lib/auth/identity": { requireBetterAuthToken: async () => "fixture-token" },
    "@dvnt/app/lib/stores/auth-store": { useAuthStore: (pick: any) => pick({ user: { id: "user-1" } }) },
    "@dvnt/app/lib/stores/ui-store": { useUIStore: (pick: any) => pick({ showToast: (...args: string[]) => boundary.toasts.push(args) }) },
    "@dvnt/app/lib/subscription/use-entitlements": { ENTITLEMENTS_QUERY_KEY: ["entitlements"], useEntitlements: () => ({
      entitlements: { maxParticipants: 5, sessionMinutes: 5 }, records: [], isLoading: false, isError: false, refetch() {} }) },
    "@dvnt/app/lib/subscription/billing-summary": { billingSummary: () => ({ subscription: { status: "none" }, planInfo: { name: "Free", price: "$0" },
      isActive: false, isFree: true, canManageStripe: false, canCheckoutStandalone: true, store: null }) },
    "@dvnt/app/lib/subscription/subscription-records": { subscriptionAuthId: (u: { id: string } | null) => u?.id ?? null, fetchSubscriptionRecords: async () => [] },
    "@dvnt/app/features/screens/membership/billing": { offeringsUnavailableCopy: () => "" },
    "../hooks/useSneakyLynkCaptureProtection": { useSneakyLynkCaptureProtection: () => {} },
  } as Record<string, unknown>;
}

async function renderScreen(entry: string, exportName: string, props: Record<string, unknown>) {
  const { Window } = await import(requireFromRepo.resolve("happy-dom"));
  const window = new Window();
  Object.assign(globalThis, { window, document: window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const React = requireFromRepo("react");
  const { createRoot } = requireFromRepo("react-dom/client");
  const stubs = boundaries(React);
  (globalThis as any).__billingBoundaries = stubs;
  const esbuild = requireFromRepo("esbuild");
  const external = /^(react|react\/jsx-runtime|react-dom|react-dom\/client|zustand)$/;
  const built = await esbuild.build({
    stdin: { contents: `export { ${exportName} } from ${JSON.stringify(entry)};`, resolveDir: APP, loader: "tsx" },
    bundle: true, write: false, platform: "node", format: "cjs", jsx: "automatic", logLevel: "silent",
    alias: { "@dvnt/app": APP.replace(/\/$/, "") },
    plugins: [{ name: "billing-boundaries", setup(build: any) {
      build.onResolve({ filter: external }, ({ path }: { path: string }) => ({ path, external: true }));
      build.onResolve({ filter: /.*/ }, ({ path }: { path: string }) =>
        Object.hasOwn(stubs, path) ? { path, namespace: "boundary" } : undefined);
      build.onLoad({ filter: /.*/, namespace: "boundary" }, ({ path }: { path: string }) =>
        ({ contents: `module.exports = globalThis.__billingBoundaries[${JSON.stringify(path)}];`, loader: "js" }));
    } }],
  });
  const module = { exports: {} as Record<string, any> };
  new Function("require", "module", "exports", built.outputFiles[0].text)(requireFromRepo, module, module.exports);
  const container = window.document.createElement("div");
  window.document.body.appendChild(container);
  const root = createRoot(container);
  await React.act(async () => root.render(React.createElement(module.exports[exportName], props)));
  const press = async (text: RegExp) => {
    const button = [...container.querySelectorAll("button")].find((b: any) => text.test(b.textContent ?? ""));
    assert.ok(button, `no button ${text} in: ${container.textContent}`);
    await React.act(async () => { (button as any).click(); });
  };
  return { press, unmount: () => React.act(async () => root.unmount()) };
}

const SCREENS = [
  { name: "web billing screen", entry: "./features/sneaky-lynk/screens/billing.web.tsx", exportName: "SneakyLynkBillingScreen",
    props: {}, open: [/^Upgrade Plan$/], choose: /^Choose / },
  { name: "subscription sheet", entry: "./features/sneaky-lynk/components/SneakySubscriptionModal.tsx", exportName: "SneakySubscriptionModal",
    props: { visible: true, onClose: () => { boundary.closed += 1; }, currentPlan: "free" }, open: [], choose: /^Subscribe for / },
];

for (const screen of SCREENS) {
  test(`${screen.name}: sends plan_id and request_id and shows the copy for each refusal code`, async () => {
    for (const code of [...Object.keys(CHECKOUT_REFUSAL_COPY), "not_a_refusal_code"]) {
      Object.assign(boundary, { invokes: [], toasts: [], closed: 0, reply: { code, error: "Server refusal text" } });
      const view = await renderScreen(screen.entry, screen.exportName, screen.props);
      for (const label of screen.open) await view.press(label);
      await view.press(screen.choose);
      await view.unmount();

      assert.equal(boundary.invokes.length, 1, code);
      const [{ name, body }] = boundary.invokes;
      assert.equal(name, "sneaky-billing-checkout");
      assert.deepEqual(Object.keys(body).sort(), ["plan_id", "request_id"]);
      assert.match(String(body.plan_id), /^host_(25|50)$/);
      assert.match(String(body.request_id), /^[A-Za-z0-9_-]{8,64}$/);
      const copy = CHECKOUT_REFUSAL_COPY[code];
      if (copy) {
        assert.deepEqual(boundary.toasts, [["info", copy.title, copy.body]], code);
      } else {
        // A code with no copy is not dressed up as a known refusal.
        assert.deepEqual(boundary.toasts.map((t) => t[0]), ["error"], code);
      }
    }
  });
}
