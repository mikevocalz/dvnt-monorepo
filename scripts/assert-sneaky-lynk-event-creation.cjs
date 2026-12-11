// Drive the actual organizer composer. Only auth, Stripe status, room creation,
// and DB writes are substituted; no production accounts, tickets, or charges.
const assert = require("node:assert/strict");

module.exports = async function assertCreation(browser, base) {
  const first = async (viewport) => {
    const context = await browser.newContext({ viewport, isMobile: viewport.width < 500, timezoneId: "America/New_York" });
    // Fail closed if a dependency bypasses the mocked network adapters.
    await context.route("**/*", (route) => new URL(route.request().url()).origin === base ? route.continue() : route.abort());
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(base + "/feed/events/create?fixture=lynk-create");
    try {
      await page.getByPlaceholder("What's the event called?").fill("Private QA Lynk", { timeout: 7000 });
    } catch (error) {
      throw new Error(`Composer missing: ${errors.join("; ")}. ${(await page.locator("body").innerText()).slice(0, 250)}`, { cause: error });
    }
    await page.locator("select").first().selectOption("virtual_session");
    await page.locator('input[type="datetime-local"]').first().fill("2030-01-04T20:00");
    await page.getByLabel("Online event").check();
    await page.getByRole("checkbox", { name: /add an event lynk/i }).check();
    return { context, page, errors };
  };
  const result = (page) => page.evaluate(() => window.editorFixture.writes);
  const pub = (page) => page.getByRole("button", { name: "Publish", exact: true }).click();
  const price = (page) => page.getByPlaceholder("0.00", { exact: true }).first();
  const paid = async (page) => {
    await page.getByLabel("Sell tickets", { exact: true }).check();
    await price(page).fill("10");
    await page.getByRole("checkbox", { name: /I accept the ticketing agreement/ }).check();
  };

  for (const viewport of [{ width: 393, height: 852 }, { width: 1440, height: 900 }]) {
    let f = await first(viewport), p = f.page;
    try {
      // Reproduce the stale price AND quantity after an organizer goes free.
      await paid(p);
      await p.locator('input[inputmode="numeric"]').first().fill("100");
      await p.getByLabel("Sell tickets", { exact: true }).uncheck();
      const plan = viewport.width < 500 ? 10 : 50;
      await p.evaluate((capacity) => { window.editorFixture.planCapacity = capacity; }, plan);
      await pub(p);
      await p.waitForURL(/\/events\/42$/);
      const calls = await result(p);
      assert.deepEqual(calls.map((call) => call.kind), ["room", "event", "tier"]);
      assert.equal(calls[1].value.lynkRoomId, calls[0].id);
      assert.equal(calls[1].value.ticketingEnabled, false);
      assert.equal(calls[1].value.price, 0);
      assert.equal(calls[2].value.name, "RSVP");
      assert.equal(calls[2].value.priceCents, 0);
      assert.equal(calls[1].value.maxAttendees, plan - 1);
      assert.equal(calls[2].value.quantityTotal, plan - 1);
      assert.equal(calls[2].value.eventId, "42");
      assert.deepEqual(f.errors, []);
    } finally { await f.context.close(); }

    f = await first(viewport); p = f.page;
    try {
      await paid(p);
      await p.getByRole("radio", { name: /link only/i }).click();
      const hide = p.getByRole("switch", { name: /hide event/i });
      await hide.check();
      await p.getByText(/turn off hide event to let new guests open the link/i).waitFor();
      await hide.uncheck();
      const capacity = p.getByRole("textbox", { name: "Capacity" });
      assert.equal(await capacity.getAttribute("placeholder"), "49");
      await capacity.fill("100");
      await pub(p);
      await p.getByText(/up to 49 tickets.*lower the capacity/i).first().waitFor();
      assert.deepEqual(await result(p), [], "over-capacity must not prepare a room or publish");
      await capacity.fill("49");
      await pub(p);
      await p.waitForURL(/\/events\/42$/);
      const calls = await result(p);
      assert.deepEqual(calls.map((call) => call.kind), ["payouts", "room", "event", "tier"]);
      assert.equal(calls[0].ready, true);
      assert.equal(calls[1].value.isPublic, false);
      assert.equal(calls[2].value.isOnline, true);
      assert.equal(calls[2].value.locationType, "virtual");
      assert.equal(calls[2].value.visibility, "link_only");
      assert.equal(calls[2].value.isHidden, false);
      assert.equal(calls[2].value.lynkRoomId, calls[1].id);
      assert.equal(calls[3].value.priceCents, 1000);
      assert.equal(calls[3].value.quantityTotal, 49);
      assert.deepEqual(f.errors, []);
    } finally { await f.context.close(); }

    f = await first(viewport); p = f.page;
    try {
      // A host may also issue $0 tickets instead of using the RSVP toggle.
      await p.getByLabel("Sell tickets", { exact: true }).check();
      await price(p).fill("0");
      await p.evaluate(() => { window.editorFixture.planCapacity = 10; });
      const capacity = p.getByRole("textbox", { name: "Capacity" });
      await capacity.fill("10");
      await pub(p);
      await p.getByText(/up to 9 tickets.*lower the capacity/i).first().waitFor();
      assert.deepEqual((await result(p)).map((call) => call.kind), ["room"]);
      await capacity.fill("9");
      await pub(p);
      await p.waitForURL(/\/events\/42$/);
      const calls = await result(p);
      assert.deepEqual(calls.map((call) => call.kind), ["room", "event", "tier"], "retry uses the original room, no Stripe check");
      assert.equal(calls[1].value.maxAttendees, 9);
      assert.equal(calls[1].value.ticketingEnabled, true);
      assert.equal(calls[1].value.price, 0);
      assert.equal(calls[2].value.priceCents, 0);
      assert.equal(calls[2].value.quantityTotal, 9);
      assert.deepEqual(f.errors, []);
    } finally { await f.context.close(); }

    f = await first(viewport); p = f.page;
    try {
      await paid(p);
      await p.getByRole("radio", { name: "Audio only", exact: true }).check();
      assert.equal(await p.getByLabel("Sell tickets", { exact: true }).count(), 0);
      assert.equal(await p.getByRole("heading", { name: "Ticket add-ons" }).count(), 0);
      await p.getByText(/Always free/).waitFor();
      await p.evaluate(() => { window.editorFixture.planCapacity = 10; });
      await pub(p);
      await p.waitForURL(/\/events\/42$/);
      const calls = await result(p);
      assert.deepEqual(calls.map((call) => call.kind), ["room", "event", "tier"]);
      assert.equal(calls[0].value.hasVideo, false);
      assert.equal(calls[1].value.price, 0);
      assert.equal(calls[1].value.ticketingEnabled, false);
      assert.equal(calls[2].value.priceCents, 0);
      assert.equal(calls[2].value.quantityTotal, 9);
      assert.deepEqual(f.errors, []);
      console.log(`PASS ${viewport.width}px: audio-only created as free, stale paid choices ignored`);
    } finally { await f.context.close(); }

    for (const failure of ["payouts", "room", "ticket"]) {
      f = await first(viewport); p = f.page;
      try {
        await paid(p);
        await p.evaluate((value) => { window.editorFixture.failure = value; }, failure);
        await pub(p);
        if (failure === "ticket") {
          await p.waitForURL(/\/events\/42\/edit$/);
          assert.deepEqual((await result(p)).map((call) => call.kind), ["payouts", "room", "event", "tier"]);
        } else {
          const last = failure === "payouts" ? "Connect payouts first" : "Couldn't publish";
          await p.waitForFunction((title) => window.editorFixture.toasts.some((toast) => toast[1] === title), last);
          assert.deepEqual((await result(p)).map((call) => call.kind), failure === "payouts" ? ["payouts"] : ["payouts", "room"]);
        }
        assert.deepEqual(f.errors, []);
      } finally { await f.context.close(); }
    }
    console.log(`PASS ${viewport.width}px: free RSVP and $0 tickets within plan capacity, $10/49 link-only creation, 100 rejected, payout/room/ticket failure handling`);
  }
};
