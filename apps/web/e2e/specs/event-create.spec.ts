/**
 * Event creation composer — form render, required-field gating, and a11y of the
 * controls. Does NOT publish: a published event is real production data behind
 * an owner-scoped teardown, and everything worth asserting about the composer
 * (that it renders authed, that publish is gated, that its controls are
 * reachable) is provable without creating a row.
 *
 * Ground truth (recon 2026-09-04): both /events/create and /feed/events/create
 * render the same CreateEventScreen (event-create.web.tsx). Required to publish:
 * Title, Type, Start, Location-or-Online (event-form.ts:143-175). Publish is a
 * <button> with text "Publish", no aria-label. The visibility/age toggle groups
 * are role-less <button>s with colour-only selection — invisible to AT.
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test, expect } from "@playwright/test";
import { collectPageErrors, gotoAuthed } from "../support/session";

test.describe("event composer (authed, no publish)", () => {
  test("both create routes render the same authed composer", async ({ page }) => {
    for (const route of ["/events/create", "/feed/events/create"]) {
      const errors = collectPageErrors(page);
      await gotoAuthed(page, route);
      // Title is the one field the recon confirms is a real textbox with a name.
      // Named by placeholder, not the visible "Event title *" label — the
      // label is an unbound <generic> (finding E2E-EVT-1, fixme below).
      await expect(
        page.getByPlaceholder(/what's the event called/i),
        `${route}: title field`,
      ).toBeVisible();
      await expect(
        page.getByRole("button", { name: "Publish" }),
        `${route}: publish button`,
      ).toBeVisible();
      expect(errors, `console errors on ${route}`).toEqual([]);
    }
  });

  test("the required fields are present and reachable", async ({ page }) => {
    await gotoAuthed(page, "/feed/events/create");

    // Title — named only by placeholder (label unbound, E2E-EVT-1).
    await expect(page.getByPlaceholder(/what's the event called/i)).toBeVisible();
    // Type — a native <select>, real combobox role but ALSO no bound name.
    await expect(page.getByRole("combobox").first()).toBeVisible();
    // Start — datetime-local input, no bound label either. Two exist (start +
    // end), so scope to the first.
    await expect(page.locator('input[type="datetime-local"]').first()).toBeVisible();
  });

  test("publishing an empty form does not silently succeed", async ({ page }) => {
    await gotoAuthed(page, "/feed/events/create");
    const publish = page.getByRole("button", { name: "Publish" });
    await publish.click();

    // The audit sign-off requires blocked publishes to explain themselves, not
    // dim silently (event-creation-audit A3). An empty publish surfaces an
    // alert and stays on the composer — the failure mode to guard against is a
    // silent redirect to a live /events/<id>.
    await expect(page.getByRole("alert")).toBeVisible();
    await expect(page).toHaveURL(/\/feed\/events\/create/);
  });

  test("image and video flyers accept dropped files and keep the picker", async ({ page }) => {
    // Keep this local to the composer: no media upload or saved draft.
    await page.route("**/*", (route) => {
      const method = route.request().method();
      const url = route.request().url();
      if (method !== "GET" && /(?:event.?draft|media.?upload)/i.test(url)) {
        return route.abort();
      }
      return route.fallback();
    });
    await gotoAuthed(page, "/feed/events/create");
    const image = page.locator('[data-event-flyer-drop="image/*"]');
    const video = page.locator('[data-event-flyer-drop="video/*"]');
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGMAAQAABQABDQottAAAAABJRU5ErkJggg==", "base64");
    const mp4 = readFileSync(resolve(__dirname, "../../../../packages/app/assets/dvntappbackground.mp4"));

    const drop = async (target: typeof image, name: string, type: string, bytes: Buffer) => {
      const dataTransfer = await page.evaluateHandle(({ name, type, base64 }) => {
        const transfer = new DataTransfer();
        const data = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
        transfer.items.add(new File([data], name, { type }));
        return transfer;
      }, { name, type, base64: bytes.toString("base64") });
      try {
        await target.dispatchEvent("dragover", { dataTransfer });
        await expect(target).toHaveClass(/border-white\/80/);
        await target.dispatchEvent("drop", { dataTransfer });
        await expect(target).not.toHaveClass(/border-white\/80/);
      } finally {
        await dataTransfer.dispose();
      }
    };

    await drop(image, "flyer.png", "image/png", png);
    const poster = image.locator("img");
    await expect(poster).toHaveAttribute("src", /^blob:/);
    const posterSrc = await poster.getAttribute("src");

    await drop(video, "wrong-slot.png", "image/png", png);
    await expect(video.locator("video")).toHaveCount(0);
    await drop(video, "flyer.mp4", "video/mp4", mp4);
    await expect(video.locator("video")).toHaveAttribute("src", /^blob:/);
    await expect(poster).toHaveAttribute("src", posterSrc!);

    await page.getByLabel("Upload flyer image", { exact: true })
      .setInputFiles({ name: "replacement.png", mimeType: "image/png", buffer: png });
    await expect(poster).not.toHaveAttribute("src", posterSrc!);
    await expect(video.locator("video")).toHaveCount(1);
  });

  test.describe("a11y findings (documented, expected-fail)", () => {
    // These encode defects the recon found. They are `.fixme` so the suite stays
    // green while naming the debt precisely — flip to active as each is fixed.
    test.fixme(
      "visibility/age toggles expose a selection role",
      async ({ page }) => {
        await gotoAuthed(page, "/feed/events/create");
        // event-create.web.tsx:841-871 renders these as role-less <button>s with
        // colour-only selection — invisible to assistive tech and to getByRole.
        await expect(
          page.getByRole("radio").or(page.getByRole("switch")).first(),
        ).toBeVisible();
      },
    );

    test.fixme("form fields are named by a bound label, not a placeholder", async ({ page }) => {
      await gotoAuthed(page, "/feed/events/create");
      // E2E-EVT-1: "Event title *" renders as an unbound <generic>; the input's
      // only accessible name is its placeholder, which disappears once typed
      // into. Same for Type/Start/Venue. WCAG 2.1 AA 3.3.2 / 1.3.1.
      await expect(page.getByRole("textbox", { name: /event title/i })).toBeVisible();
    });

    test.fixme("the flyer file inputs have accessible names", async ({ page }) => {
      await gotoAuthed(page, "/feed/events/create");
      // Both slots are hidden <input type=file> with no aria-label / id — a
      // screen reader announces "file, button" with no purpose (recon §7).
      await expect(
        page.getByLabel(/video flyer/i).or(page.getByLabel(/flyer image/i)),
      ).toBeVisible();
    });
  });
});
