import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "../supabase/client";

const modeKey = (id: string, viewer: string) => ["event-feedback-mode", id, viewer] as const;

export function useEventFeedbackMode(eventId: string, viewer: string) {
  return useQuery({
    queryKey: modeKey(eventId, viewer),
    enabled: /^[1-9]\d*$/.test(eventId),
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_event_feedback_mode", { p_event_id: Number(eventId) });
      if (error) throw error;
      return typeof data === "boolean" ? data : null;
    },
    staleTime: 0,
  });
}

export function useSetEventFeedbackMode(eventId: string, viewer: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (enabled: boolean) => {
      const { data, error } = await supabase.rpc("set_event_feedback_mode", { p_event_id: Number(eventId), p_enabled: enabled });
      if (error) throw error;
      if (data !== enabled) throw new Error("Feedback setting could not be verified.");
      return enabled;
    },
    onSuccess: (enabled) => {
      client.setQueryData(modeKey(eventId, viewer), enabled);
      void client.invalidateQueries({ queryKey: modeKey(eventId, viewer) });
    },
  });
}

export function useSubmitPrivateEventFeedback(eventId: string, viewer: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async ({ rating, comment }: { rating: number; comment: string }) => {
      const { error } = await supabase.rpc("submit_event_private_feedback", {
        p_event_id: Number(eventId), p_rating: rating, p_comment: comment,
      });
      if (error) throw error;
    },
    onSettled: () => { void client.invalidateQueries({ queryKey: modeKey(eventId, viewer) }); },
  });
}

interface PrivateFeedbackRow { rating: number; comment: string | null; updated_at: string }

export function usePrivateEventFeedbackInbox(eventId: string, viewer: string, page: number, enabled: boolean) {
  return useQuery({
    // Never share private rows via the public review cache or persist them.
    queryKey: ["private-event-feedback-inbox", eventId, viewer, page],
    enabled,
    gcTime: 0,
    queryFn: async ({ signal }) => {
      const { data, error } = await supabase.rpc("get_event_private_feedback", {
        p_event_id: Number(eventId), p_offset: page * 25,
      }).abortSignal(signal);
      if (error) throw error;
      return (data ?? []) as PrivateFeedbackRow[];
    },
  });
}
