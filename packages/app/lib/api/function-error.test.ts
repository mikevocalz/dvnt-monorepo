import test from "node:test";
import assert from "node:assert/strict";
import { describeFunctionError } from "./function-error.ts";

const refusal = (body: unknown, status = 409) => describeFunctionError({ context: new Response(JSON.stringify(body), { status }) });

test("a non-2xx refusal keeps its typed reason and start window", async () => {
  assert.deepEqual(
    await refusal({ ok: false, error: "Too early to start", reason: "too_early", opensAt: "2026-12-05T00:45:00.000Z" }),
    { message: "Too early to start", status: 409, reason: "too_early", opensAt: "2026-12-05T00:45:00.000Z" },
  );
  assert.deepEqual(
    await refusal({ ok: false, error: { code: "conflict", message: "Too early", detail: { reason: "too_early", opensAt: "2026-12-05T00:45:00.000Z" } } }),
    { message: "Too early", status: 409, code: "conflict", reason: "too_early", opensAt: "2026-12-05T00:45:00.000Z" },
  );
});

test("a refusal without a reason is unchanged", async () => {
  assert.deepEqual(await refusal({ ok: false, error: { code: "sign_in_required", message: "Sign in to buy" } }, 403),
    { message: "Sign in to buy", status: 403, code: "sign_in_required" });
  assert.deepEqual(await refusal({ ok: false, error: "Nope", reason: 7 }), { message: "Nope", status: 409 });
});
