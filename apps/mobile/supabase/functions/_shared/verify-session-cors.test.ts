import { assertEquals } from "jsr:@std/assert@1.0.19";
import { CORS_HEADERS, optionsResponse } from "./verify-session.ts";

const headersOf = (response: Response) => Object.fromEntries(response.headers.entries());
const lower = (headers: Record<string, string>) =>
  Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));

Deno.test("preflight without a request keeps the legacy wildcard headers", () => {
  const response = optionsResponse();
  assertEquals(response.status, 204);
  assertEquals(headersOf(response), lower(CORS_HEADERS));
});

Deno.test("preflight with a request reflects an allowed web origin", () => {
  const response = optionsResponse(
    new Request("https://fn.test", { method: "OPTIONS", headers: { Origin: "https://dvntapp.live" } }),
  );
  assertEquals(response.status, 204);
  assertEquals(response.headers.get("Access-Control-Allow-Origin"), "https://dvntapp.live");
  assertEquals(response.headers.get("Vary"), "Origin");
});

Deno.test("preflight with a native request (no Origin) stays wildcard", () => {
  const response = optionsResponse(new Request("https://fn.test", { method: "OPTIONS" }));
  assertEquals(response.headers.get("Access-Control-Allow-Origin"), "*");
  assertEquals(response.headers.get("Vary"), null);
});
