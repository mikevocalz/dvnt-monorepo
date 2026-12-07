import { useVerifiedAdmission } from "./use-verified-admission";
import { getSessionLifecycle } from "../auth/session-lifecycle";
import { useVerifiedOnlyPromptStore } from "../auth/verified-only-prompt";
import { useAuthStore } from "../stores/auth-store";
import { useUIStore } from "../stores/ui-store";
import { supabase } from "../supabase/client";

export function useSpicyEventAccess() {
  const { data: verdict } = useVerifiedAdmission();
  return async (onAllowed: () => void) => {
    const session = getSessionLifecycle();
    const viewer = useAuthStore.getState().user?.authId;
    const prompt = useVerifiedOnlyPromptStore.getState().show;
    if (!viewer) {
      prompt({ action: "spicy", reason: "unauthenticated" });
      return;
    }
    const isCurrent = () => getSessionLifecycle().epoch === session.epoch &&
      useAuthStore.getState().user?.authId === viewer;
    try {
      const { data, error } = await supabase.rpc("viewer_is_verified_adult");
      if (!isCurrent()) return;
      if (error || !session.ready) throw new Error("Admission unavailable");
      if (data === true) onAllowed();
      else prompt({ action: "spicy", reason: verdict?.state === "blocked" ? verdict.reason : "verification_required" });
    } catch {
      if (isCurrent()) useUIStore.getState().showToast("error", "Couldn’t check Spicy access", "Try again in a moment.");
    }
  };
}
