import { PLANS } from "./plans.ts";
import { lynkDurationLabel, lynkPeopleLabel } from "./lynk-plan-copy.ts";
import type { Entitlements } from "./types.ts";

/**
 * Presentation only: room creation still enforces admission on the server.
 * seatCap is the server room size (useLynkRoomSeatCap); the size line is left
 * out until it is known.
 */
export function lynkCreateSummary({ entitlements, isLoading, isError }: {
  entitlements: Entitlements;
  isLoading: boolean;
  isError: boolean;
}, seatCap?: number) {
  if (isLoading) return { title: "Your Lynk benefits", description: "Loading your membership benefits…", benefits: [] as string[] };
  if (isError) return { title: "Your Lynk benefits", description: "Membership benefits are temporarily unavailable. Your plan has not been changed.", benefits: [] as string[] };
  const plan = PLANS[entitlements.planKey];
  return {
    title: entitlements.planKey === "free" ? "Free Lynk access" : `${plan.name} · Lynk included`,
    description: entitlements.planKey === "free" ? "Host a room with your current free benefits." : "Your current membership includes these hosting benefits. No additional Lynk subscription is needed.",
    benefits: [
      lynkDurationLabel(entitlements.sessionMinutes),
      ...(typeof seatCap === "number" ? [lynkPeopleLabel(seatCap)] : []),
      entitlements.monthlyHostSessions === null ? "No monthly hosting limit" : `${entitlements.monthlyHostSessions} hosting sessions per month`,
    ],
  };
}
