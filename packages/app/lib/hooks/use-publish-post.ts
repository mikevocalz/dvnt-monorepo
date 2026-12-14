import { useCallback, useEffect, useMemo } from "react";
import { Platform } from "react-native";
import { useCreatePost } from "@dvnt/app/lib/hooks/use-posts";
import { useMediaUpload, type MediaFile } from "@dvnt/app/lib/hooks/use-media-upload";
import { useAuthStore } from "@dvnt/app/lib/stores/auth-store";
import { useCreatePostStore } from "@dvnt/app/lib/stores/create-post-store";
import { postPublishQueue, type PublishQueueStorage } from "@dvnt/app/lib/posts/publish-queue";
import { createPublishTask, type PublishTaskDeps } from "@dvnt/app/lib/posts/publish-task";
import type { PublishDescriptor, PublishMediaFile } from "@dvnt/app/lib/posts/publish-descriptor";
import { postTagsApi } from "@dvnt/app/lib/api/post-tags";
import { TEXT_POST_MAX_LENGTH } from "@dvnt/app/lib/posts/text-post";
import {
  POST_MEDIA_SCOPE,
  deletePersistedMediaSelection,
  persistLocalMediaSelection,
} from "@dvnt/app/lib/media/persist-local-selection";
import { storage } from "@dvnt/app/lib/utils/storage";
import { assertFirstPostPublishable } from "@dvnt/app/lib/posts/first-post-event";
import { useFirstPostOfferStore } from "@dvnt/app/lib/stores/first-post-offer-store";
import { publishMediaFile } from "@dvnt/app/lib/media/live-photo-original";
import { friendlyUploadError } from "@dvnt/app/lib/media/video-pick-policy";

import { parsePostLink } from "@dvnt/app/lib/posts/post-link";
import { validatePostCaption } from "@dvnt/app/lib/posts/post-caption";

type Draft = ReturnType<typeof useCreatePostStore.getState>;

const queueStorage: PublishQueueStorage = {
  getItem: (key) => (storage.getItem(key) as string | null) ?? null,
  setItem: (key, value) => void storage.setItem(key, value),
  removeItem: (key) => void storage.removeItem(key),
};

const releaseMedia = (descriptor: PublishDescriptor) => {
  for (const file of descriptor.files) {
    void deletePersistedMediaSelection(file.uri);
    if (file.pairedVideoUri) void deletePersistedMediaSelection(file.pairedVideoUri);
  }
};

// A browser tab close is not recoverable: an object URL dies with the document
// and there is no app storage to copy the file into. Web keeps the in-memory
// queue only, so nothing there claims a post will resume.
if (Platform.OS !== "web") {
  postPublishQueue.configure({ storage: queueStorage, release: releaseMedia });
}

function usePublishTaskDeps(): PublishTaskDeps {
  const { mutateAsync: createPost } = useCreatePost();
  const { uploadMultiple } = useMediaUpload({ folder: "posts" });
  return useMemo<PublishTaskDeps>(() => ({
    currentOwnerId: () => {
      const user = useAuthStore.getState().user;
      const id = user?.authId || user?.id;
      return id ? String(id) : null;
    },
    persistMedia: async (file) => {
      if (Platform.OS === "web") return file;
      const uri = await persistLocalMediaSelection(file.uri, {
        scope: POST_MEDIA_SCOPE,
        mimeType: file.mimeType,
      });
      const pairedVideoUri = file.pairedVideoUri
        ? await persistLocalMediaSelection(file.pairedVideoUri, { scope: POST_MEDIA_SCOPE })
        : undefined;
      return { ...file, uri, ...(pairedVideoUri ? { pairedVideoUri } : null) };
    },
    uploadMedia: async (files, report, assertOwner) => {
      const results = await uploadMultiple(
        files.map((file) => ({
          uri: file.uri,
          type: file.type,
          kind: file.kind as MediaFile["kind"],
          mimeType: file.mimeType,
          pairedVideoUri: file.pairedVideoUri,
        })),
        report,
        assertOwner,
      );
      return results.map((result) =>
        result.success
          ? {
              type: result.type,
              url: result.url,
              mimeType:
                result.kind === "gif"
                  ? "image/gif"
                  : result.kind === "animated_video"
                    ? "video/mp4+animated"
                    : result.mimeType,
              ...(result.thumbnail && { thumbnail: result.thumbnail }),
              ...(result.livePhotoVideoUrl && { livePhotoVideoUrl: result.livePhotoVideoUrl }),
            }
          : { error: friendlyUploadError(result.error) },
      );
    },
    createPost: async (input) => {
      // If this composer came from the ticket→first-post offer, re-check the
      // event at the actual publish boundary (after any media/upload delay).
      // The helper fails closed if visibility can no longer be proven public.
      await assertFirstPostPublishable();
      // The server repeats the check and adds the adult-verification gate, so a
      // client that skips the recheck above is still refused.
      const firstPostEventId = useFirstPostOfferStore.getState().pendingEventId ?? undefined;
      const post = await createPost(
        firstPostEventId == null ? input : { ...input, firstPostEventId },
      );
      if (post?.id) useFirstPostOfferStore.getState().clearPending();
      return post;
    },
    addPlacedTags: (postId, tags) => {
      void postTagsApi
        .addTags(postId, tags.map((tag) => ({
          userId: tag.userId, x: tag.x, y: tag.y, mediaIndex: tag.mediaIndex,
        })))
        .catch((error) => console.warn("[PublishPost] Could not save people tags", error));
    },
  }), [createPost, uploadMultiple]);
}

/**
 * Rebuild anything a killed app left behind. Mounted with the feed status row,
 * which is where a resumed job reports back.
 */
export function usePublishQueueResume() {
  const deps = usePublishTaskDeps();
  useEffect(() => {
    if (Platform.OS === "web") return;
    postPublishQueue.configure({
      storage: queueStorage,
      release: releaseMedia,
      build: (descriptor, ownerId) => createPublishTask(descriptor, ownerId, deps),
    });
    postPublishQueue.restore();
  }, [deps]);
}

/** Snapshot before resetting the composer; a finishing job must never reset a newer draft. */
export function usePublishPost() {
  const deps = usePublishTaskDeps();
  return useCallback((draft: Draft) => {
    const owner = useAuthStore.getState().user;
    const ownerId = owner?.authId || owner?.id;
    if (!ownerId) throw new Error("Please sign in before sharing a post.");
    const isText = draft.postKind === "text";
    const mediaCaption = draft.caption;
    const link = parsePostLink(draft.linkUrl);
    if (!link.valid) throw new Error(link.error);
    if (!isText) {
      const validation = validatePostCaption(mediaCaption);
      if (!validation.valid) throw new Error(validation.error);
    }
    const tags = draft.tags.length ? `\n${draft.tags.map((tag) => `#${tag}`).join(" ")}` : "";
    const slides = draft.textSlides.map((slide, index) =>
      `${slide.content.trim()}${index === draft.textSlides.length - 1 ? tags : ""}`.trim(),
    );
    if (isText && (!slides.length || slides.some((slide) => !slide || slide.length > TEXT_POST_MAX_LENGTH))) {
      throw new Error(`Each text slide, including hashtags, needs 1–${TEXT_POST_MAX_LENGTH} characters.`);
    }
    if (!isText && !draft.selectedMedia.length) throw new Error("Please select a photo or video.");
    if (!isText && draft.selectedMedia.length > 10) throw new Error("You can share up to 10 photos or videos per post.");
    const files: PublishMediaFile[] = isText ? [] : draft.selectedMedia.map(publishMediaFile);
    const descriptor: PublishDescriptor = {
      operationId: `post-${Date.now()}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`,
      postKind: isText ? "text" : "media",
      content: isText ? slides[0] : mediaCaption,
      ...(link.href ? { linkUrl: link.href } : {}),
      slides: isText ? slides : [],
      textTheme: draft.textTheme,
      location: draft.location,
      isNSFW: isText ? false : draft.isNSFW,
      files,
      placedTags: draft.placedTags.map((tag) => ({
        userId: tag.userId, x: tag.x, y: tag.y, mediaIndex: tag.mediaIndex,
      })),
      uploaded: isText ? [] : draft.selectedMedia.map((media) => {
        if (!media.handoffUpload) return null;
        const { ownerId: uploadedOwner, photoId: _photoId, motionId: _motionId, ...uploaded } = media.handoffUpload;
        if (uploadedOwner !== String(ownerId)) throw new Error("This Live Photo belongs to another account. Select it again.");
        return uploaded;
      }),
    };
    return postPublishQueue.enqueue(
      String(ownerId),
      isText ? "Sharing your text post" : "Sharing your post",
      createPublishTask(descriptor, String(ownerId), deps),
      descriptor,
    );
  }, [deps]);
}
