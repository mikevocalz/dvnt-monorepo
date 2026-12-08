import { useEffect, useRef } from "react";
import type * as Moq from "@moq/net";
import type { Signal } from "@moq/signals";
import { createRelayAuthorization, type RelayGrant } from "./moq-relay-authorization";
import { firstJoinRelayGrant } from "./first-join-relay";

function isFirstPartyRelayBuiltIn(): boolean {
  // Next replaces the literal reference in a web build. Raw browser bundles
  // (including fixtures) may have no Node process shim and must default off.
  try { return process.env.NEXT_PUBLIC_LYNK_FIRST_PARTY_RELAY === "1"; }
  catch { return false; }
}

/** Observe SDK status directly so a real drop uses the latest grant before
 * the SDK's retry, rather than waiting for React to render a connection state. */
export function useMoqRelayAuthorization(
  connection: Moq.Connection | null,
  url: Signal<URL | undefined>,
  grant: RelayGrant | null,
  authorizationScope: string,
) {
  const authorization = useRef<ReturnType<typeof createRelayAuthorization> | null>(null);
  useEffect(() => {
    if (!connection) return;
    const current = createRelayAuthorization({
      status: connection.status,
      error: connection.error,
      setUrl: (next) => url.set(next),
    });
    authorization.current = current;
    return () => {
      current.close();
      if (authorization.current === current) authorization.current = null;
    };
  }, [connection, url]);
  useEffect(() => {
    const routed = typeof window === "undefined" ? grant : firstJoinRelayGrant(
      grant, isFirstPartyRelayBuiltIn(), {
        userAgent: navigator.userAgent, maxTouchPoints: navigator.maxTouchPoints,
        hasWebTransport: typeof globalThis.WebTransport !== "undefined",
      },
    );
    authorization.current?.authorize(routed, authorizationScope);
  }, [connection, grant, authorizationScope]);
}
