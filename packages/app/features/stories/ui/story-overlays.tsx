/**
 * Story Overlay Components
 * Custom header, footer, close button, and text overlays
 * for react-native-insta-story integration.
 *
 * All overlays are absolute-positioned, pointer-events aware,
 * NativeWind styled, white-on-dark-media aesthetic.
 */

import {
  View,
  Text,
  TextInput,
  Pressable,
  TouchableOpacity,
  Platform,
  Animated,
} from "react-native";
import { X, Send, Heart, Star } from "lucide-react-native";
import { DVNTLiquidGlass } from "@dvnt/app/components/media/DVNTLiquidGlass";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  KeyboardAvoidingView,
  KeyboardController,
} from "react-native-keyboard-controller";
import { useRouter } from "expo-router";
import { useCallback, useRef } from "react";
import { useStore, type StoreApi } from "zustand";
import * as Haptics from "expo-haptics";
import { useAuthStore } from "@dvnt/app/lib/stores/auth-store";
import { useUIStore } from "@dvnt/app/lib/stores/ui-store";
import { messagesApiClient } from "@dvnt/app/lib/api/messages";
import { usersApi } from "@dvnt/app/lib/api/users";
import { useQueryClient } from "@tanstack/react-query";
import { getOrCreateConversationCached } from "@dvnt/app/lib/hooks/use-conversation-resolution";
import type { StoryItemCustomData } from "./story-adapter";
import {
  createStoryFooterStore,
  type StoryFooterState,
} from "../stores/story-footer-store";
import { isSameUser } from "@dvnt/app/lib/profile/same-user";
import type {
  IUserStoryItem,
  RenderCustomButton,
  RenderCustomText,
} from "react-native-insta-story";
import { color } from "@dvnt/app/lib/theme";

// ── Reaction Tally Display ──────────────────────────────────────────

const REACTION_EMOJIS = ["❤️", "🔥", "😂", "😍", "👏", "😮", "😈"];

function ReactionTally({ counts }: { counts: Record<string, number> }) {
  const scale = useRef(new Animated.Value(0.6)).current;

  // Bounce in on mount
  useRef(
    Animated.spring(scale, {
      toValue: 1,
      speed: 30,
      bounciness: 14,
      useNativeDriver: true,
    }).start(),
  ).current;

  const entries = Object.entries(counts).filter(([, c]) => c > 0);
  if (entries.length === 0) return null;

  return (
    <Animated.View
      style={{
        flexDirection: "row",
        justifyContent: "center",
        gap: 10,
        marginBottom: 8,
        transform: [{ scale }],
      }}
    >
      {entries.map(([emoji, count]) => (
        <View
          key={emoji}
          style={{
            flexDirection: "row",
            alignItems: "center",
            backgroundColor: "rgba(0,0,0,0.5)",
            borderRadius: 20,
            paddingHorizontal: 10,
            paddingVertical: 5,
          }}
        >
          <Text style={{ fontSize: 22 }}>{emoji}</Text>
          {count > 1 && (
            <Text
              style={{
                color: color.text,
                fontSize: 14,
                fontWeight: "700",
                marginLeft: 4,
              }}
            >
              x{count}
            </Text>
          )}
        </View>
      ))}
    </Animated.View>
  );
}

// ── Close Button (renderCloseComponent) ─────────────────────────────

export const StoryCloseButton: RenderCustomButton = ({ onPress }) => {
  return (
    <TouchableOpacity accessibilityRole="button" accessibilityLabel="Close story"
      onPress={onPress}
      hitSlop={{ top: 20, bottom: 20, left: 20, right: 20 }}
      activeOpacity={0.6}
      style={{
        width: 36,
        height: 36,
        alignItems: "center",
        justifyContent: "center",
        borderRadius: 9,
        backgroundColor: "rgba(0,0,0,0.3)",
      }}
    >
      <X size={20} color={color.text} strokeWidth={2.5} />
    </TouchableOpacity>
  );
};

// ── Header Text (renderTextComponent) ───────────────────────────────

export const StoryHeaderText: RenderCustomText = ({ profileName, item }) => {
  const router = useRouter();
  const currentUser = useAuthStore((s) => s.user);
  const customData = (
    item as IUserStoryItem & { customData?: StoryItemCustomData }
  ).customData;

  const handleProfilePress = useCallback(() => {
    if (!customData?.username) return;
    // Prefer the id; the story payload carries it as `appUserId`. Matching on
    // handle alone sent a member who had renamed themselves to
    // `/profile/<their old handle>` — a route for a username that no longer
    // exists — instead of their own profile tab.
    //
    // The username fallback stays ONLY because `appUserId` is resolved lazily
    // here (see below) and this is routing, not authorization: a wrong route is
    // recoverable, and requiring an id would break the self-case whenever it
    // has not resolved yet.
    const isSelf = customData.appUserId
      ? isSameUser(currentUser, { userId: customData.appUserId })
      : customData.username.toLowerCase() ===
        currentUser?.username?.toLowerCase();
    if (isSelf) {
      router.push("/(protected)/(tabs)/profile");
    } else {
      router.push(`/(protected)/profile/${customData.username}` as any);
    }
  }, [customData?.username, customData?.appUserId, currentUser, router]);

  const isCFStory =
    customData?.visibility === "close_friends" || customData?.isCloseFriends;

  return (
    <View className="flex-row items-center ml-2.5">
      <Pressable
        onPress={handleProfilePress}
        className="flex-row items-center"
        hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
      >
        <Text className="text-white text-sm font-bold" numberOfLines={1}>
          {profileName}
        </Text>
        {customData && (
          <Text className="text-white/60 text-xs ml-2">
            {formatTimeAgo(customData.duration)}
          </Text>
        )}
      </Pressable>
      {isCFStory && (
        <View
          className="flex-row items-center ml-2 rounded-full px-2 py-0.5"
          style={{ backgroundColor: "rgba(252, 37, 58, 0.25)" }}
        >
          <Star size={10} color={color.signal} fill={color.signal} />
          <Text
            className="text-xs font-semibold ml-1"
            style={{ color: color.signal }}
          >
            Close Friends
          </Text>
        </View>
      )}
    </View>
  );
};

// ── Swipe Up / Footer (renderSwipeUpComponent) ─────────────────────

export const StoryFooter: RenderCustomButton = ({ onPress, item, ...rest }) => {
  // pause/resume are injected by our patched StoryListItem
  const pause = (rest as any).pause as (() => void) | undefined;
  const resume = (rest as any).resume as (() => void) | undefined;
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const currentUser = useAuthStore((s) => s.user);
  const showToast = useUIStore((s) => s.showToast);
  const footerStoreRef = useRef<StoreApi<StoryFooterState> | null>(null);
  if (footerStoreRef.current === null) {
    footerStoreRef.current = createStoryFooterStore();
  }
  const footerStore = footerStoreRef.current;
  const replyText = useStore(footerStore, (s) => s.replyText);
  const isSending = useStore(footerStore, (s) => s.isSending);
  const isInputFocused = useStore(footerStore, (s) => s.isInputFocused);
  const reactionCounts = useStore(footerStore, (s) => s.reactionCounts);
  const showTally = useStore(footerStore, (s) => s.showTally);
  const {
    setReplyText,
    setIsSending,
    setIsInputFocused,
    setReactionCounts,
    setShowTally,
  } = footerStore.getState();
  const tallyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const customData = (
    item as IUserStoryItem & { customData?: StoryItemCustomData }
  ).customData;

  const isOwnStory =
    customData?.username?.toLowerCase() ===
    currentUser?.username?.toLowerCase();

  const handleReact = useCallback(
    async (emoji: string) => {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);

      // Tally the reaction
      setReactionCounts((prev) => ({
        ...prev,
        [emoji]: (prev[emoji] || 0) + 1,
      }));
      setShowTally(true);

      // Reset fade timer on each new tap
      if (tallyTimerRef.current) clearTimeout(tallyTimerRef.current);
      tallyTimerRef.current = setTimeout(() => {
        setShowTally(false);
        setReactionCounts({});
      }, 2500);

      // Send reaction as DM (Instagram-style)
      if (!customData || isOwnStory) return;
      try {
        let userId = customData.appUserId;
        if (!userId && customData.username) {
          const result = await usersApi.getProfileByUsername(
            customData.username,
          );
          userId = result?.id;
        }
        if (!userId) return;

        // Use cached conversation resolution with the component-scoped query client.
        const conversationId = await getOrCreateConversationCached(
          queryClient,
          userId,
        );
        if (!conversationId) return;

        await messagesApiClient.sendMessage({
          conversationId,
          content: emoji,
          metadata: {
            type: "story_reaction",
            storyId: customData.appStoryId || "",
            storyMediaUrl: item.story_image || "",
            storyUsername: customData.username || "",
            storyAvatar: customData.avatar || "",
            reactionEmoji: emoji,
            storyExpiresAt: new Date(
              Date.now() + 24 * 60 * 60 * 1000,
            ).toISOString(),
          },
        });
        console.log("[StoryOverlay] Reaction sent:", emoji);
      } catch (error: any) {
        console.error(
          "[StoryOverlay] Reaction error:",
          error?.message || error,
        );
      }
    },
    [
      customData,
      isOwnStory,
      item,
      queryClient,
      setReactionCounts,
      setShowTally,
    ],
  );

  const handleSendReply = useCallback(async () => {
    if (!replyText.trim() || isSending || !customData) return;
    if (isOwnStory) {
      showToast("info", "Info", "You can't reply to your own story");
      return;
    }

    setIsSending(true);
    KeyboardController.dismiss();

    try {
      let userId = customData.appUserId;

      if (!userId && customData.username) {
        const result = await usersApi.getProfileByUsername(customData.username);
        userId = result?.id;
      }

      if (!userId) {
        showToast("error", "Error", "Could not find user");
        setIsSending(false);
        return;
      }

      // Use cached conversation resolution with the component-scoped query client.
      const conversationId = await getOrCreateConversationCached(
        queryClient,
        userId,
      );
      if (!conversationId) {
        showToast("error", "Error", "Could not start conversation");
        setIsSending(false);
        return;
      }

      await messagesApiClient.sendMessage({
        conversationId,
        content: replyText.trim(),
        metadata: {
          type: "story_reply",
          storyId: customData.appStoryId || "",
          storyMediaUrl: item.story_image || "",
          storyUsername: customData.username || "",
          storyAvatar: customData.avatar || "",
          storyExpiresAt: new Date(
            Date.now() + 24 * 60 * 60 * 1000,
          ).toISOString(),
        },
      });

      showToast("success", "Sent", "Reply sent to their messages");
      setReplyText("");
    } catch (error: any) {
      showToast("error", "Error", error?.message || "Failed to send reply");
    } finally {
      setIsSending(false);
      setIsInputFocused(false);
      resume?.();
    }
  }, [
    replyText,
    isSending,
    customData,
    isOwnStory,
    showToast,
    resume,
    queryClient,
    setIsSending,
    setReplyText,
    setIsInputFocused,
  ]);

  return (
    <View
      style={{
        position: "absolute",
        bottom: 0,
        left: 0,
        right: 0,
        paddingBottom: insets.bottom + 8,
      }}
      pointerEvents="box-none"
    >
      {/* Tallied reaction display */}
      {showTally && <ReactionTally counts={reactionCounts} />}

      {/* Emoji reaction row */}
      {!isInputFocused && !isOwnStory && (
        <View className="flex-row justify-center gap-4 mb-3 px-4">
          {REACTION_EMOJIS.map((emoji) => (
            <Pressable
              key={emoji}
              onPress={() => handleReact(emoji)}
              className="w-10 h-10 items-center justify-center rounded-full"
              style={{ backgroundColor: "rgba(255,255,255,0.12)" }}
            >
              <Text style={{ fontSize: 20 }}>{emoji}</Text>
            </Pressable>
          ))}
        </View>
      )}

      {/* Reply input — liquid glass pill with send icon */}
      {!isOwnStory && customData && (
        <View
          style={{ paddingHorizontal: 12, paddingTop: 6, zIndex: 9999 }}
          pointerEvents="auto"
        >
          <DVNTLiquidGlass paddingH={6} paddingV={6} radius={28}>
            <TextInput
              style={{
                flex: 1,
                color: color.text,
                fontSize: 15,
                paddingVertical: 6,
                paddingHorizontal: 12,
              }}
              placeholder="Send Message"
              placeholderTextColor="rgba(255,255,255,0.45)"
              value={replyText}
              onChangeText={setReplyText}
              onFocus={() => {
                setIsInputFocused(true);
                pause?.();
              }}
              onBlur={() => {
                setIsInputFocused(false);
                resume?.();
              }}
              returnKeyType="send"
              onSubmitEditing={handleSendReply}
              editable={!isSending}
            />

            {/* Send button — always visible */}
            <Pressable accessibilityRole="button" accessibilityLabel="Send reply"
              onPress={
                replyText.trim().length > 0 ? handleSendReply : undefined
              }
              disabled={isSending}
              hitSlop={{ top: 10, bottom: 10, left: 4, right: 4 }}
              style={{
                width: 36,
                height: 36,
                borderRadius: 18,
                backgroundColor:
                  replyText.trim().length > 0
                    ? color.violet
                    : "rgba(255,255,255,0.15)",
                alignItems: "center",
                justifyContent: "center",
                opacity: isSending ? 0.5 : 1,
              }}
            >
              <Send size={17} color={color.text} strokeWidth={2} />
            </Pressable>
          </DVNTLiquidGlass>
        </View>
      )}
    </View>
  );
};

// ── Helpers ──────────────────────────────────────────────────────────

function formatTimeAgo(durationMs: number): string {
  // This is a placeholder — in the real app, the timestamp comes from the story item header
  // The library passes the item, so we can extract timing from customData
  return "";
}
