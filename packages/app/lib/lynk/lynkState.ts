/**
 * Lynk conference connection states, shared by the web (`FishjamConference`)
 * and native (`useLynkConference`) conference paths:
 *
 *   idle → requesting-token → connecting → live → reconnecting → ended
 *                                  └──────────────────────────→ error
 */
export type LynkState =
  | "idle"
  | "requesting-token"
  | "connecting"
  | "live"
  | "reconnecting"
  | "ended"
  | "error";
