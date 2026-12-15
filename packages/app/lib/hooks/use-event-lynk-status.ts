/**
 * Lifecycle of a Sneaky Lynk event for a ticket holder or host on the event
 * page: event-lynk-room "status". Unlike "wait", it never puts the viewer on
 * the host's waiting list.
 *
 * Polls at the live check's pace until the server reports ended or cancelled,
 * then stops and refreshes the event so its cancel reason (and with it the
 * refund explanation) is current.
 */
import { useSyncExternalStore } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { eventLynkApi, type EventLynkStatus } from "@dvnt/app/lib/api/event-lynk";
import { eventLynkLivePollMs, isEventLynkTerminalState } from "@dvnt/app/lib/events/event-lynk";
import { eventKeys } from "@dvnt/app/lib/query-keys";
import { getSessionLifecycle, subscribeSessionLifecycle } from "@dvnt/app/lib/auth/session-lifecycle";
import { useAuthStore } from "@dvnt/app/lib/stores/auth-store";

export function useEventLynkStatus(
  eventId: string,
  options: { enabled: boolean; startsAt: string | null | undefined },
): EventLynkStatus | null {
  const queryClient = useQueryClient();
  const viewerId = useAuthStore((s) => s.user?.id ?? "anon");
  const authenticated = useAuthStore((s) => s.isAuthenticated);
  const session = useSyncExternalStore(subscribeSessionLifecycle, getSessionLifecycle, getSessionLifecycle);
  const numericId = Number(eventId);
  const active = options.enabled && authenticated && session.ready && Number.isSafeInteger(numericId) && numericId > 0;
  const query = useQuery({
    queryKey: ["event-lynk-status", String(viewerId), session.epoch, eventId],
    queryFn: async () => {
      const status = await eventLynkApi.status(numericId);
      if (isEventLynkTerminalState(status.state)) {
        void queryClient.invalidateQueries({ queryKey: eventKeys.detail(eventId) });
      }
      return status;
    },
    enabled: active,
    refetchInterval: (q) =>
      isEventLynkTerminalState(q.state.data?.state) ? false : eventLynkLivePollMs(options.startsAt, Date.now()),
    refetchIntervalInBackground: false,
    staleTime: (q) => (isEventLynkTerminalState(q.state.data?.state) ? Infinity : 10_000),
    retry: 1,
  });
  return active ? query.data ?? null : null;
}
