/**
 * Event Staff Management Screen
 *
 * Host (or admin co-organizer) view. Lists owner + every row in
 * event_co_organizers. Lets the caller invite by @username + role,
 * accept-pending indicator, revoke. Uses the four privileged wrappers
 * in lib/api/privileged/index.ts (inviteCoOrganizer / acceptCoOrganizerInvite
 * / declineCoOrganizerInvite / revokeCoOrganizer) which call the
 * invite-co-organizer edge function deployed earlier this session.
 */

import React, { useCallback, useEffect, useMemo } from "react";
import { useStore } from "zustand";
import { Spinner } from "@nyc-tron/ui/components/feedback/Spinner";
import { smallSpinnerSize } from "@dvnt/app/components/spinner-size";
import { SPINNER_AS_INDICATOR } from "@dvnt/app/features/events/ui/spinner-layout";
import { color as palette, semantic } from "@dvnt/app/lib/theme";
import {
  View,
  Text,
  Pressable,
  TextInput,
  ScrollView,
  StyleSheet,
  Platform,
} from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { UserPlus, Shield, ShieldCheck, ScanLine, X } from "lucide-react-native";
import {
  getEventStaff,
  inviteCoOrganizer,
  revokeCoOrganizer,
  type StaffEntry,
  type CoOrgRole,
} from "@dvnt/app/lib/api/privileged";
import { useUIStore } from "@dvnt/app/lib/stores/ui-store";
import { useAuthStore } from "@dvnt/app/lib/stores/auth-store";
import { tierAccent } from "@dvnt/app/lib/theme/tier-colors";
import { DetailBackButton } from "@dvnt/app/components/layout/detail-header";
import { eventStaffStore } from "../../../../stores/event-staff-store";

const ROLE_OPTIONS: { value: CoOrgRole; label: string; description: string }[] = [
  {
    value: "scanner",
    label: "Scanner",
    description: "Check tickets in at the door. PII-redacted roster.",
  },
  {
    value: "editor",
    label: "Manager",
    description: "Scanner + full roster + event and ticket editing.",
  },
  {
    value: "admin",
    label: "Co-host",
    description: "Manager + invite other staff. Owner-only to grant.",
  },
];

function roleColor(role: StaffEntry["role"]): string {
  switch (role) {
    case "owner":
      return tierAccent("table"); // magenta
    case "admin":
      return tierAccent("vip"); // purple
    case "editor":
      return tierAccent("ga"); // primary cyan
    case "scanner":
      return tierAccent("free"); // bright cyan
  }
}

function roleLabel(role: StaffEntry["role"]): string {
  switch (role) {
    case "owner":
      return "Owner";
    case "admin":
      return "Co-host";
    case "editor":
      return "Manager";
    case "scanner":
      return "Scanner";
  }
}

function RoleIcon({ role, size = 16 }: { role: StaffEntry["role"]; size?: number }) {
  const color = roleColor(role);
  if (role === "owner" || role === "admin") return <ShieldCheck size={size} color={color} />;
  if (role === "editor") return <Shield size={size} color={color} />;
  return <ScanLine size={size} color={color} />;
}

export default function EventStaffScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const eventId = parseInt(id || "0", 10);
  const router = useRouter();
  const queryClient = useQueryClient();
  const showToast = useUIStore((s) => s.showToast);
  const viewerId = useAuthStore((state) => state.user?.id);
  const authenticated = useAuthStore((state) => state.isAuthenticated);

  const staffUI = eventStaffStore.useCreate();
  const inviteOpen = useStore(staffUI, (s) => s.inviteOpen);
  const usernameInput = useStore(staffUI, (s) => s.usernameInput);
  const roleInput = useStore(staffUI, (s) => s.roleInput);
  const { setInviteOpen, setUsernameInput, setRoleInput } = staffUI.getState();

  const staffQuery = useQuery({
    queryKey: ["event-staff", eventId, viewerId],
    queryFn: () => getEventStaff(eventId),
    enabled: authenticated && Number.isSafeInteger(eventId) && eventId > 0,
    staleTime: 5_000,
  });

  useEffect(() => {
    setInviteOpen(false);
    setUsernameInput("");
    setRoleInput("scanner");
  }, [viewerId, eventId, authenticated]);

  const assertPermission = async (grantRole?: CoOrgRole, inviteId?: string) => {
    const fresh = await staffQuery.refetch();
    const current = useAuthStore.getState();
    const role = fresh.data?.callerRole;
    if (!current.isAuthenticated || current.user?.id !== viewerId || !fresh.isSuccess || fresh.fetchStatus === "paused" ||
        (role !== "owner" && role !== "admin")) throw new Error("Not authorized to manage event staff");
    const target = inviteId ? fresh.data?.staff.find((entry) => entry.inviteId === inviteId) : undefined;
    if ((grantRole === "admin" && role !== "owner") ||
        (inviteId && (!target || target.role === "owner" || (target.role === "admin" && role !== "owner")))) {
      throw new Error("Only the event owner can manage co-host access");
    }
  };

  const inviteMutation = useMutation({
    mutationFn: async ({ username, role }: { username: string; role: CoOrgRole }) => {
      await assertPermission(role);
      return inviteCoOrganizer(eventId, username, role);
    },
    onSuccess: (res) => {
      if ((res as any)?.error) {
        showToast("error", "Invite failed", String((res as any).error));
        return;
      }
      showToast(
        "success",
        (res as any).reinvited ? "Re-invited" : "Invite sent",
        `Pushed @${usernameInput}.`,
      );
      setUsernameInput("");
      setInviteOpen(false);
      queryClient.invalidateQueries({ queryKey: ["event-staff", eventId, viewerId] });
      queryClient.invalidateQueries({ queryKey: ["event-role"] });
    },
    onError: (err: any) => {
      showToast(
        "error",
        "Invite failed",
        err?.message || "Try a different username.",
      );
    },
  });

  const revokeMutation = useMutation({
    mutationFn: async (inviteId: string) => {
      await assertPermission(undefined, inviteId);
      return revokeCoOrganizer(inviteId);
    },
    onSuccess: () => {
      showToast("success", "Staff removed", "");
      queryClient.invalidateQueries({ queryKey: ["event-staff", eventId, viewerId] });
      queryClient.invalidateQueries({ queryKey: ["event-role"] });
    },
    onError: (err: any) => {
      showToast(
        "error",
        "Couldn't remove",
        err?.message || "Try again.",
      );
    },
  });

  const staff = authenticated && staffQuery.isSuccess && staffQuery.fetchStatus !== "paused" ? staffQuery.data?.staff || [] : [];
  const callerRole = authenticated && staffQuery.isSuccess && staffQuery.fetchStatus !== "paused" ? staffQuery.data?.callerRole || null : null;
  const canManage = callerRole === "owner" || callerRole === "admin";

  const grouped = useMemo(() => {
    const accepted = staff.filter((s) => s.accepted);
    const pending = staff.filter((s) => !s.accepted);
    return { accepted, pending };
  }, [staff]);

  const onInviteSubmit = useCallback(() => {
    const u = usernameInput.trim().replace(/^@/, "");
    if (!u) {
      showToast("error", "Username required", "");
      return;
    }
    inviteMutation.mutate({ username: u, role: roleInput });
  }, [usernameInput, roleInput, inviteMutation, showToast]);

  return (
    <SafeAreaView style={styles.container} edges={["top"]}>
      <View style={styles.header}>
        <DetailBackButton />
        <Text style={styles.headerTitle}>Staff</Text>
        {canManage ? (
          <Pressable accessibilityRole="button" accessibilityLabel="Invite staff"
            onPress={() => setInviteOpen((v) => !v)}
            hitSlop={12}
            style={styles.headerAction}
          >
            <UserPlus size={20} color={semantic.text} />
          </Pressable>
        ) : (
          <View style={styles.headerAction} />
        )}
      </View>

      {inviteOpen && canManage && (
        <View style={styles.inviteCard}>
          <View style={styles.inviteRow}>
            <Text style={styles.inviteAt}>@</Text>
            <TextInput
              value={usernameInput}
              onChangeText={setUsernameInput}
              placeholder="username"
              placeholderTextColor="rgba(255,255,255,0.35)"
              autoCapitalize="none"
              autoCorrect={false}
              style={styles.inviteInput}
            />
          </View>

          <View style={styles.roleGrid}>
            {ROLE_OPTIONS.map((opt) => {
              const selected = roleInput === opt.value;
              const disabled =
                opt.value === "admin" && callerRole !== "owner";
              return (
                <Pressable
                  key={opt.value}
                  onPress={() => !disabled && setRoleInput(opt.value)}
                  disabled={disabled}
                  style={[
                    styles.roleOption,
                    selected && {
                      borderColor: roleColor(opt.value),
                      backgroundColor: `${roleColor(opt.value)}22`,
                    },
                    disabled && styles.roleDisabled,
                  ]}
                >
                  <Text
                    style={[
                      styles.roleLabel,
                      selected && { color: roleColor(opt.value) },
                    ]}
                  >
                    {opt.label}
                  </Text>
                  <Text style={styles.roleDesc}>{opt.description}</Text>
                  {disabled && (
                    <Text style={styles.roleDisabledNote}>
                      Owner only
                    </Text>
                  )}
                </Pressable>
              );
            })}
          </View>

          <Pressable
            onPress={onInviteSubmit}
            disabled={inviteMutation.isPending}
            style={[
              styles.sendBtn,
              inviteMutation.isPending && { opacity: 0.6 },
            ]}
          >
            {inviteMutation.isPending ? (
              <Spinner size={smallSpinnerSize(Platform.OS)} color="#000" label="Sending invite" style={SPINNER_AS_INDICATOR} />
            ) : (
              <Text style={styles.sendBtnText}>Send invite</Text>
            )}
          </Pressable>
        </View>
      )}

      {!authenticated ? <Text style={styles.dim}>Sign in to manage event staff.</Text> : (staffQuery.isLoading || staffQuery.isPending) && staffQuery.fetchStatus !== "paused" ? (
        <View style={styles.loadingWrap}>
          <Spinner size={smallSpinnerSize(Platform.OS)} color={palette.textFaint} label="Loading staff" style={SPINNER_AS_INDICATOR} />
        </View>
      ) : staffQuery.isError || staffQuery.fetchStatus === "paused" ? (
        <View style={styles.loadingWrap}>
          <Text style={styles.dim}>Couldn't verify staff access.</Text>
          <Pressable onPress={() => void staffQuery.refetch()}><Text style={styles.dim}>Retry</Text></Pressable>
        </View>
      ) : (
        <ScrollView contentContainerStyle={{ paddingBottom: 48 }}>
          {grouped.pending.length > 0 && (
            <>
              <Text style={styles.sectionLabel}>PENDING INVITES</Text>
              {grouped.pending.map((s) => (
                <StaffRow
                  key={s.inviteId ?? s.authId}
                  staff={s}
                  canManage={canManage && s.role !== "owner" && (callerRole === "owner" || s.role !== "admin")}
                  onRevoke={() =>
                    s.inviteId && revokeMutation.mutate(s.inviteId)
                  }
                  pending
                />
              ))}
            </>
          )}

          <Text style={styles.sectionLabel}>STAFF</Text>
          {grouped.accepted.map((s) => (
            <StaffRow
              key={s.inviteId ?? s.authId}
              staff={s}
              canManage={
                canManage &&
                s.role !== "owner" &&
                (callerRole === "owner" || s.role !== "admin")
              }
              onRevoke={() =>
                s.inviteId && revokeMutation.mutate(s.inviteId)
              }
            />
          ))}
        </ScrollView>
      )}
    </SafeAreaView>
  );
}

function StaffRow({
  staff,
  canManage,
  onRevoke,
  pending = false,
}: {
  staff: StaffEntry;
  canManage: boolean;
  onRevoke: () => void;
  pending?: boolean;
}) {
  const handle = staff.username
    ? `@${staff.username}`
    : staff.authId.slice(0, 8);
  const name = staff.displayName || handle;
  const accent = roleColor(staff.role);

  return (
    <View style={styles.row}>
      <View
        style={[
          styles.avatar,
          { backgroundColor: staff.avatarUrl ? "transparent" : "#222" },
        ]}
      >
        {/* No avatar fetch on this screen for perf — just initial */}
        <Text style={styles.avatarText}>
          {name.slice(0, 1).toUpperCase()}
        </Text>
      </View>
      <View style={styles.rowBody}>
        <Text style={styles.rowName} numberOfLines={1}>
          {name}
        </Text>
        <Text style={styles.rowHandle} numberOfLines={1}>
          {handle}
        </Text>
      </View>
      <View style={styles.rowMeta}>
        <View style={[styles.roleBadge, { borderColor: accent }]}>
          <RoleIcon role={staff.role} size={11} />
          <Text style={[styles.roleBadgeText, { color: accent }]}>
            {roleLabel(staff.role)}
          </Text>
        </View>
        {pending && (
          <Text style={styles.pendingText}>Awaiting accept</Text>
        )}
      </View>
      {canManage ? (
        <Pressable
          accessibilityLabel={`Remove ${name}`}
          onPress={onRevoke}
          hitSlop={12}
          style={styles.removeBtn}
        >
          <X size={16} color="rgba(255,255,255,0.5)" />
        </Pressable>
      ) : (
        <View style={styles.removeBtn} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#000",
  },
  header: {
    // Full-bleed: this style carries the border and background, so a maxWidth
    // here stops the BAR short of the screen edge, not just its contents. These
    // screens do not cap their body either, so the bar matches what is below it.
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 16,
    paddingVertical: 12,
    gap: 12,
  },
  headerTitle: {
    flex: 1,
    color: semantic.text,
    fontSize: 17,
    fontWeight: "600",
    letterSpacing: -0.2,
  },
  headerAction: {
    width: 28,
    height: 28,
    alignItems: "center",
    justifyContent: "center",
  },
  inviteCard: {
    marginHorizontal: 16,
    marginBottom: 16,
    padding: 16,
    borderRadius: 16,
    backgroundColor: palette.surface,
    borderWidth: 1,
    borderColor: palette.surface2,
    gap: 16,
  },
  inviteRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    backgroundColor: "rgba(255,255,255,0.06)",
    borderRadius: 12,
  },
  inviteAt: {
    color: "rgba(255,255,255,0.5)",
    fontSize: 17,
    fontWeight: "600",
  },
  inviteInput: {
    flex: 1,
    color: semantic.text,
    fontSize: 17,
  },
  roleGrid: {
    gap: 8,
  },
  roleOption: {
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: palette.surface2,
    backgroundColor: "rgba(255,255,255,0.02)",
  },
  roleDisabled: {
    opacity: 0.4,
  },
  roleLabel: {
    color: semantic.text,
    fontSize: 15,
    fontWeight: "600",
  },
  roleDesc: {
    color: "rgba(255,255,255,0.5)",
    fontSize: 13,
    marginTop: 4,
  },
  roleDisabledNote: {
    color: "rgba(255,255,255,0.3)",
    fontSize: 11,
    fontWeight: "600",
    textTransform: "uppercase",
    letterSpacing: 0.3,
    marginTop: 6,
  },
  sendBtn: {
    backgroundColor: semantic.text,
    paddingVertical: 14,
    borderRadius: 12,
    alignItems: "center",
  },
  sendBtnText: {
    color: "#000",
    fontSize: 15,
    fontWeight: "600",
  },
  loadingWrap: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  dim: {
    color: palette.textFaint,
    fontSize: 13,
  },
  sectionLabel: {
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 8,
    color: "rgba(255,255,255,0.35)",
    fontSize: 11,
    fontWeight: "600",
    letterSpacing: 0.3,
    textTransform: "uppercase",
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 16,
    paddingVertical: 12,
    gap: 12,
  },
  avatar: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
  },
  avatarText: {
    color: semantic.text,
    fontSize: 17,
    fontWeight: "600",
  },
  rowBody: {
    flex: 1,
    minWidth: 0,
  },
  rowName: {
    color: semantic.text,
    fontSize: 15,
    fontWeight: "600",
  },
  rowHandle: {
    color: "rgba(255,255,255,0.45)",
    fontSize: 13,
    marginTop: 2,
  },
  rowMeta: {
    alignItems: "flex-end",
    gap: 4,
  },
  roleBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    borderWidth: 1,
  },
  roleBadgeText: {
    fontSize: 11,
    fontWeight: "600",
    letterSpacing: 0.3,
    textTransform: "uppercase",
  },
  pendingText: {
    color: palette.textFaint,
    fontSize: 11,
  },
  removeBtn: {
    width: 24,
    height: 24,
    alignItems: "center",
    justifyContent: "center",
  },
});
