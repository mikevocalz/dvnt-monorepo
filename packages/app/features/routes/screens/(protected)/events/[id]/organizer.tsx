import { Spinner } from "@nyc-tron/ui/components/feedback/Spinner";
import { smallSpinnerSize } from "@dvnt/app/components/spinner-size";
import { SPINNER_AS_INDICATOR } from "@dvnt/app/features/events/ui/spinner-layout";
import { confirm } from "@dvnt/app/lib/confirm";
import { color as palette, semantic } from "@dvnt/app/lib/theme";
import { hasAdmissionPurpose, ticketCategoryLabel } from "@dvnt/app/lib/tickets/ticket-category";
/**
 * Event Organizer Screen
 *
 * Allows event organizers to:
 * - View all tickets for the event
 * - Scan QR codes to check in tickets
 * - See check-in status
 */

import React, { useEffect, useCallback, useRef } from "react";
import { useStore } from "zustand";
import { eventOrganizerStore, type Ticket } from "../../../../stores/event-organizer-store";
import { useFocusEffect } from "expo-router";
import { ErrorBoundary } from "@dvnt/app/components/error-boundary";
import {
  View,
  Text,
  ScrollView,
  Pressable,
  RefreshControl,
  ActivityIndicator,
  Platform,
} from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import {
  QrCode,
  CheckCircle,
  XCircle,
  Clock,
  User,
  Settings,
  WifiOff,
  CloudUpload,
  CopyPlus,
  Tag,
  BarChart3,
  Megaphone,
  Undo2,
  Nfc,
} from "lucide-react-native";
import { organizerRosterMetrics } from "@dvnt/app/lib/tickets/organizer-roster-metrics";
import { organizerApi } from "@dvnt/app/lib/api/organizer";
import { useEventRole } from "@dvnt/app/lib/hooks/use-event-role";
import { canEditEvent, canScanTickets, canManageStaff } from "@dvnt/app/lib/events/event-role";
import { useAuthStore } from "@dvnt/app/lib/stores/auth-store";
import { eventDraftsApi } from "@dvnt/app/lib/api/event-drafts";
import { useColorScheme } from "@dvnt/app/lib/hooks";
import { tickets } from "@dvnt/app/lib/api/tickets";
import { ticketsApi } from "@dvnt/app/lib/api/tickets";
import { useUIStore } from "@dvnt/app/lib/stores/ui-store";
import { useOfflineCheckinStore } from "@dvnt/app/lib/stores/offline-checkin-store";
import { DetailBackButton } from "@dvnt/app/components/layout/detail-header";

function EventOrganizerScreenContent() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { colors } = useColorScheme();
  const showToast = useUIStore((s) => s.showToast);
  const duplicateLock = useRef(false);
  const ui = eventOrganizerStore.useCreate();
  const eventTickets = useStore(ui, (s) => s.eventTickets);
  const isLoading = useStore(ui, (s) => s.isLoading);
  const loadError = useStore(ui, (s) => s.loadError);
  const loadedEventId = useStore(ui, (s) => s.loadedEventId);
  const isRefreshing = useStore(ui, (s) => s.isRefreshing);
  const isDownloading = useStore(ui, (s) => s.isDownloading);
  const isSyncing = useStore(ui, (s) => s.isSyncing);
  const refundingTicketId = useStore(ui, (s) => s.refundingTicketId);
  const {
    setEventTickets,
    setIsLoading,
    setLoadError,
    setLoadedEventId,
    setIsRefreshing,
    setIsDownloading,
    setIsSyncing,
    setRefundingTicketId,
  } = ui.getState();
  const requestSequence = useRef(0);
  // Dashboard now defers to the dedicated full-screen scanner route
  // so we don't ship two different scanner UIs for the same job.

  const eventId = id || "";
  const viewerId = useAuthStore((state) => state.user?.id);
  const authenticated = useAuthStore((state) => state.isAuthenticated);
  const access = useEventRole(eventId);
  const mayManage = authenticated && access.hasResolved && canEditEvent(access.role);
  const mayAdminister = mayManage && canManageStaff(access.role);
  const isOwner = mayManage && access.role === "owner";
  const assertPermission = useCallback(async (ownerOnly = false) => {
    const fresh = await access.refetch();
    const current = useAuthStore.getState();
    if (!current.isAuthenticated || current.user?.id !== viewerId || !fresh.isSuccess || fresh.fetchStatus === "paused" ||
        (ownerOnly ? fresh.data !== "owner" : !canEditEvent(fresh.data ?? null))) {
      throw new Error("Your event access changed. Reopen event management before trying again.");
    }
  }, [access.refetch, viewerId]);

  const countsKnown = !isLoading && !loadError && loadedEventId === `${viewerId}:${eventId}`;

  const handleDuplicateEvent = useCallback(async () => {
    const numericId = Number(eventId);
    if (!Number.isSafeInteger(numericId) || numericId <= 0 || duplicateLock.current) return;
    if (!isOwner) return;
    duplicateLock.current = true;
    try {
      await assertPermission(true);
      await eventDraftsApi.duplicateEvent(numericId);
      showToast(
        "success",
        "Draft created",
        "We copied the event setup. Pick a new date before publishing.",
      );
      router.push("/(protected)/events/create" as any);
    } catch (error) {
      showToast(
        "error",
        "Couldn't duplicate event",
        error instanceof Error ? error.message : "Try again.",
      );
    } finally {
      duplicateLock.current = false;
    }
  }, [eventId, router, showToast, isOwner, assertPermission]);

  // Offline check-in state
  const offlineStore = useOfflineCheckinStore();
  const hasOfflineData = offlineStore.hasOfflineData(eventId);
  const pendingScans = offlineStore.pendingScans.filter(
    (s) => s.eventId === eventId,
  );
  const lastDownloaded = offlineStore.lastDownloaded[eventId];

  const handleDownloadForOffline = useCallback(async () => {
    setIsDownloading(true);
    try {
      // This API checks accepted scanner/staff access and revokes stale offline
      // evidence on authoritative denial. Do not short-circuit that contract
      // with the dashboard's stricter editor-only UI gate.
      const tokens = await ticketsApi.downloadOfflineTokens(eventId);
      if (tokens.length > 0) {
        showToast(
          "success",
          "Downloaded",
          `${tokens.length} tickets ready for offline scanning`,
        );
      } else {
        showToast("info", "No Tickets", "No active tickets to download");
      }
    } catch (err) {
      console.error("[Organizer] Download offline tokens error:", err);
      showToast("error", "Error", "Failed to download tickets for offline use");
    } finally {
      setIsDownloading(false);
    }
  }, [eventId, offlineStore, showToast]);

  const handleSyncPendingScans = useCallback(async () => {
    if (pendingScans.length === 0) return;
    setIsSyncing(true);
    try {
      const result = await ticketsApi.syncOfflineScans(pendingScans);
      if (result.synced.length > 0) {
        offlineStore.removePendingScans(eventId, result.synced);
        showToast(
          "success",
          "Synced",
          `${result.synced.length} offline scan(s) synced`,
        );
        loadTickets(); // refresh ticket list
      }
      if (result.failed.length > 0) {
        showToast(
          "error",
          "Sync Partial",
          `${result.failed.length} scan(s) failed to sync`,
        );
      }
    } catch (err) {
      console.error("[Organizer] Sync error:", err);
      showToast("error", "Error", "Failed to sync offline scans");
    } finally {
      setIsSyncing(false);
    }
  }, [pendingScans, eventId, offlineStore, showToast]);

  const loadTickets = async () => {
    if (!mayManage) return;
    const request = ++requestSequence.current;
    setIsLoading(true);
    setLoadError(false);
    try {
      const result = await tickets.getEventTickets(eventId);
      if (request !== requestSequence.current) return;
      setEventTickets((result as any) || []);
      setLoadedEventId(`${viewerId}:${eventId}`);
    } catch (error: any) {
      if (request !== requestSequence.current) return;
      setLoadError(true);
      console.error("[Organizer] Load tickets error:", error);
      const errorMessage = error?.error || "Failed to load tickets";
      showToast("error", "Error", errorMessage);
    } finally {
      if (request === requestSequence.current) {
        setIsLoading(false);
        setIsRefreshing(false);
      }
    }
  };

  useEffect(() => {
    setEventTickets([]);
    setLoadedEventId("");
    void loadTickets();
    return () => { requestSequence.current++; };
  }, [eventId, viewerId, mayManage]);

  // Refresh tickets every time the dashboard regains focus — covers the
  // "scanner just checked someone in" case now that the scanner is a
  // separate route instead of an inline view.
  useFocusEffect(
    useCallback(() => {
      loadTickets();
    }, [eventId, viewerId, mayManage]),
  );

  const handleRefresh = async () => {
    setIsRefreshing(true);
    await loadTickets();
  };

  // ── Refund a ticket (host-initiated) ──
  const handleRefundTicket = useCallback(
    async (ticketId: string, buyerName: string) => {
      if (!isOwner) return;
      const confirmed = await confirm({
        title: "Refund this ticket?",
        message: `This cancels the ticket for ${buyerName} and refunds the full purchase back to their card. Cannot be undone.`,
        confirmLabel: "Refund",
        destructive: true,
      });
      if (!confirmed) return;
      setRefundingTicketId(ticketId);
      try {
        await assertPermission(true);
        const res = await organizerApi.refundTicket(ticketId);
        if (res.error) {
          showToast("error", "Refund failed", res.error);
          return;
        }
        showToast(
          "success",
          res.free ? "Ticket voided" : "Refund started",
          res.free
            ? "The ticket is marked refunded — no payment to reverse."
            : "Stripe is processing the refund. The ticket status updates shortly.",
        );
        await loadTickets();
      } catch (err: any) {
        showToast(
          "error",
          "Refund failed",
          err?.message || "Try again in a moment.",
        );
      } finally {
        setRefundingTicketId(null);
      }
    },
    [showToast, isOwner, assertPermission],
  );

  const formatDate = (dateString: string) => {
    const date = new Date(dateString);
    return date.toLocaleString("en-US", {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    });
  };

  const { issued: totalCount, checkedIn: checkedInCount, awaitingCheckIn: remainingCount } = organizerRosterMetrics(eventTickets);

  if (!mayManage) return (
    <SafeAreaView style={{ flex: 1, padding: 24, backgroundColor: colors.background }}>
      <DetailBackButton />
      <Text style={{ color: colors.foreground }}>{access.isPending && !access.isPaused && authenticated ? "Checking event access…"
        : access.isError || access.isPaused ? "Could not verify event access. Try again."
        : "You don't have permission to manage this event."}</Text>
      {(access.isError || access.isPaused) && <Pressable onPress={() => void access.refetch()}><Text style={{ color: colors.foreground }}>Retry</Text></Pressable>}
      {authenticated && access.hasResolved && canScanTickets(access.role) && <Pressable onPress={() => router.push(`/(protected)/events/${eventId}/scanner` as any)}><Text style={{ color: colors.foreground }}>Open scanner</Text></Pressable>}
    </SafeAreaView>
  );

  return (
    <SafeAreaView
      edges={["top"]}
      style={{ flex: 1, backgroundColor: colors.background }}
    >
      {/* Header */}
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          paddingHorizontal: 16,
          paddingVertical: 12,
          borderBottomWidth: 1,
          borderBottomColor: colors.border,
        }}
      >
        <DetailBackButton />
        <Text
          style={{
            flex: 1,
            marginLeft: 16,
            fontSize: 18,
            fontWeight: "600",
            color: colors.foreground,
          }}
        >
          Event Tickets
        </Text>
        <Pressable accessibilityRole="button" accessibilityLabel="Edit event"
          onPress={() =>
            router.push(`/(protected)/events/${eventId}/edit` as any)
          }
          hitSlop={12}
        >
          <Settings size={22} color={colors.mutedForeground} />
        </Pressable>
      </View>

      {/* Stats Bar */}
      <View
        style={{
          flexDirection: "row",
          paddingHorizontal: 16,
          paddingVertical: 16,
          gap: 12,
          borderBottomWidth: 1,
          borderBottomColor: colors.border,
        }}
      >
        <View style={{ flex: 1, alignItems: "center" }}>
          <Text
            style={{
              fontSize: 24,
              fontWeight: "bold",
              color: colors.foreground,
            }}
          >
            {countsKnown ? totalCount : "—"}
          </Text>
          <Text
            style={{
              fontSize: 12,
              color: colors.mutedForeground,
              marginTop: 4,
            }}
          >
            Issued tickets
          </Text>
        </View>
        <View style={{ width: 1, backgroundColor: colors.border }} />
        <View style={{ flex: 1, alignItems: "center" }}>
          <Text style={{ fontSize: 24, fontWeight: "bold", color: semantic.success }}>
            {countsKnown ? checkedInCount : "—"}
          </Text>
          <Text
            style={{
              fontSize: 12,
              color: colors.mutedForeground,
              marginTop: 4,
            }}
          >
            Checked In
          </Text>
        </View>
        <View style={{ width: 1, backgroundColor: colors.border }} />
        <View style={{ flex: 1, alignItems: "center" }}>
          <Text
            style={{ fontSize: 24, fontWeight: "bold", color: colors.primary }}
          >
            {countsKnown ? remainingCount : "—"}
          </Text>
          <Text
            style={{
              fontSize: 12,
              color: colors.mutedForeground,
              marginTop: 4,
            }}
          >
            Awaiting check-in
          </Text>
        </View>
      </View>

      {/* Action Buttons */}
      <View style={{ padding: 16, gap: 10 }}>
        {/* Scan Button — opens the same full-screen scanner the
            "Ticket Scanner" option opens, so there's a single scanner UI. */}
        <Pressable
          onPress={() =>
            router.push(`/(protected)/events/${eventId}/scanner` as any)
          }
          style={{
            backgroundColor: colors.primary,
            paddingVertical: 16,
            borderRadius: 12,
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "center",
            gap: 8,
          }}
        >
          <QrCode size={20} color={semantic.text} />
          <Text style={{ color: semantic.text, fontSize: 16, fontWeight: "600" }}>
            Scan QR Code
          </Text>
        </Pressable>

        {/* Native card-present checkout — phone becomes the contactless reader. */}
        <Pressable
          onPress={() =>
            router.push(`/(protected)/events/${eventId}/sell` as any)
          }
          style={{
            backgroundColor: "rgba(55,158,216,0.14)",
            borderWidth: 1,
            borderColor: "rgba(55,158,216,0.45)",
            paddingVertical: 16,
            borderRadius: 12,
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "center",
            gap: 8,
          }}
        >
          <Nfc size={21} color="#7fd4ff" />
          <Text style={{ color: "#7fd4ff", fontSize: 16, fontWeight: "700" }}>
            Sell Tickets · Tap to Pay
          </Text>
        </Pressable>

        {/* Download for Offline / Sync Row */}
        <View style={{ flexDirection: "row", gap: 10 }}>
          <Pressable
            onPress={handleDownloadForOffline}
            disabled={isDownloading}
            style={{
              flex: 1,
              backgroundColor: hasOfflineData
                ? "rgba(34,197,94,0.1)"
                : "rgba(255,255,255,0.06)",
              borderWidth: 1,
              borderColor: hasOfflineData
                ? "rgba(34,197,94,0.3)"
                : colors.border,
              paddingVertical: 12,
              borderRadius: 12,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "center",
              gap: 6,
            }}
          >
            {isDownloading ? (
              <Spinner size={smallSpinnerSize(Platform.OS)} color={colors.foreground} label="Downloading offline data" style={SPINNER_AS_INDICATOR} />
            ) : (
              <WifiOff
                size={16}
                color={hasOfflineData ? semantic.success : colors.mutedForeground}
              />
            )}
            <Text
              style={{
                color: hasOfflineData ? semantic.success : colors.foreground,
                fontSize: 13,
                fontWeight: "600",
              }}
            >
              {hasOfflineData ? "Offline Ready" : "Download Offline"}
            </Text>
          </Pressable>

          {pendingScans.length > 0 && (
            <Pressable
              onPress={handleSyncPendingScans}
              disabled={isSyncing}
              style={{
                flex: 1,
                backgroundColor: "rgba(249,115,22,0.1)",
                borderWidth: 1,
                borderColor: "rgba(249,115,22,0.3)",
                paddingVertical: 12,
                borderRadius: 12,
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "center",
                gap: 6,
              }}
            >
              {isSyncing ? (
                <Spinner size={smallSpinnerSize(Platform.OS)} color="#f97316" label="Syncing scans" style={SPINNER_AS_INDICATOR} />
              ) : (
                <CloudUpload size={16} color="#f97316" />
              )}
              <Text
                style={{ color: "#f97316", fontSize: 13, fontWeight: "600" }}
              >
                Sync {pendingScans.length} Scan
                {pendingScans.length !== 1 ? "s" : ""}
              </Text>
            </Pressable>
          )}
        </View>

        {/* Offline status info */}
        {hasOfflineData && lastDownloaded && (
          <Text
            style={{
              fontSize: 11,
              color: colors.mutedForeground,
              textAlign: "center",
            }}
          >
            Last downloaded:{" "}
            {new Date(lastDownloaded).toLocaleString("en-US", {
              month: "short",
              day: "numeric",
              hour: "numeric",
              minute: "2-digit",
            })}
          </Text>
        )}

        {/* Analytics + Promo Codes — two-column row */}
        <View style={{ flexDirection: "row", gap: 8 }}>
          {mayAdminister && <Pressable
            onPress={() =>
              router.push(`/(protected)/events/${eventId}/analytics` as any)
            }
            style={{
              flex: 1,
              backgroundColor: "rgba(255,255,255,0.06)",
              borderWidth: 1,
              borderColor: colors.border,
              paddingVertical: 12,
              borderRadius: 12,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "center",
              gap: 6,
            }}
          >
            <BarChart3 size={16} color={semantic.success} />
            <Text
              style={{
                color: colors.foreground,
                fontSize: 13,
                fontWeight: "600",
              }}
            >
              Analytics
            </Text>
          </Pressable>}
          <Pressable
            onPress={() =>
              router.push(`/(protected)/events/${eventId}/promo-codes` as any)
            }
            style={{
              flex: 1,
              backgroundColor: "rgba(255,255,255,0.06)",
              borderWidth: 1,
              borderColor: colors.border,
              paddingVertical: 12,
              borderRadius: 12,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "center",
              gap: 6,
            }}
          >
            <Tag size={16} color={palette.violet} />
            <Text
              style={{
                color: colors.foreground,
                fontSize: 13,
                fontWeight: "600",
              }}
            >
              Promo Codes
            </Text>
          </Pressable>
        </View>

        {/* Promoters + intentional duplicate-to-draft */}
        <View style={{ flexDirection: "row", gap: 8 }}>
          {mayAdminister && <Pressable
            onPress={() =>
              router.push(`/(protected)/events/${eventId}/promoters` as any)
            }
            style={{
              flex: 1,
              backgroundColor: "rgba(255,255,255,0.06)",
              borderWidth: 1,
              borderColor: colors.border,
              paddingVertical: 12,
              borderRadius: 12,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "center",
              gap: 6,
            }}
          >
            <Megaphone size={16} color={semantic.accent} />
            <Text style={{ color: colors.foreground, fontSize: 13, fontWeight: "600" }}>
              Promoters
            </Text>
          </Pressable>}
          {isOwner && <Pressable
            onPress={() => void handleDuplicateEvent()}
            style={{
              flex: 1,
              backgroundColor: "rgba(255,255,255,0.06)",
              borderWidth: 1,
              borderColor: colors.border,
              paddingVertical: 12,
              borderRadius: 12,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "center",
              gap: 6,
            }}
          >
            <CopyPlus size={16} color={semantic.info} />
            <Text style={{ color: colors.foreground, fontSize: 13, fontWeight: "600" }}>
              Duplicate Event
            </Text>
          </Pressable>}
        </View>
      </View>

      {/* Tickets List */}
      {loadError ? (
        <View accessibilityRole="alert" style={{ padding: 24, alignItems: "center", gap: 12 }}>
          <Text style={{ color: colors.foreground, fontWeight: "600" }}>Ticket counts unavailable</Text>
          <Text style={{ color: colors.mutedForeground }}>We couldn't load the complete roster. Please try again.</Text>
          <Pressable accessibilityRole="button" onPress={handleRefresh} style={{ padding: 12 }}>
            <Text style={{ color: colors.primary, fontWeight: "600" }}>Retry</Text>
          </Pressable>
        </View>
      ) : !countsKnown ? (
        <View
          style={{ flex: 1, justifyContent: "center", alignItems: "center" }}
        >
          <ActivityIndicator size="large" color={colors.primary} />
        </View>
      ) : (
        <ScrollView
          style={{ flex: 1 }}
          refreshControl={
            <RefreshControl
              refreshing={isRefreshing}
              onRefresh={handleRefresh}
            />
          }
        >
          {eventTickets.length === 0 ? (
            <View
              style={{
                flex: 1,
                justifyContent: "center",
                alignItems: "center",
                paddingTop: 60,
              }}
            >
              <Text style={{ fontSize: 16, color: colors.mutedForeground }}>
                No tickets yet
              </Text>
            </View>
          ) : (
            <View style={{ padding: 16, gap: 12 }}>
              {eventTickets.map((ticket) => (
                <View
                  key={ticket.id}
                  style={{
                    backgroundColor: colors.card,
                    borderRadius: 12,
                    padding: 16,
                    borderWidth: 1,
                    borderColor: colors.border,
                  }}
                >
                  <View
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      justifyContent: "space-between",
                      marginBottom: 12,
                    }}
                  >
                    <View
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 8,
                      }}
                    >
                      <View
                        style={{
                          width: 40,
                          height: 40,
                          borderRadius: 20,
                          backgroundColor: colors.muted,
                          alignItems: "center",
                          justifyContent: "center",
                        }}
                      >
                        <User size={20} color={colors.foreground} />
                      </View>
                      <View>
                        <Text
                          style={{
                            fontSize: 16,
                            fontWeight: "600",
                            color: colors.foreground,
                          }}
                        >
                          {ticket.user?.name ||
                            ticket.user?.username ||
                            "Guest"}
                        </Text>
                        <Text
                          style={{
                            fontSize: 12,
                            color: colors.mutedForeground,
                          }}
                        >
                          {ticket.id}
                        </Text>
                      </View>
                    </View>

                    {ticket.status === "checked_in" || ticket.status === "scanned" || ticket.checked_in_at ? (
                      <View
                        style={{
                          flexDirection: "row",
                          alignItems: "center",
                          gap: 6,
                          backgroundColor: "#22c55e20",
                          paddingHorizontal: 12,
                          paddingVertical: 6,
                          borderRadius: 20,
                        }}
                      >
                        <CheckCircle size={16} color={semantic.success} />
                        <Text
                          style={{
                            fontSize: 12,
                            fontWeight: "600",
                            color: semantic.success,
                          }}
                        >
                          {hasAdmissionPurpose(ticket.category) ? "Checked In" : "Redeemed"}
                        </Text>
                      </View>
                    ) : ticket.status === "revoked" ? (
                      <View
                        style={{
                          flexDirection: "row",
                          alignItems: "center",
                          gap: 6,
                          backgroundColor: "#ef444420",
                          paddingHorizontal: 12,
                          paddingVertical: 6,
                          borderRadius: 20,
                        }}
                      >
                        <XCircle size={16} color={semantic.danger} />
                        <Text
                          style={{
                            fontSize: 12,
                            fontWeight: "600",
                            color: semantic.danger,
                          }}
                        >
                          Revoked
                        </Text>
                      </View>
                    ) : (
                      <View
                        style={{
                          flexDirection: "row",
                          alignItems: "center",
                          gap: 6,
                          backgroundColor: colors.muted,
                          paddingHorizontal: 12,
                          paddingVertical: 6,
                          borderRadius: 20,
                        }}
                      >
                        <Clock size={16} color={colors.mutedForeground} />
                        <Text
                          style={{
                            fontSize: 12,
                            fontWeight: "600",
                            color: colors.mutedForeground,
                          }}
                        >
                          {hasAdmissionPurpose(ticket.category) ? "Valid" : `${ticketCategoryLabel(ticket.category)} · No admission`}
                        </Text>
                      </View>
                    )}
                  </View>

                  {(ticket.checkedInAt || ticket.checked_in_at) && (
                    <Text
                      style={{ fontSize: 12, color: colors.mutedForeground }}
                    >
                      {hasAdmissionPurpose(ticket.category) ? "Checked in" : "Redeemed"}: {formatDate((ticket.checkedInAt || ticket.checked_in_at)!)}
                    </Text>
                  )}

                  {/* Refund button — only on tickets that CAN be refunded */}
                  {isOwner && ticket.status !== "revoked" &&
                  ticket.status !== "checked_in" && ticket.status !== "scanned" && !ticket.checked_in_at ? (
                    <Pressable
                      onPress={() =>
                        handleRefundTicket(
                          ticket.id,
                          ticket.user?.name ||
                            ticket.user?.username ||
                            "Guest",
                        )
                      }
                      disabled={refundingTicketId === ticket.id}
                      style={{
                        marginTop: 10,
                        flexDirection: "row",
                        alignItems: "center",
                        justifyContent: "center",
                        gap: 6,
                        paddingVertical: 8,
                        borderRadius: 10,
                        backgroundColor: "rgba(239,68,68,0.10)",
                        borderWidth: 1,
                        borderColor: "rgba(239,68,68,0.25)",
                        opacity: refundingTicketId === ticket.id ? 0.5 : 1,
                      }}
                    >
                      {refundingTicketId === ticket.id ? (
                        <Spinner size={smallSpinnerSize(Platform.OS)} color={semantic.danger} label="Refunding ticket" style={SPINNER_AS_INDICATOR} />
                      ) : (
                        <>
                          <Undo2 size={13} color={semantic.danger} />
                          <Text
                            style={{
                              color: semantic.danger,
                              fontSize: 12,
                              fontWeight: "700",
                            }}
                          >
                            Refund ticket
                          </Text>
                        </>
                      )}
                    </Pressable>
                  ) : null}
                </View>
              ))}
            </View>
          )}
        </ScrollView>
      )}
    </SafeAreaView>
  );
}

export default function EventOrganizerScreen() {
  const router = useRouter();
  return (
    <ErrorBoundary screenName="EventOrganizer" onGoBack={() => router.back()}>
      <EventOrganizerScreenContent />
    </ErrorBoundary>
  );
}
