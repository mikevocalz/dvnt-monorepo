/** Provider-hosted animation metadata. Comment GIFs are not uploaded or rehosted. */
export type CommentAttachment = {
  provider: "klipy" | "noto";
  id: string;
  url: string;
  previewUrl: string;
  width: number;
  height: number;
  title: string;
};

export type Comment = {
  id: string;
  username: string;
  avatar: string;
  text: string;
  attachment?: CommentAttachment | null;
  timeAgo: string;
  createdAt?: string;
  likes: number;
  hasLiked?: boolean;
  postId?: string;
  parentId?: string | null;
  rootId?: string | null;
  depth?: number;
  replies?: Comment[];
};

export type MediaKind = "image" | "gif" | "video" | "livePhoto" | "animated_video";
export type PostKind = "media" | "text";
export type TextPostThemeKey =
  | "graphite"
  | "deviant"
  | "cobalt"
  | "ember"
  | "sage";

export type TextPostSlide = {
  id: string;
  order: number;
  content: string;
};

export type PostMediaItem = {
  /** Stable row identity, only included in an owner’s detail response. */
  mediaId?: string;
  order?: number;
  postId?: string;
  expiresAt?: number;
  type: MediaKind;
  url: string;
  thumbnail?: string;
  mimeType?: string;
  livePhotoVideoUrl?: string;
};

export type Post = {
  id: string;
  author: {
    id?: string;
    username: string;
    avatar: string;
    verified?: boolean;
    name?: string;
    /** Explicit account/editorial metadata preserved from the server projection. */
    accountKind?: unknown;
    account_kind?: unknown;
    editorial?: unknown;
    metadata?: unknown;
    sources?: unknown;
    source?: unknown;
  };
  /** Additive editorial/game metadata carriers. They are absent unless the server projection supplies them. */
  accountKind?: unknown;
  account_kind?: unknown;
  editorial?: unknown;
  metadata?: unknown;
  postMetadata?: unknown;
  post_metadata?: unknown;
  sourceMetadata?: unknown;
  source_metadata?: unknown;
  sources?: unknown;
  source?: unknown;
  igdbGame?: unknown;
  igdb_game?: unknown;
  igdb?: unknown;
  gameCard?: unknown;
  game_card?: unknown;
  game?: unknown;
  media: PostMediaItem[];
  kind?: PostKind;
  textTheme?: TextPostThemeKey;
  caption?: string;
  textSlides?: TextPostSlide[];
  textSlideCount?: number;
  likes: number;
  viewerHasLiked?: boolean; // CRITICAL: Viewer's like state from API
  comments: Comment[] | number;
  timeAgo: string;
  createdAt?: string;
  location?: string;
  isNSFW?: boolean;
  isSpicyLocked?: boolean;
  spicyAccessViewerId?: string | null;
  thumbnail?: string; // First media thumbnail for grid display
  type?: MediaKind; // Primary media type
  hasMultipleImages?: boolean; // Has carousel/multiple media
};

export type StoryItemType = "image" | "gif" | "video" | "livePhoto" | "text";

/** Server-resolved, persisted attribution. Never supplied by the sharing client. */
export type StorySharedSource = {
  type: "post" | "event";
  id: string;
  author: { id: string; username: string; name: string; avatar: string; profileUnavailable?: boolean };
  title?: string;
  caption?: string;
};

export type StoryAnimatedGifOverlay = {
  id: string;
  url: string;
  x: number;
  y: number;
  sizeRatio: number;
  scale: number;
  rotation: number;
};

/** Runtime twin of StoryTextStylePreset — keep in step with the union below. */
export const STORY_TEXT_STYLE_PRESETS = [
  "classic",
  "modern",
  "neon",
  "typewriter",
  "strong",
  "outline",
  "shadow",
  "gradient",
] as const;

/** Style preset key the story text editor writes onto every text element. */
export type StoryTextStylePreset = (typeof STORY_TEXT_STYLE_PRESETS)[number];

/**
 * The one text-styling contract. Every field here is something the story text
 * editor can actually set, and every field survives serialize → store → parse.
 * Lengths are ratios of the story canvas WIDTH so they stay resolution-free.
 */
export type StoryTextStyle = {
  color: string;
  backgroundColor?: string;
  fontFamily?: string;
  fontSizeRatio: number;
  maxWidthRatio: number;
  textAlign?: "left" | "center" | "right";
  textStyle?: StoryTextStylePreset;
  /** Multiplier on font size, not an absolute length. */
  lineHeight?: number;
  letterSpacingRatio?: number;
  strokeColor?: string;
  strokeWidthRatio?: number;
  shadowColor?: string;
  shadowBlurRatio?: number;
};

export type StoryTextOverlay = StoryTextStyle & {
  id: string;
  type: "text";
  content: string;
  x: number;
  y: number;
  scale: number;
  rotation: number;
  opacity?: number;
  // WS-4: text overlays that stand in for a tappable DVNT sticker
  // (mention / link / event / ticket) carry the sticker kind + metadata
  // so create-story stores the tappable region. Additive + optional.
  stickerKind?: string;
  metadata?: Record<string, string>;
};

export type StoryOverlay =
  | {
      id: string;
      type: "animated_gif";
      url: string;
      x: number;
      y: number;
      sizeRatio: number;
      scale: number;
      rotation: number;
      opacity?: number;
    }
  | {
      id: string;
      type: "emoji";
      emoji: string;
      x: number;
      y: number;
      sizeRatio: number;
      scale: number;
      rotation: number;
      opacity?: number;
    }
  | StoryTextOverlay
  | {
      id: string;
      type: "sticker";
      x: number;
      y: number;
      sizeRatio: number;
      scale: number;
      rotation: number;
      opacity?: number;
      source: "asset" | "url";
      assetId?: string;
      url?: string;
      // Additive metadata for data-bearing image/custom stickers.
      category?: string;
      label?: string;
      metadata?: Record<string, string>;
    };

export type StoryItem = {
  sharedSource?: StorySharedSource;
  url?: string;
  thumbnail?: string;
  type: StoryItemType;
  mimeType?: string;
  livePhotoVideoUrl?: string;
  duration: number;
  visibility?: "public" | "close_friends";
  text?: string;
  textColor?: string;
  backgroundColor?: string;
  animatedGifOverlays?: StoryAnimatedGifOverlay[];
  storyOverlays?: StoryOverlay[];
  header: {
    heading: string;
    subheading: string;
    profileImage: string;
  };
};

export type Story = {
  id: string;
  userId?: string;
  username: string;
  avatar: string;
  hasStory?: boolean;
  isViewed: boolean;
  isYou?: boolean;
  hasCloseFriendsStory?: boolean;
  stories?: StoryItem[];
  items?: Array<{
    sharedSource?: StorySharedSource;
    id?: string;
    type: StoryItemType;
    url?: string;
    thumbnail?: string;
    mimeType?: string;
    livePhotoVideoUrl?: string;
    text?: string;
    textColor?: string;
    backgroundColor?: string;
    animatedGifOverlays?: StoryAnimatedGifOverlay[];
    storyOverlays?: StoryOverlay[];
    duration?: number;
    visibility?: "public" | "close_friends";
  }>;
};

export type Conversation = {
  id: string;
  user: {
    name: string;
    username: string;
    avatar: string;
  };
  lastMessage: string;
  timestamp: string;
  unread: boolean;
};

export type Message = {
  id: string;
  text: string;
  sender: "user" | "other";
  timestamp: string;
  media?: { type: "image" | "video"; url: string }[];
};
