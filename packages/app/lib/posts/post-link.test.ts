import { strict as assert } from "node:assert";
import { test } from "node:test";
import { parsePostLink } from "./post-link.ts";
import { parsePostLink as parseEdgePostLink } from "../../../../apps/mobile/supabase/functions/_shared/post-link.ts";

for (const [value, href] of [
  [undefined, null],
  [null, null],
  ["  ", null],
  [" HTTPS://Example.com ", "https://example.com/"],
  ["http://localhost:8080/path", "http://localhost:8080/path"],
  ["https://example.com/post?x=@#part", "https://example.com/post?x=@#part"],
  ["https://café.example/news", "https://xn--caf-dma.example/news"],
] as const) {
  test(`normalizes ${String(value)} without fetching it`, () => {
    assert.deepEqual(parsePostLink(value), { valid: true, href });
    assert.deepEqual(parsePostLink(value), parseEdgePostLink(value));
  });
}

for (const value of [
  42, [], {}, "example.com", "//example.com", "https:/example.com",
  "https:///example.com", "https://example.com:bad", "https://%40example.com",
  "https://login:password@example.com", "https://@example.com",
  "javascript:alert(1)", "data:text/html,invalid", "file:///tmp/no",
  "https://example.com https://second.example", "https://example.com\n/path",
  "https://example.com\\url", "https://example.com/" + "a".repeat(2048),
]) {
  test(`rejects invalid input fixture ${typeof value === "string" ? value.slice(0, 40) : JSON.stringify(value)}`, () => {
    assert.equal(parsePostLink(value).valid, false);
    assert.deepEqual(parsePostLink(value), parseEdgePostLink(value));
  });
}
