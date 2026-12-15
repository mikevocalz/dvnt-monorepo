/**
 * The toast for a room report, the same on app and web (04-glossary.md rule 10,
 * rows for room/[id].tsx 2054-2079). Server error text never reaches the
 * person: it is a database message, not something they can act on.
 */
export type ReportRoomOutcome =
  | { ok: true }
  | { ok: false; reason: "signed_out" | "failed" };

export interface ReportRoomToast {
  type: "success" | "error";
  title: string;
  message: string;
}

export function reportRoomToast(result: ReportRoomOutcome): ReportRoomToast {
  if (result.ok) {
    return { type: "success", title: "Report sent", message: "Our safety team will review this Lynk." };
  }
  if (result.reason === "signed_out") {
    return { type: "error", title: "Report not sent", message: "Sign in to report this Lynk." };
  }
  return { type: "error", title: "Report not sent", message: "Check your connection and try again." };
}
