"use client";

import { useStore } from "zustand";
import { AlertDialog } from "@nyc-tron/ui/components/overlays/AlertDialog";

import { answerConfirm, confirmStore } from "./confirm-store";

/**
 * Draws the pending `confirm()` question. Mount ONCE in the root layout.
 *
 * PLATFORM BEHAVIOR (NYC-Tron UI's AlertDialog): a SwiftUI alert on iOS, a
 * Material 3 alert dialog on Android, a token-styled modal dialog on web. A
 * destructive question starts keyboard focus on Cancel. Escape and the Android
 * back button answer "no"; a tap outside does not answer at all.
 */
export function ConfirmHost() {
  const current = useStore(confirmStore, (state) => state.current);
  const last = useStore(confirmStore, (state) => state.last);

  // The dialog stays mounted and closes through `open`, so each platform runs
  // its own dismissal; `last` keeps the text in place while it animates out.
  const shown = current ?? last;
  if (shown === null) return null;

  return (
    <AlertDialog
      open={current !== null}
      // Tron reports the answer through onConfirm / onCancel (every allowed
      // dismissal is a cancel) and then asks to close. Closing is the store's
      // job, and by then the next question may already be current.
      onOpenChange={() => {}}
      title={shown.title}
      description={shown.message}
      confirmLabel={shown.confirmLabel}
      cancelLabel={shown.cancelLabel}
      tone={shown.destructive ? "danger" : "default"}
      onConfirm={() => answerConfirm(shown.id, true)}
      onCancel={() => answerConfirm(shown.id, false)}
      colorScheme="dark"
    />
  );
}
