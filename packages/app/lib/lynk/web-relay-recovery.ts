/** A recovery action may re-dial only the currently owned, unhealthy handle. */
type RelayHandle = {
  status: { peek(): string };
  error: { peek(): unknown };
  url: { peek(): URL | undefined };
  closed: { peek(): unknown };
  enabled: { peek(): boolean; set(enabled: boolean): void };
};

export const WEB_RELAY_RECOVERY_MS = 12_000;

export function retryWebRelay(
  current: () => RelayHandle | null,
  refresh: () => Promise<unknown>,
  schedule: (resume: () => void) => void = resume => { setTimeout(resume, 0); },
) {
  const relay = current();
  if (!relay || relay.closed.peek() !== undefined || !relay.enabled.peek()) return false;
  if (relay.status.peek() === "connected" && !relay.error.peek()) return false;
  if (!relay.url.peek()) {
    // Never guess, reconstruct, or reuse a stale grant. The session enforces
    // room identity, audience and expiry on this fresh authorization request.
    void refresh().catch(() => {});
    return true;
  }
  relay.enabled.set(false);
  schedule(() => {
    if (current() !== relay || relay.closed.peek() !== undefined) return;
    // No URL after revocation is safe: re-enabling a URL-less SDK handle
    // doesn't dial. A later usable URL still requires server authorization.
    relay.enabled.set(true);
  });
  return true;
}
