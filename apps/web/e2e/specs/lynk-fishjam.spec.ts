/**
 * Sneaky Lynk on the Fishjam conference with N real accounts (2 by default, up
 * to 7): a host and N-1 guests join one Lynk from separate browser contexts,
 * and every client sees every other client's tile with decoded video and its
 * name in the room's People panel.
 *
 * It creates real rooms and real Fishjam peers, so it never runs against
 * production and never runs in CI (Mike, 2026-12-14). Run it by hand against a
 * web build that points at an isolated Supabase branch.
 *
 * Environment (apps/web/.env.e2e.local, read by playwright.config.ts):
 *   E2E_BASE_URL            Origin of the web build under test. The spec refuses
 *                           dvntapp.live and any subdomain of it.
 *   E2E_LYNK_CLIENTS        How many clients join, host included. 2..7, default 2.
 *   E2E_LYNK_ACCOUNT_<n>_EMAIL / E2E_LYNK_ACCOUNT_<n>_PASSWORD
 *                           One verified 18+ account per client, n = 1..N.
 *                           Account 1 hosts and needs a plan that allows N
 *                           people in a Lynk. Every account must be distinct.
 * The web build itself must be started with the branch's
 * NEXT_PUBLIC_SUPABASE_URL and publishable key, the branch's Fishjam app
 * (FISHJAM_APP_ID / FISHJAM_API_KEY set as branch edge-function secrets), and
 * the branch's edge functions deployed. Without every variable above the spec
 * skips with the name of what is missing.
 *
 * Run: pnpm --filter web exec playwright test e2e/specs/lynk-fishjam.spec.ts --project chromium-desktop-1440
 */

import { test, expect, type Browser, type BrowserContext, type Page } from "@playwright/test";

const MAX_CLIENTS = 7;
const PWA_DISMISS_KEY = "dvnt-pwa-install-dismissed";

type Account = { email: string; password: string };
type Client = { context: BrowserContext; page: Page; username: string };

function clientCount(): number {
  const raw = process.env.E2E_LYNK_CLIENTS ?? "2";
  const count = Number(raw);
  if (!Number.isInteger(count) || count < 2 || count > MAX_CLIENTS) {
    throw new Error(`E2E_LYNK_CLIENTS must be an integer from 2 to ${MAX_CLIENTS}, got "${raw}"`);
  }
  return count;
}

function accounts(count: number): { accounts: Account[]; missing: string[] } {
  const found: Account[] = [];
  const missing: string[] = [];
  for (let n = 1; n <= count; n++) {
    const email = process.env[`E2E_LYNK_ACCOUNT_${n}_EMAIL`];
    const password = process.env[`E2E_LYNK_ACCOUNT_${n}_PASSWORD`];
    if (!email) missing.push(`E2E_LYNK_ACCOUNT_${n}_EMAIL`);
    if (!password) missing.push(`E2E_LYNK_ACCOUNT_${n}_PASSWORD`);
    if (email && password) found.push({ email, password });
  }
  return { accounts: found, missing };
}

function isProduction(baseURL: string): boolean {
  return /(^|\.)dvntapp\.live$/i.test(new URL(baseURL).hostname);
}

async function signIn(browser: Browser, baseURL: string, account: Account): Promise<Client> {
  const context = await browser.newContext({ baseURL, permissions: ["camera", "microphone"] });
  // The install promo is a modal on a timer that lands over the pre-join gate.
  await context.addInitScript((key) => {
    try { localStorage.setItem(key, "1"); } catch { /* storage blocked: the promo is not under test */ }
  }, PWA_DISMISS_KEY);
  const page = await context.newPage();
  await page.goto("/auth/login");
  await page.getByLabel("Email", { exact: true }).fill(account.email);
  await page.getByLabel("Password", { exact: true }).fill(account.password);
  await page.getByRole("button", { name: /log ?in|sign ?in/i }).click();
  await page.waitForURL(/\/feed(\/|$)/, { timeout: 30_000 });
  // "auth-storage" is the persist key in lib/stores/auth-store.ts.
  const username = await page.evaluate(() => {
    try {
      const raw = localStorage.getItem("auth-storage");
      return raw ? (JSON.parse(raw)?.state?.user?.username as string | undefined) ?? null : null;
    } catch {
      return null;
    }
  });
  expect(username, `could not read the username of ${account.email}`).toBeTruthy();
  return { context, page, username: username! };
}

/** Video Lynk, public, not app-only, so browser guests can open it by URL. */
async function createLynk(host: Page, title: string): Promise<string> {
  await host.goto("/feed/sneaky-lynk/create");
  await host.locator("#lynk-title").fill(title);
  const video = host.getByRole("switch", { name: "Enable Video" });
  if ((await video.getAttribute("aria-checked")) !== "true") await video.click();
  await expect(video).toHaveAttribute("aria-checked", "true");
  await expect(host.getByRole("switch", { name: "Public Lynk" })).toHaveAttribute("aria-checked", "true");
  await expect(host.getByRole("switch", { name: "App-only room" })).toHaveAttribute("aria-checked", "false");
  await host.getByRole("button", { name: "Start Lynk" }).click();
  await host.waitForURL(/\/feed\/sneaky-lynk\/room\/[^/?]+/, { timeout: 30_000 });
  return new URL(host.url()).pathname.split("/").pop()!;
}

/** Passes the pre-join gate when it is shown and waits for the conference. */
async function enterRoom(page: Page) {
  const join = page.getByRole("button", { name: /^Join Lynk$/ });
  const connected = page.locator('main[data-room-phase="connected"]');
  await expect(join.or(connected).first()).toBeVisible({ timeout: 30_000 });
  if (await join.isVisible()) {
    // Prejoin starts with the camera off on web and native.
    const camera = page.getByRole("button", { name: "Turn camera on" });
    if (await camera.isVisible()) await camera.click();
    await join.click();
  }
  await expect(connected).toBeVisible({ timeout: 45_000 });
  await expect(page.locator('main[data-lynk-media-transport="fishjam-webrtc"]')).toBeVisible();
}

async function turnCameraOn(page: Page) {
  const main = page.locator("main[data-room-phase]");
  if ((await main.getAttribute("data-camera-on")) === "true") return;
  await page.getByRole("button", { name: "Turn camera on" }).first().click();
  await expect(main).toHaveAttribute("data-camera-on", "true", { timeout: 20_000 });
}

async function leave(client: Client) {
  try {
    await client.page.getByRole("button", { name: "Leave Lynk" }).first().click({ timeout: 5_000 });
    await client.page.waitForURL((url) => !/\/sneaky-lynk\/room\//.test(url.pathname), { timeout: 15_000 });
  } catch {
    // The room may already have ended; the assertions above decide the result.
  }
}

test.describe("sneaky lynk — Fishjam conference, N clients", () => {
  test.describe.configure({ mode: "serial", timeout: 300_000 });

  test("host and guests each see every other tile and roster entry", async ({ browser, baseURL }) => {
    const count = clientCount();
    const { accounts: signIns, missing } = accounts(count);
    test.skip(!baseURL, "E2E_BASE_URL is not set");
    test.skip(missing.length > 0, `missing ${missing.join(", ")}`);
    if (isProduction(baseURL!)) throw new Error("This spec creates real rooms and must not run against DVNT production.");
    expect(new Set(signIns.map((a) => a.email.toLowerCase())).size, "every account must be a different identity").toBe(count);

    const clients: Client[] = [];
    try {
      for (const account of signIns) clients.push(await signIn(browser, baseURL!, account));
      expect(new Set(clients.map((c) => c.username)).size, "two accounts resolved to the same user").toBe(count);

      const [host, ...guests] = clients;
      const roomId = await createLynk(host.page, `E2E Fishjam ${count} clients ${Date.now()}`);
      await enterRoom(host.page);
      for (const guest of guests) {
        await guest.page.goto(`/feed/sneaky-lynk/room/${roomId}`);
        await enterRoom(guest.page);
      }
      for (const client of clients) await turnCameraOn(client.page);

      for (const client of clients) {
        const others = clients.filter((c) => c !== client);
        // Tiles: one per other client, each with decoded remote video.
        const remoteTiles = client.page.locator('[data-tile]:not([data-tile="local"])');
        await expect(remoteTiles, `${client.username} sees ${count - 1} remote tiles`).toHaveCount(count - 1, { timeout: 60_000 });
        await expect(
          client.page.locator('[data-tile]:not([data-tile="local"])[data-remote-video="decoded"]'),
          `${client.username} decodes video from every other client`,
        ).toHaveCount(count - 1, { timeout: 60_000 });

        // Roster: the People panel lists everyone, from the realtime roster.
        await client.page.getByRole("button", { name: "Participants" }).click();
        // A side panel is a dialog on narrow screens and a docked region on desktop.
        const panel = client.page.locator('[role="dialog"], [role="complementary"]').filter({ hasText: "In the room" }).first();
        await expect(panel).toContainText(`In the room · ${count}`, { timeout: 30_000 });
        for (const other of others) {
          await expect(panel, `${client.username} lists ${other.username}`).toContainText(other.username);
        }
        await client.page.getByRole("button", { name: "Participants" }).click();
      }
    } finally {
      // Guests first, so the host's leave ends an empty room.
      for (const client of clients.slice(1)) await leave(client);
      if (clients[0]) await leave(clients[0]);
      for (const client of clients) await client.context.close();
    }
  });
});
