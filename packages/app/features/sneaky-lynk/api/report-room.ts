import { supabase } from "@dvnt/app/lib/supabase/client";
import { getCurrentUserAuthId } from "@dvnt/app/lib/api/auth-helper";

export type ReportRoomResult =
  | { ok: true }
  | { ok: false; reason: "signed_out" | "failed" };

/**
 * Files a report against a live Lynk. Writes the same `reports_video_rooms`
 * row the native room writes, so the safety team reads one queue for both
 * clients. The table is insert-only for clients and nothing is sent on the
 * room channel: nobody in the Lynk learns that a report exists or who made it.
 */
export async function reportLynkRoom(params: {
  roomId: string;
  roomTitle: string;
}): Promise<ReportRoomResult> {
  try {
    const reporterId = await getCurrentUserAuthId();
    if (!reporterId) return { ok: false, reason: "signed_out" };

    const { error } = await supabase.from("reports_video_rooms").insert({
      room_id: params.roomId,
      reporter_id: reporterId,
      reason: "in_room_report",
      details: `Reported from active Lynk room: ${params.roomTitle}`,
    });
    if (error) throw error;
    return { ok: true };
  } catch (error) {
    console.error("[SneakyLynk:Server] Report room failed:", error);
    return { ok: false, reason: "failed" };
  }
}
