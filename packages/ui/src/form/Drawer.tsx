import type { ReactNode } from "react";
import { Modal, View, Pressable } from "react-native";
import { X } from "lucide-react-native";
import { Text } from "react-native";
import { Sheet } from "@nyc-tron/ui/components/overlays/Sheet";

import { drawerPresentation } from "../overlay-model";

export interface DrawerProps {
  open: boolean;
  onClose: () => void;
  title?: string;
  children: ReactNode;
  footer?: ReactNode;
  side?: "right" | "left" | "bottom";
  size?: number;
  hideClose?: boolean;
}

/**
 * Native drawer. Mirror of `Drawer.web.tsx`.
 *
 * A bottom drawer with a title is NYC-Tron UI's Sheet: a SwiftUI sheet on
 * iOS, a Material 3 bottom sheet on Android, with the OS owning the scrim,
 * drag and focus. Tron's Sheet always shows its title and a close button, so
 * `hideClose` does not apply there, and the footer is laid out under the
 * content inside the sheet's scrolling body rather than pinned.
 *
 * A side drawer, or one without a title, has no Tron counterpart and keeps
 * the RN Modal panel below.
 */
export function Drawer({ open, onClose, title, children, footer, side = "right", hideClose }: DrawerProps) {
  if (drawerPresentation(side, title) === "tron-sheet" && title) {
    return (
      <Sheet
        open={open}
        onOpenChange={(next) => {
          if (!next) onClose();
        }}
        title={title}
        closeLabel="Close"
        colorScheme="dark"
      >
        {children}
        {footer ? (
          <View className="flex-row items-center justify-end gap-3 border-t border-border pt-4">
            {footer}
          </View>
        ) : null}
      </Sheet>
    );
  }

  const isBottom = side === "bottom";
  return (
    <Modal visible={open} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable
        onPress={onClose}
        style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.7)", justifyContent: isBottom ? "flex-end" : "center", alignItems: isBottom ? "stretch" : side === "left" ? "flex-start" : "flex-end" }}
      >
        <Pressable
          onPress={(e) => e.stopPropagation()}
          style={{
            backgroundColor: "#101321",
            borderColor: "rgba(255,255,255,0.1)",
            borderWidth: 1,
            ...(isBottom
              ? { borderTopLeftRadius: 24, borderTopRightRadius: 24, maxHeight: "85%" }
              : { width: 420, maxWidth: "92%", height: "100%", borderTopLeftRadius: 24, borderBottomLeftRadius: 24 }),
          }}
        >
          {title || !hideClose ? (
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 20, paddingVertical: 16, borderBottomWidth: 1, borderBottomColor: "rgba(255,255,255,0.08)" }}>
              <Text style={{ fontSize: 16, fontWeight: "700", color: "#fff" }}>{title}</Text>
              {!hideClose ? (
                <Pressable onPress={onClose} style={{ width: 36, height: 36, borderRadius: 12, backgroundColor: "rgba(255,255,255,0.08)", alignItems: "center", justifyContent: "center" }}>
                  <X size={18} color="#fff" />
                </Pressable>
              ) : null}
            </View>
          ) : null}
          <View style={{ paddingHorizontal: 20, paddingVertical: 16 }}>{children}</View>
          {footer ? (
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "flex-end", gap: 12, paddingHorizontal: 20, paddingVertical: 16, borderTopWidth: 1, borderTopColor: "rgba(255,255,255,0.08)" }}>
              {footer}
            </View>
          ) : null}
        </Pressable>
      </Pressable>
    </Modal>
  );
}
