import React, { useCallback, useEffect, useMemo, useRef } from "react";
import {
  View,
  Text,
  Pressable,
  StyleSheet,
  useWindowDimensions,
} from "react-native";
import { confirm } from "@dvnt/app/lib/confirm";
import BottomSheet, {
  BottomSheetView,
  BottomSheetBackdrop,
} from "@gorhom/bottom-sheet";
import type { BottomSheetBackdropProps } from "@gorhom/bottom-sheet";
import { Share2, Users, Flag, ShieldBan, X } from "lucide-react-native";
import {
  useDetachedSheetMetrics,
  SHEET_BOTTOM_INSET,
} from "@dvnt/app/lib/ui/sheet-metrics";
import { GlassSheetBackground } from "@dvnt/app/components/sheets/glass-sheet-background";
import { color, semantic } from "@dvnt/app/lib/theme";

interface ProfileActionSheetProps {
  visible: boolean;
  onClose: () => void;
  username: string;
  onShareProfile: () => void;
  onAddCloseFriend: () => void;
  onReport: () => void;
  onBlock: () => void;
}

export function ProfileActionSheet({
  visible,
  onClose,
  username,
  onShareProfile,
  onAddCloseFriend,
  onReport,
  onBlock,
}: ProfileActionSheetProps) {
  const bottomSheetRef = useRef<BottomSheet>(null);
  const { height: windowHeight } = useWindowDimensions();
  const sheet = useDetachedSheetMetrics();
  // Numeric, not "%": detached sizing is driven by the shared 3:4 metrics.
  const snapPoints = useMemo(() => [sheet.height], [sheet.height]);

  useEffect(() => {
    if (visible) {
      bottomSheetRef.current?.expand();
    } else {
      bottomSheetRef.current?.close();
    }
  }, [visible]);

  const handleSheetChange = useCallback(
    (index: number) => {
      if (index === -1) onClose();
    },
    [onClose],
  );

  const renderBackdrop = useCallback(
    (props: BottomSheetBackdropProps) => (
      <BottomSheetBackdrop
        {...props}
        disappearsOnIndex={-1}
        appearsOnIndex={0}
        opacity={0.5}
        pressBehavior="close"
      />
    ),
    [],
  );

  const handleBlock = useCallback(() => {
    void confirm({
      title: "Block User",
      message: `Are you sure you want to block @${username}? They won't be able to see your profile or message you.`,
      confirmLabel: "Block",
      destructive: true,
    }).then((confirmed) => {
      if (!confirmed) return;
      onBlock();
      onClose();
    });
  }, [username, onBlock, onClose]);

  if (!visible) return null;

  return (
    // A non-modal <BottomSheet> hosts itself in an `absoluteFill` View that
    // measures ITSELF, so the height must come from the window, not the parent.
    <View
      pointerEvents="box-none"
      style={[styles.viewport, { height: windowHeight }]}
    >
      <BottomSheet
        ref={bottomSheetRef}
        index={0}
        snapPoints={snapPoints}
        enablePanDownToClose
        enableOverDrag={false}
        onChange={handleSheetChange}
        backdropComponent={renderBackdrop}
        backgroundComponent={GlassSheetBackground}
        handleIndicatorStyle={styles.handleIndicator}
        enableDynamicSizing={false}
        detached
        bottomInset={SHEET_BOTTOM_INSET}
        style={{
          zIndex: 9999,
          elevation: 9999,
          marginHorizontal: sheet.marginHorizontal,
        }}
      >
        <BottomSheetView style={styles.content}>
          {/* Header */}
          <View style={styles.header}>
            <Text style={styles.headerTitle}>@{username}</Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close"
              onPress={() => bottomSheetRef.current?.close()}
              hitSlop={12}
            >
              <X size={20} color="#999" />
            </Pressable>
          </View>

          {/* Actions */}
          <Pressable
            onPress={() => {
              onShareProfile();
              onClose();
            }}
            style={styles.row}
          >
            <Share2 size={22} color={semantic.text} />
            <Text style={styles.rowText}>Share Profile</Text>
          </Pressable>

          <Pressable
            onPress={() => {
              onAddCloseFriend();
              onClose();
            }}
            style={styles.row}
          >
            <Users size={22} color={semantic.success} />
            <Text style={styles.rowText}>Add to Close Friends</Text>
          </Pressable>

          <View style={styles.separator} />

          <Pressable
            onPress={() => {
              onReport();
              onClose();
            }}
            style={styles.row}
          >
            <Flag size={22} color={semantic.danger} />
            <Text style={styles.rowTextDanger}>Report</Text>
          </Pressable>

          <Pressable onPress={handleBlock} style={styles.row}>
            <ShieldBan size={22} color={semantic.danger} />
            <Text style={styles.rowTextDanger}>Block User</Text>
          </Pressable>
        </BottomSheetView>
      </BottomSheet>
    </View>
  );
}

const styles = StyleSheet.create({
  // Bottom-anchored at an explicit viewport height, so the sheet rises from
  // the screen edge whatever the parent's content height is.
  viewport: { position: "absolute", left: 0, right: 0, bottom: 0 },
  sheetBackground: {
    backgroundColor: "#1a1a1a",
  },
  handleIndicator: {
    backgroundColor: "rgba(255,255,255,0.3)",
    width: 40,
  },
  content: {
    paddingBottom: 40,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: "rgba(255,255,255,0.08)",
  },
  headerTitle: {
    fontSize: 18,
    fontWeight: "600",
    color: semantic.text,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 20,
    paddingVertical: 16,
  },
  rowText: {
    fontSize: 16,
    color: semantic.text,
    marginLeft: 16,
  },
  rowTextDanger: {
    fontSize: 16,
    color: semantic.danger,
    marginLeft: 16,
  },
  separator: {
    height: 1,
    backgroundColor: color.surface2,
    marginHorizontal: 20,
    marginVertical: 4,
  },
});
