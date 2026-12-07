/**
 * Whether an event's Lynk room is live, for a guest on the event page.
 *
 * Guests cannot read the event's lifecycle and must not heartbeat the waiting
 * room from the event page (that would put them on the host's waiting list).
 * The live Lynks list is the one server answer open to them: it lists a live
 * Sneaky Lynk event for everyone who can see the event.
 */
import { useSyncExternalStore } from "react";
import { useQuery } from "@tanstack/react-query";
import { sneakyLynkApi } from "../api/supabase";
import { eventLynkLivePollMs } from "@dvnt/app/lib/events/event-lynk";
import { getSessionLifecycle, subscribeSessionLifecycle } from "@dvnt/app/lib/auth/session-lifecycle";
import { useAuthStore } from "@dvnt/app/lib/stores/auth-store";

export function useEventLynkLive(
  roomId: string | null | undefined,
  options: { enabled: boolean; startsAt: string | null | undefined },
): boolean {
  const viewerId = useAuthStore((s) => s.user?.id ?? "anon");
  const authenticated = useAuthStore((s) => s.isAuthenticated);
  const session = useSyncExternalStore(subscribeSessionLifecycle, getSessionLifecycle, getSessionLifecycle);
  const active = options.enabled && authenticated && session.ready && !!roomId;
  const query = useQuery({
    queryKey: ["event-lynk-live", String(viewerId), session.epoch, roomId ?? ""],
    queryFn: async () => {
      const rooms = await sneakyLynkApi.getLiveRooms();
      return rooms.some((room) => room.id === roomId && room.isLive === true);
    },
    enabled: active,
    refetchInterval: () => eventLynkLivePollMs(options.startsAt, Date.now()),
    refetchIntervalInBackground: false,
    staleTime: 10_000,
    retry: 1,
  });
  return active && query.data === true;
}
