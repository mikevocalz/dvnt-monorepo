import { assert, assertEquals } from "jsr:@std/assert@1.0.19";
import forge from "https://esm.sh/node-forge@1.3.1";

// Drives the real handler against a stubbed PostgREST. Before the fix the
// final wallet_pass_updated_at write named an undeclared `supabase`, so every
// signed pass ended in a ReferenceError and a 500.

const SUPABASE_URL = "https://wallet-fixture.supabase.test";
const AUTH_ID = "auth-holder";
const TICKET_ID = "ticket-1";

function pemPair(commonName: string) {
  const keys = forge.pki.rsa.generateKeyPair(1024);
  const cert = forge.pki.createCertificate();
  cert.publicKey = keys.publicKey;
  cert.serialNumber = "01";
  cert.validity.notBefore = new Date(Date.now() - 60_000);
  cert.validity.notAfter = new Date(Date.now() + 3_600_000);
  const attrs = [{ name: "commonName", value: commonName }];
  cert.setSubject(attrs);
  cert.setIssuer(attrs);
  cert.sign(keys.privateKey, forge.md.sha256.create());
  return {
    cert: forge.pki.certificateToPem(cert),
    key: forge.pki.privateKeyToPem(keys.privateKey),
  };
}

type Write = { method: string; table: string; body: unknown };

function postgrestStub(writes: Write[]): typeof fetch {
  const rows: Record<string, unknown> = {
    session: { userId: AUTH_ID, expiresAt: new Date(Date.now() + 3_600_000).toISOString() },
    tickets: {
      id: TICKET_ID,
      event_id: 7,
      ticket_type_id: 3,
      user_id: AUTH_ID,
      status: "active",
      qr_token: "qr-fixture",
      purchase_amount_cents: 2500,
      cart_id: null,
      wallet_serial_number: "serial-fixture",
      wallet_auth_token: "token-fixture",
      ticket_types: { name: "General Admission" },
      events: { title: "Fixture Night", start_date: "2027-01-01T03:00:00Z", location_name: "Venue" },
    },
    users: { username: "holder", first_name: "Hol", last_name: "Der" },
    order_addons: [],
  };
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    assert(url.origin === SUPABASE_URL, `unexpected network call to ${url}`);
    const table = url.pathname.replace("/rest/v1/", "");
    if (request.method !== "GET") {
      writes.push({ method: request.method, table, body: await request.json() });
      return new Response(null, { status: 204 });
    }
    const row = rows[table];
    const single = (request.headers.get("Accept") ?? "").includes("vnd.pgrst.object");
    const body = Array.isArray(row) ? row : single ? row : [row];
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }) as typeof fetch;
}

Deno.test("a signed pass is returned and its refresh timestamp is written", async () => {
  const signer = pemPair("Pass Type ID: pass.test.fixture");
  const wwdr = pemPair("Fixture WWDR");
  const env: Record<string, string> = {
    SUPABASE_URL,
    SUPABASE_SERVICE_ROLE_KEY: "service-fixture",
    APPLE_PASS_CERT_PEM: signer.cert,
    APPLE_PASS_KEY_PEM: signer.key,
    APPLE_WWDR_CERT_PEM: wwdr.cert,
    APPLE_PASS_TYPE_ID: "pass.test.fixture",
    APPLE_TEAM_ID: "TEAMFIXTURE",
  };
  for (const [key, value] of Object.entries(env)) Deno.env.set(key, value);

  const writes: Write[] = [];
  const realFetch = globalThis.fetch;
  const realServe = Deno.serve;
  let handler: ((req: Request) => Response | Promise<Response>) | undefined;
  globalThis.fetch = postgrestStub(writes);
  Object.defineProperty(Deno, "serve", {
    configurable: true,
    writable: true,
    value: (fn: (req: Request) => Response | Promise<Response>) => {
      handler = fn;
    },
  });
  try {
    await import("./index.ts");
    assert(handler, "the function registers a handler");
    const response = await handler(
      new Request("https://functions.test/ticket_wallet_apple", {
        method: "POST",
        headers: { Authorization: "Bearer session-fixture", "Content-Type": "application/json" },
        body: JSON.stringify({ ticketId: TICKET_ID, eventId: "7" }),
      }),
    );
    assertEquals(response.status, 200, await response.clone().text());
    assertEquals(response.headers.get("Content-Type"), "application/vnd.apple.pkpass");
    const zip = new Uint8Array(await response.arrayBuffer());
    assertEquals([...zip.slice(0, 4)], [0x50, 0x4b, 0x03, 0x04]);

    const refresh = writes.filter((w) => w.table === "tickets" && w.method === "PATCH");
    assertEquals(refresh.length, 1);
    assert(
      typeof (refresh[0].body as { wallet_pass_updated_at?: unknown }).wallet_pass_updated_at === "string",
      "wallet_pass_updated_at is written",
    );
  } finally {
    globalThis.fetch = realFetch;
    Object.defineProperty(Deno, "serve", { configurable: true, writable: true, value: realServe });
    for (const key of Object.keys(env)) Deno.env.delete(key);
  }
});
