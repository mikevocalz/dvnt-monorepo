import { usePostPreviewLease } from "@dvnt/app/lib/media/use-post-preview-lease";
import { View, Text, Pressable, StyleSheet } from "react-native";
import { Image } from "expo-image";
import { useRouter } from "expo-router";
import { useQueryClient } from "@tanstack/react-query";
import { navigateToPost } from "@dvnt/app/lib/routes/post-routes";
import { Avatar } from "@dvnt/app/components/ui/avatar";
import type { SharedPostContext } from "@dvnt/app/lib/stores/chat-store";
import { color, semantic } from "@dvnt/app/lib/theme";

interface SharedPostBubbleProps {
  sharedPost: SharedPostContext;
  isOwnMessage: boolean;
  onLongPress?: () => void;
}

export function SharedPostBubble({
  sharedPost,
  isOwnMessage,
  onLongPress,
}: SharedPostBubbleProps) {
  const preview = usePostPreviewLease(sharedPost.postId, sharedPost.mediaUrl);
  const router = useRouter();
  const queryClient = useQueryClient();

  const handlePress = () => {
    if (sharedPost.postId) {
      navigateToPost(router, queryClient, sharedPost.postId);
    }
  };

  return (
    <Pressable
      onPress={handlePress}
      onLongPress={onLongPress}
      delayLongPress={400}
      style={styles.container}
    >
      {/* Post media preview */}
      {preview ? (
        <Image
          source={{ uri: preview }}
          style={styles.mediaPreview}
          contentFit="cover"
          transition={0}
          cachePolicy="none"
          recyclingKey={preview}
        />
      ) : (
        <View style={[styles.mediaPreview, styles.noMedia]}>
          <Text style={styles.noMediaText}>No preview</Text>
        </View>
      )}

      {/* Post info footer */}
      <View style={styles.footer}>
        <Avatar
          uri={sharedPost.authorAvatar}
          username={sharedPost.authorUsername}
          size={24}
          variant="roundedSquare"
        />
        <View style={styles.footerText}>
          <Text style={styles.authorUsername} numberOfLines={1}>
            {sharedPost.authorUsername}
          </Text>
          {sharedPost.caption ? (
            <Text style={styles.caption} numberOfLines={2}>
              {sharedPost.caption}
            </Text>
          ) : null}
        </View>
      </View>

      {/* Tap to view label */}
      <View style={styles.tapLabel}>
        <Text style={styles.tapLabelText}>Tap to view post</Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  container: {
    borderRadius: 14,
    overflow: "hidden",
    backgroundColor: "rgba(255,255,255,0.06)",
    borderWidth: 1,
    borderColor: color.hairline,
    width: 240,
  },
  mediaPreview: {
    width: "100%",
    height: 200,
  },
  noMedia: {
    backgroundColor: color.surface,
    alignItems: "center",
    justifyContent: "center",
  },
  noMediaText: {
    color: "rgba(255,255,255,0.3)",
    fontSize: 12,
  },
  footer: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  footerText: {
    flex: 1,
  },
  authorUsername: {
    color: semantic.text,
    fontSize: 13,
    fontWeight: "600",
  },
  caption: {
    color: color.textDim,
    fontSize: 12,
    marginTop: 1,
  },
  tapLabel: {
    paddingHorizontal: 10,
    paddingBottom: 8,
  },
  tapLabelText: {
    color: "#3EA4E5",
    fontSize: 11,
    fontWeight: "500",
  },
});
