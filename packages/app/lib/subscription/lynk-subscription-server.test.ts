import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { URL } from "node:url";
import vm from "node:vm";
import { resolveLynkSubscription, readLynkSubscription, LYNK_PLAN_LIMITS } from "../../../../apps/mobile/supabase/functions/_shared/lynk-subscription.ts";
import { readLynkRoomSeatCap } from "../../../../apps/mobile/supabase/functions/_shared/lynk-seat-cap.ts";
import { PLANS } from "./plans.ts";
import { resolveEntitlementsForUser } from "./entitlements.ts";
import type { SubscriptionRecord } from "./types.ts";

const NOW = new Date("2026-10-13T12:00:00Z");
const future = "2026-10-14T12:00:00Z";
const past = "2026-10-12T12:00:00Z";

test("every server plan mirrors canonical durations and carries no room size", () => {
  assert.deepEqual(Object.keys(LYNK_PLAN_LIMITS), Object.keys(PLANS));
  for (const plan of Object.values(PLANS)) {
    assert.equal("maxParticipants" in LYNK_PLAN_LIMITS[plan.key], false, plan.key);
    assert.equal("maxParticipants" in plan.entitlements, false, plan.key);
    assert.equal(LYNK_PLAN_LIMITS[plan.key].sessionMinutes, plan.entitlements.sessionMinutes);
    assert.equal(LYNK_PLAN_LIMITS[plan.key].family, plan.family);
  }
});

for (const plan of Object.values(PLANS)) {
  test(`${plan.key}: client/server agree across status, paid-through and grace boundaries`, () => {
    for (const status of ["active", "trialing", "past_due", "canceled", "inactive", "incomplete"] as const) {
      for (const end of [null, future, past, NOW.toISOString(), "invalid"]) {
        for (const cancel of [true, false]) {
          const record: SubscriptionRecord = { productFamily: plan.family, planKey: plan.key, status, currentPeriodEnd: end, gracePeriodEndsAt: end, cancelAtPeriodEnd: cancel };
          const client = resolveEntitlementsForUser([record], NOW);
          const server = resolveLynkSubscription([{ product_family: plan.family, plan_key: plan.key, status, current_period_end: end, grace_period_ends_at: end, cancel_at_period_end: cancel }], [], NOW.getTime());
          assert.equal(server.planKey, client.planKey, JSON.stringify(record));
          assert.equal(server.sessionMinutes, client.sessionMinutes);
        }
      }
    }
  });
}

test("membership precedence, legacy grace, and free membership rows reconcile correctly", () => {
  const paid = { plan_id: "host_50", status: "past_due", grace_period_ends_at: future };
  assert.equal(resolveLynkSubscription([], [paid], NOW.getTime()).planKey, "sneaky_tier_2");
  assert.equal(resolveLynkSubscription([{ plan_key: "free", product_family: "dvnt_membership", status: "active" }], [paid], NOW.getTime()).planKey, "sneaky_tier_2");
  assert.equal(resolveLynkSubscription([{ plan_key: "dvnt_core", product_family: "dvnt_membership", status: "active" }], [paid], NOW.getTime()).planKey, "dvnt_core");
  assert.equal(resolveLynkSubscription([], [{ ...paid, grace_period_ends_at: null }], NOW.getTime()).planKey, "free");
  assert.equal(resolveLynkSubscription([{ plan_key: "free", product_family: "dvnt_membership", status: "active" }], [], NOW.getTime()).sessionMinutes, 5);
  assert.equal(resolveLynkSubscription([{ plan_key: "constructor", status: "active" }], [], NOW.getTime()).planKey, "free");
});

for (const failed of ["membership_subscriptions", "sneaky_subscriptions", "membership_grant_records"]) {
  test(`${failed}: creation cannot proceed with a partial/unverified subscription read`, async () => {
    const reads: string[] = [];
    const client = { from(table: string) { return { select() {
      const read = async (key: string, value: string | string[]) => {
        reads.push(table);
        if (table === "users") return { data: value === "auth-fixture" ? [{ id: 123, auth_id: "auth-fixture" }] : [], error: null };
        if (table === "membership_subscriptions") assert.deepEqual(value, ["auth-fixture", "123"]);
        else assert.equal(value, "auth-fixture");
        return { data: [], error: failed === table ? { message: "fixture failure" } : null };
      };
      return { eq: read, in: read };
    } }; } };
    await assert.rejects(readLynkSubscription(client, "auth-fixture"), /Could not verify subscription/);
    assert.equal(reads.length, 5);
  });
}

// video_create_room, run for real: transpiled with the repo's TypeScript and
// executed in a VM with Deno.serve captured. The subscription read is the real
// readLynkSubscription over a fake database; the insert is recorded and then
// refused, so no room is ever "created".
const ts = createRequire(import.meta.url)("typescript");
const anything: any = new Proxy(function () {}, {
  get: (_t, key) => (key === "then" ? undefined : key === "safeParse" ? (data: unknown) => ({ success: true, data }) : anything),
  apply: () => anything,
  construct: () => anything,
});
type CreateRun = { result: any; log: string[]; inserted: Record<string, any> | null; startedAt: number };
async function createRoom({ maxParticipants = undefined as number | undefined, sneaky = [] as object[], membership = [] as object[], failedRead = null as string | null, admission = "allowed", seatCap = { data: 50 as unknown, error: null as unknown } } = {}): Promise<CreateRun> {
  const log: string[] = [];
  let inserted: Record<string, any> | null = null;
  const db = {
    from(table: string) {
      const read = async (_key: string, value: string | string[]) => {
        log.push(`read:${table}`);
        if (table === "users") return { data: value === "auth-fixture" ? [{ id: 123, auth_id: "auth-fixture" }] : [], error: null };
        if (failedRead === table) return { data: null, error: { message: "fixture failure" } };
        return { data: table === "sneaky_subscriptions" ? sneaky : table === "membership_subscriptions" ? membership : [], error: null };
      };
      return {
        select: () => ({ eq: read, in: read }),
        insert: (row: Record<string, any>) => {
          log.push(`insert:${table}`);
          inserted = row;
          return { select: () => ({ single: async () => ({ data: null, error: { message: "fixture stops here" } }) }) };
        },
      };
    },
    rpc: async (name: string) => {
      log.push(`rpc:${name}`);
      return name === "lynk_room_seat_cap" ? seatCap : { data: true, error: null };
    },
  };
  let handler: ((req: Request) => Promise<Response>) | undefined;
  const modules: Record<string, unknown> = {
    "verify-session.ts": { verifySessionDetailed: async () => ({ ok: true, userId: "auth-fixture" }) },
    "verified-admission.ts": {
      resolveVerifiedAdmission: async () => { log.push("admission"); return admission === "allowed" ? { state: "allowed" } : { state: "blocked", reason: "verification_required" }; },
      admissionRefusal: (v: { reason: string }) => ({ reason: v.reason, message: "Verify first" }),
    },
    "creator-standing.ts": { resolveCreatorStanding: async () => ({ state: "allowed" }), creatorStandingRefusal: () => ({}) },
    "lynk-subscription.ts": { readLynkSubscription },
    "lynk-seat-cap.ts": { readLynkRoomSeatCap },
  };
  const source = ts.transpileModule(readFileSync(new URL("../../../../apps/mobile/supabase/functions/video_create_room/index.ts", import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  vm.runInNewContext(source, {
    exports: {}, console: { log() {}, warn() {}, error() {} }, Response, Request, Date, crypto, URL,
    Deno: { env: { get: () => "fixture" }, serve: (fn: typeof handler) => { handler = fn; } },
    fetch: async () => { throw new Error("no network in this test"); },
    require: (name: string) => name.includes("supabase-js") ? { createClient: () => db } : modules[name.split("/").pop()!] ?? anything,
  });
  const startedAt = Date.now();
  const res = await handler!(new Request("http://fixture", {
    method: "POST", headers: { Authorization: "Bearer fixture" },
    body: JSON.stringify({ title: "Fixture", roomKind: "lynk", maxParticipants, invitedUserIds: [] }),
  }));
  return { result: await res.json(), log, inserted, startedAt };
}
const paid = (planId: string) => [{ plan_id: planId, status: "active", current_period_end: "2099-01-01T00:00:00Z", cancel_at_period_end: false, grace_period_ends_at: null }];

test("create-room reads the subscription after verified admission and before any write", async () => {
  const run = await createRoom();
  const at = (entry: string) => run.log.indexOf(entry);
  assert.ok(at("admission") >= 0 && at("admission") < at("read:sneaky_subscriptions"), run.log.join(" "));
  assert.ok(at("read:sneaky_subscriptions") < at("rpc:check_rate_limit"), run.log.join(" "));
  assert.ok(at("rpc:check_rate_limit") < at("insert:video_rooms"), run.log.join(" "));

  const blocked = await createRoom({ admission: "blocked" });
  assert.equal(blocked.result.error.detail.reason, "verification_required");
  assert.deepEqual(blocked.log, ["admission"], "a blocked caller's subscription is never read");
});

for (const failed of ["membership_subscriptions", "sneaky_subscriptions", "membership_grant_records"]) {
  test(`create-room refuses with "Could not verify your subscription" when ${failed} cannot be read`, async () => {
    const run = await createRoom({ failedRead: failed });
    assert.equal(run.result.ok, false);
    assert.equal(run.result.error.code, "internal_error");
    assert.match(run.result.error.message, /^Could not verify your subscription/);
    assert.equal(run.inserted, null);
    assert.equal(run.log.some((e) => e.startsWith("rpc:")), false, "no rate-limit probe either");
  });
}

test("create-room sizes every plan's room at the server seat cap and times it by the plan", async () => {
  const free = await createRoom();
  assert.equal(free.inserted?.max_participants, 50, "the free plan gets the full room");
  const freeMinutes = LYNK_PLAN_LIMITS.free.sessionMinutes!;
  const endsAt = Date.parse(free.inserted?.ends_at);
  assert.ok(endsAt >= free.startedAt + freeMinutes * 60_000 && endsAt <= Date.now() + freeMinutes * 60_000, free.inserted?.ends_at);

  for (const plan of ["host_25", "host_50"]) {
    const run = await createRoom({ sneaky: paid(plan) });
    assert.equal(run.inserted?.max_participants, 50, `${plan} is the same room size`);
    const deadline = Date.parse(run.inserted?.ends_at);
    assert.ok(deadline >= run.startedAt + 30 * 60_000 && deadline <= Date.now() + 30 * 60_000, run.inserted?.ends_at);
  }

  for (const plan_key of ["dvnt_core", "dvnt_insider", "dvnt_vip", "dvnt_founders_circle"]) {
    const run = await createRoom({ membership: [{ plan_key, product_family: "dvnt_membership", status: "active" }] });
    const deadline = Date.parse(run.inserted?.ends_at);
    assert.ok(deadline >= run.startedAt + 30 * 60_000 && deadline <= Date.now() + 30 * 60_000, plan_key);
  }

  const smaller = await createRoom({ maxParticipants: 10, sneaky: paid("host_25") });
  assert.equal(smaller.inserted?.max_participants, 10, "a host may ask for fewer seats than the room has");
  const larger = await createRoom({ maxParticipants: 80, sneaky: paid("host_50") });
  assert.equal(larger.inserted?.max_participants, 50, "never more than the cap");

  // The size follows the server value, not a number kept in this function.
  const lowered = await createRoom({ seatCap: { data: 12, error: null } });
  assert.equal(lowered.inserted?.max_participants, 12);
  const at = (entry: string) => lowered.log.indexOf(entry);
  assert.ok(at("read:sneaky_subscriptions") < at("rpc:lynk_room_seat_cap") && at("rpc:lynk_room_seat_cap") < at("insert:video_rooms"), lowered.log.join(" "));
});

test("create-room refuses rather than guess a room size when the seat cap can't be read", async () => {
  for (const seatCap of [{ data: null, error: { message: "down" } }, { data: "50", error: null }, { data: 1, error: null }]) {
    const run = await createRoom({ seatCap });
    assert.equal(run.result.ok, false);
    assert.equal(run.result.error.code, "internal_error");
    assert.match(run.result.error.message, /room size/);
    assert.equal(run.inserted, null);
  }
});
