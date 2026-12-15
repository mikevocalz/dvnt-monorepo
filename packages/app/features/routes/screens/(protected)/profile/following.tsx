import { SafeAreaView } from "@dvnt/app/components/ui/html";
import { View, Text, Pressable, TextInput } from "react-native";
import { LegendList } from "@dvnt/app/components/list";

import { useLocalSearchParams, useRouter } from "expo-router";
import { ErrorBoundary } from "@dvnt/app/components/error-boundary";
import { ArrowLeft, Search, X } from "lucide-react-native";
import { DetailHeader } from "@dvnt/app/components/layout/detail-header";
import { useColorScheme } from "@dvnt/app/lib/hooks";
import { useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import { screenPrefetch } from "@dvnt/app/lib/prefetch";
import { usersApi } from "@dvnt/app/lib/api/users";
import { UserAvatar } from "@dvnt/app/components/ui/avatar";
import { useFollow } from "@dvnt/app/lib/hooks/use-follow";
import { useAuthStore } from "@dvnt/app/lib/stores/auth-store";
import { Motion } from "@legendapp/motion";
import { memo, useCallback, useMemo } from "react";
import { useStore } from "zustand";
import { Skeleton } from "@dvnt/app/components/ui/skeleton";
import { followListStore } from "../../../stores/follow-list-store";
import { resolveFollowControl, type FollowMutationAction } from "@dvnt/app/lib/profile/follow-relationship";
import { color } from "@dvnt/app/lib/theme";

interface FollowingUser {
  id: string;
  authId?: string;
  username: string;
  name?: string;
  avatar?: string;
  isFollowing?: boolean;
  followsYou?: boolean;
  postsCount?: number;
  followersCount?: number;
  followingCount?: number;
}

function seedProfilePreviewCache(
  queryClient: ReturnType<typeof useQueryClient>,
  user: FollowingUser,
) {
  queryClient.setQueryData(
    ["users", "username", user.username],
    (old: any) => ({
      ...(old || {}),
      id: user.id || old?.id,
      authId: user.authId || old?.authId,
      username: user.username,
      name: user.name || old?.name || user.username,
      avatar: user.avatar || old?.avatar || "",
      postsCount:
        typeof user.postsCount === "number" ? user.postsCount : old?.postsCount,
      followersCount:
        typeof user.followersCount === "number"
          ? user.followersCount
          : old?.followersCount,
      followingCount:
        typeof user.followingCount === "number"
          ? user.followingCount
          : old?.followingCount,
      isFollowing:
        typeof user.isFollowing === "boolean"
          ? user.isFollowing
          : old?.isFollowing,
      followsYou:
        typeof user.followsYou === "boolean" ? user.followsYou : old?.followsYou,
    }),
  );
}

function UserListLoadingRows({ rows = 8 }: { rows?: number }) {
  return (
    <View className="px-4 pt-2">
      {Array.from({ length: rows }).map((_, index) => (
        <View
          key={index}
          className="flex-row items-center py-3"
          style={{ gap: 12 }}
        >
          <Skeleton
            style={{ width: 48, height: 48, borderRadius: 14, flexShrink: 0 }}
          />
          <View style={{ flex: 1, gap: 8 }}>
            <Skeleton style={{ width: 130, height: 16, borderRadius: 6 }} />
            <Skeleton style={{ width: 96, height: 12, borderRadius: 6 }} />
          </View>
          <Skeleton style={{ width: 110, height: 36, borderRadius: 8 }} />
        </View>
      ))}
    </View>
  );
}

// Individual following row component
const FollowingRow = memo(function FollowingRow({
  user,
  onPress,
  onFollowPress,
  isFollowPending,
  pendingAction,
  isCurrentUser,
}: {
  user: FollowingUser;
  onPress: () => void;
  onFollowPress: () => void;
  isFollowPending: boolean;
  pendingAction?: FollowMutationAction;
  isCurrentUser: boolean;
}) {
  const followControl = resolveFollowControl({
    viewerFollowsTarget: user.isFollowing,
    targetFollowsViewer: user.followsYou,
    isPending: isFollowPending,
    pendingAction,
  });
  return (
    <Pressable
      onPress={onPress}
      className="flex-row items-center px-4 py-3 active:bg-muted/50"
    >
      {/* Rounded-square avatar */}
      <UserAvatar
        uri={user.avatar}
        username={user.username}
        size="md"
        variant="roundedSquare"
      />
      {/* Two-line text */}
      <View className="flex-1 ml-3">
        <Text className="text-base font-semibold text-foreground">
          {user.username}
        </Text>
        <Text className="text-sm text-muted-foreground" numberOfLines={1}>
          {user.name || user.username}
        </Text>
        {followControl.marker ? (
          <Text className="text-xs text-muted-foreground">{followControl.marker}</Text>
        ) : null}
      </View>
      {/* Follow/Following button */}
      {!isCurrentUser && (
        <Motion.Pressable
          onPress={onFollowPress}
          disabled={isFollowPending}
          hitSlop={12}
        >
          <Motion.View
            whileTap={{ scale: 0.95 }}
            transition={{ type: "spring", damping: 15, stiffness: 400 }}
            style={{
              paddingHorizontal: 20,
              paddingVertical: 8,
              borderRadius: 8,
              backgroundColor: user.isFollowing ? "#262626" : "#3EA4E5",
              borderWidth: user.isFollowing ? 1 : 0,
              borderColor: "#404040",
              opacity: isFollowPending ? 0.5 : 1,
            }}
          >
            <Text
              style={{
                fontSize: 14,
                fontWeight: "600",
                color: color.text,
              }}
            >
              {followControl.buttonLabel}
            </Text>
          </Motion.View>
        </Motion.Pressable>
      )}
    </Pressable>
  );
});

function FollowingScreenContent() {
  const { userId, username } = useLocalSearchParams<{
    userId?: string;
    username?: string;
  }>();
  const router = useRouter();
  const { colors } = useColorScheme();
  const currentUser = useAuthStore((state) => state.user);
  const queryClient = useQueryClient();
  const { mutate: followMutate, isPending: isFollowPending, variables: followVars } = useFollow();

  // Search state
  const ui = followListStore.useCreate();
  const searchQuery = useStore(ui, (s) => s.searchQuery);
  const isRefreshing = useStore(ui, (s) => s.isRefreshing);
  const { setSearchQuery, setIsRefreshing } = ui.getState();

  // Fetch following list with infinite query for pagination
  const {
    data,
    isLoading,
    isError,
    refetch,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
    isFetching,
  } = useInfiniteQuery({
    queryKey: ["users", "following", userId],
    queryFn: async ({ pageParam = 1 }) => {
      if (!userId) return { users: [], nextPage: null };
      const result = await usersApi.getFollowing(userId, pageParam);
      // API now returns isFollowing state for current viewer
      return {
        users: result.docs || [],
        nextPage: result.hasNextPage ? pageParam + 1 : null,
      };
    },
    getNextPageParam: (lastPage) => lastPage.nextPage,
    initialPageParam: 1,
    enabled: !!userId,
  });

  // Flatten pages into single array
  const following = useMemo(() => {
    if (!data?.pages) return [];
    return data.pages.flatMap((page) => page.users);
  }, [data]);

  // Filter by search query
  const filteredFollowing = useMemo(() => {
    if (!searchQuery.trim()) return following;
    const query = searchQuery.toLowerCase();
    return following.filter(
      (user) =>
        user.username.toLowerCase().includes(query) ||
        (user.name && user.name.toLowerCase().includes(query)),
    );
  }, [following, searchQuery]);

  // Pull to refresh
  const handleRefresh = useCallback(async () => {
    setIsRefreshing(true);
    await refetch();
    // CRITICAL: Only invalidate specific profile queries, NOT broad ["users"]
    queryClient.invalidateQueries({ queryKey: ["authUser"] });
    setIsRefreshing(false);
  }, [refetch, queryClient]);

  const handleUserPress = useCallback(
    (user: FollowingUser) => {
      seedProfilePreviewCache(queryClient, user);
      screenPrefetch.profile(queryClient, user.username);
      router.push({
        pathname: "/(protected)/profile/[username]",
        params: {
          username: user.username,
          userId: user.id || "",
          authId: user.authId || "",
          avatar: user.avatar || "",
          name: user.name || "",
          ...(typeof user.isFollowing === "boolean"
            ? { isFollowing: String(user.isFollowing) }
            : {}),
        },
      });
    },
    [router, queryClient],
  );

  const handleFollowPress = useCallback(
    (user: FollowingUser) => {
      if (!user.id) return;
      const action = user.isFollowing ? "unfollow" : "follow";
      followMutate({
        userId: user.id,
        action,
        username: user.username,
      });
    },
    [followMutate],
  );

  const handleLoadMore = useCallback(() => {
    if (hasNextPage && !isFetchingNextPage) {
      fetchNextPage();
    }
  }, [hasNextPage, isFetchingNextPage, fetchNextPage]);

  const renderItem = useCallback(
    ({ item }: { item: FollowingUser }) => (
      <FollowingRow
        user={item}
        onPress={() => handleUserPress(item)}
        onFollowPress={() => handleFollowPress(item)}
        isFollowPending={
          isFollowPending &&
          String(followVars?.userId || "") === String(item.id)
        }
        pendingAction={
          String(followVars?.userId || "") === String(item.id)
            ? followVars?.action
            : undefined
        }
        isCurrentUser={currentUser?.id === item.id}
      />
    ),
    [handleUserPress, handleFollowPress, isFollowPending, currentUser?.id],
  );

  const renderSeparator = useCallback(
    () => (
      <View
        style={{
          height: 1,
          backgroundColor: colors.border,
          marginLeft: 64,
        }}
      />
    ),
    [colors.border],
  );

  const renderEmpty = useCallback(() => {
    if (isFetching) {
      return <UserListLoadingRows rows={6} />;
    }
    return (
      <View className="flex-1 items-center justify-center py-20">
        <Text className="text-muted-foreground text-center">
          {searchQuery ? "No results found" : "Not following anyone yet"}
        </Text>
      </View>
    );
  }, [searchQuery, isFetching, colors.primary]);

  const renderFooter = useCallback(() => {
    if (!isFetchingNextPage) return null;
    return <UserListLoadingRows rows={3} />;
  }, [isFetchingNextPage]);

  return (
    <SafeAreaView edges={["top"]} className="flex-1 bg-background">
      <DetailHeader title="Following" />

      {/* Search bar */}
      <View className="px-4 py-2 border-b border-border">
        <View className="flex-row items-center bg-muted rounded-lg px-3 py-2">
          <Search size={18} color={colors.mutedForeground} />
          <TextInput
            value={searchQuery}
            onChangeText={setSearchQuery}
            placeholder="Search"
            placeholderTextColor={colors.mutedForeground}
            className="flex-1 ml-2 text-foreground"
            style={{ fontSize: 16 }}
            autoCapitalize="none"
            autoCorrect={false}
          />
          {searchQuery.length > 0 && (
            <Pressable accessibilityRole="button" accessibilityLabel="Clear search" onPress={() => setSearchQuery("")} hitSlop={12}>
              <X size={18} color={colors.mutedForeground} />
            </Pressable>
          )}
        </View>
      </View>

      {isLoading ? (
        <UserListLoadingRows />
      ) : isError ? (
        <View className="flex-1 items-center justify-center p-4">
          <Text className="text-muted-foreground text-center mb-4">
            Failed to load following
          </Text>
          <Pressable onPress={() => refetch()}>
            <Text className="text-primary font-semibold">Try Again</Text>
          </Pressable>
        </View>
      ) : (
        <LegendList
          data={filteredFollowing}
          keyExtractor={(item) => item.id}
          renderItem={renderItem}
          ItemSeparatorComponent={renderSeparator}
          ListEmptyComponent={renderEmpty}
          ListFooterComponent={renderFooter}
          contentContainerStyle={{ flexGrow: 1 }}
          showsVerticalScrollIndicator={false}
          recycleItems
          estimatedItemSize={72}
          onEndReached={handleLoadMore}
          onEndReachedThreshold={0.5}
          refreshing={isRefreshing}
          onRefresh={handleRefresh}
        />
      )}
    </SafeAreaView>
  );
}

export default function FollowingScreen() {
  const router = useRouter();
  return (
    <ErrorBoundary screenName="Following" onGoBack={() => router.back()}>
      <FollowingScreenContent />
    </ErrorBoundary>
  );
}
