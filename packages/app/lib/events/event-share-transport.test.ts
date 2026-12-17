import assert from "node:assert/strict";
import test from "node:test";
import { eventSharePath } from "./event-discovery.ts";
import { copyEventShareLink, shareEventOnWeb } from "./event-share-transport.ts";

const title = "Fixture event";
const token = "0123456789abcdef".repeat(2); // Synthetic legacy share slug; never a live link.
for (const [visibility, path] of [["public", "/e/111"], ["link_only", `/events/${token}`]]) {
  const url = "https://dvntapp.live" + eventSharePath({ id: 111, visibility, shareSlug: token });
  const data = { title, url };
  test(`${visibility} sends the exact event link to the share sheet, without touching clipboard`, async () => {
    assert.equal(url, "https://dvntapp.live" + path);
    let calls = 0;
    assert.equal(await shareEventOnWeb({
      canShare: payload => { assert.deepEqual(payload, data); return true; },
      share: async payload => { assert.deepEqual(payload, data); calls++; },
      clipboard: { writeText: async () => { assert.fail("unexpected copy after successful share"); } },
    }, data), "shared");
    assert.equal(calls, 1);
  });
  test(`${visibility} uses the same link for desktop copy and unsupported native payloads`, async () => {
    const writes: string[] = [];
    const clipboard = { writeText: async (value: string) => { writes.push(value); } };
    assert.equal(await shareEventOnWeb({ clipboard }, data), "copied");
    assert.equal(await shareEventOnWeb({ clipboard, canShare: () => false, share: async () => assert.fail("unsupported share") }, data), "copied");
    assert.deepEqual(writes, [url, url]);
  });
}

const data = { title, url: "https://dvntapp.live/e/111" };
test("dismissal does not copy or show a fallback; rejection requests a fresh copy gesture", async () => {
  let copied = "";
  const clipboard = { writeText: async (text: string) => { copied = text; } };
  assert.equal(await shareEventOnWeb({ clipboard, share: async () => { throw new DOMException("Cancelled", "AbortError"); } }, data), "dismissed");
  assert.equal(await shareEventOnWeb({ clipboard, share: async () => { throw new DOMException("Not allowed", "NotAllowedError"); } }, data), "manual");
  assert.equal(copied, "");
  assert.equal(await copyEventShareLink({ clipboard }, data.url), true);
  assert.equal(copied, data.url);
});

test("denied or absent clipboard keeps the selectable link path instead of claiming success", async () => {
  for (const browser of [{}, { clipboard: { writeText: async () => { throw new DOMException("Denied", "NotAllowedError"); } } }]) {
    assert.equal(await shareEventOnWeb(browser, data), "manual");
    assert.equal(await copyEventShareLink(browser, data.url), false);
  }
});
