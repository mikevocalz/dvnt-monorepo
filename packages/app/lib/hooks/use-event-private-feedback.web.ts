import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "../supabase/client";

const modeKey = (id: string, viewer: string) => ["event-feedback-mode", id, viewer] as const;

interface FeedbackSettings { privateFeedback: boolean; showPublicReviews: boolean }

export function useEventFeedbackSettings(eventId: string, viewer: string) {
  return useQuery({
    queryKey: modeKey(eventId, viewer),
    enabled: /^[1-9]\d*$/.test(eventId),
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_event_feedback_settings", { p_event_id: Number(eventId) });
      if (error) throw error;
      if (!data || typeof data.privateFeedback !== "boolean" || typeof data.showPublicReviews !== "boolean") return null;
      return data as FeedbackSettings;
    },
    staleTime: 0,
  });
}

export function useSetEventFeedbackMode(eventId: string, viewer: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async ({ field, value }: { field: keyof FeedbackSettings; value: boolean }) => {
      const p_event_id = Number(eventId);
      const { data, error } = field === "privateFeedback"
        ? await supabase.rpc("set_event_feedback_mode", { p_event_id, p_enabled: value })
        : await supabase.rpc("set_event_public_reviews_visible", { p_event_id, p_visible: value });
      if (error) throw error;
      if (data !== value) throw new Error("Feedback setting could not be verified.");
      return { field, value };
    },
    onSuccess: ({ field, value }) => {
      client.setQueryData<FeedbackSettings | null>(modeKey(eventId, viewer), previous =>
        previous ? { ...previous, [field]: value } : previous,
      );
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
