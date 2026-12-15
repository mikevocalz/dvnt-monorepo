import { useEffect } from "react";
import { Alert } from "react-native";
import { useStore } from "zustand";

import { answerConfirm, confirmStore } from "./confirm-store";

/**
 * Presents the pending `confirm()` question with the system alert.
 *
 * The system alert has its own window, so it appears above full-screen modal
 * routes (Settings, the story editor). A dialog hosted in the root layout is
 * attached beneath a presented screen and would not show there, which leaves
 * the question unanswered and every later one queued behind it.
 */
export function ConfirmHost() {
  const current = useStore(confirmStore, (state) => state.current);

  useEffect(() => {
    if (current === null) return;
    const { id } = current;
    Alert.alert(
      current.title,
      current.message,
      [
        { text: current.cancelLabel, style: "cancel", onPress: () => answerConfirm(id, false) },
        {
          text: current.confirmLabel,
          style: current.destructive ? "destructive" : "default",
          onPress: () => answerConfirm(id, true),
        },
      ],
      { cancelable: true, onDismiss: () => answerConfirm(id, false) },
    );
  }, [current]);

  return null;
}
