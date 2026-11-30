export { Avatar } from './Avatar';
export {
  BottomSheet,
  BottomSheetView,
  BottomSheetScrollView,
  BottomSheetFlatList,
  BottomSheetSectionList,
  BottomSheetBackdrop,
  BottomSheetHandle,
  BottomSheetFooter,
  BottomSheetTextInput,
} from './BottomSheet';
export type {
  BottomSheetProps,
  BottomSheetBackdropProps,
  BottomSheetBackgroundProps,
  BottomSheetFooterProps,
  BottomSheetHandleProps,
  BottomSheetMethods,
} from './BottomSheet';
export { Badge } from './Badge';
export { Button } from './Button';
export { Card } from './Card';
export { Checkbox } from './Checkbox';
export { DateTimePicker } from './DateTimePicker';
export type {
  DateTimePickerChangeEvent,
  DateTimePickerEvent,
  DateTimePickerProps,
} from './DateTimePicker';
export { EmptyState } from './EmptyState';
export { Image } from './Image';
export type { ImageProps } from './Image';
export { ImageProvider } from './ImageProvider';
export type { ImageProviderProps } from './ImageProvider';
export { Input } from './Input';
export { MaskedView } from './MaskedView';
export type { MaskedViewProps } from './MaskedView';
export { MenuView } from './MenuView';
export type {
  MenuAction,
  MenuAttributes,
  MenuComponentRef,
  MenuState,
  MenuViewProps,
  NativeActionEvent,
} from './MenuView';
export { PasteInput } from './PasteInput';
export type { PasteEventPayload, PasteInputProps } from './PasteInput';
export { PagerView } from './PagerView';
export type {
  PageScrollStateChangedEvent,
  PageScrollStateChangedEventData,
  PagerViewOnPageScrollEvent,
  PagerViewOnPageScrollEventData,
  PagerViewOnPageSelectedEvent,
  PagerViewOnPageSelectedEventData,
  PagerViewProps,
  PagerViewRef,
} from './PagerView';
export { Popover } from './Popover';
export type {
  PopoverContentProps,
  PopoverProps,
  PopoverTriggerProps,
} from './Popover';
export { Progress } from './Progress';
export { ScreenSkeleton } from './ScreenSkeleton';
export { Skeleton } from './Skeleton';
export { Switch } from './Switch';
export { Tabs } from './Tabs';
export { Text } from './Text';
export { VenueSearchInput } from './VenueSearchInput';
export type {
  VenuePrediction,
  VenueSearchInputProps,
} from './VenueSearchInput';
export { cn } from './utils';

// ── Form scaffolding (Phase 0) — platform-resolved web/native variants ───────
export { FormField } from './form/FormField';
export type { FormFieldProps } from './form/FormField';
export { StickySaveBar } from './form/StickySaveBar';
export type { StickySaveBarProps } from './form/StickySaveBar';
export { useDirtyGuard, isFormDirty } from './form/useDirtyGuard';
export { Dialog } from './form/Dialog';
export type { DialogProps } from './form/Dialog';
export { Drawer } from './form/Drawer';
export type { DrawerProps } from './form/Drawer';

// ── Shared video tile (Lynk MoQ livestream + Fishjam calls) ──────────────────
export { VideoTile } from './video/VideoTile';
export { ConnectionBanner } from './video/ConnectionBanner';
export { RoomTimer } from './video/RoomTimer';
export type { RoomTimerProps } from './video/RoomTimer.types';
export {
  FREE_ROOM_DURATION_MS,
  COUNTDOWN_THRESHOLD_MS,
  countdownAt,
  useRoomCountdown,
} from './video/RoomTimer.countdown';
export type { ConnectionBannerProps, ConnectionPhase } from './video/ConnectionBanner.types';
export { connectionPhaseFromPeerStatus } from './video/ConnectionBanner.phase';
export type { FishjamPeerStatus } from './video/ConnectionBanner.phase';
export type { VideoTileProps, MoqViewerSource } from './video/VideoTile.types';

// ── React-equivalent media wrappers (Phase 0) ────────────────────────────────
export { CameraCapture } from './media/CameraCapture';
export type { CameraCaptureProps } from './media/CameraCapture';
export { QrScanner } from './media/QrScanner';
export type { QrScannerProps } from './media/QrScanner';
export { ImageCropper, getCroppedDataUrl } from './media/ImageCropper';
export type { ImageCropperProps } from './media/ImageCropper';
export { MapPicker } from './media/MapPicker';
export type { MapPickerProps, LatLng } from './media/MapPicker';
export { StoryViewer } from './media/StoryViewer';
export type { StoryViewerProps, StoryItem } from './media/StoryViewer';

// Shared feed/detail engagement controls (leaf export also available).
export { PostEngagementCounts } from "./social/PostEngagementCounts";
export type { PostEngagementCountsProps } from "./social/PostEngagementCounts.types";

// Reusable IGDB editorial game cards and pure metadata helpers.
export {
  IgdbAttributionLink,
  IgdbGameCard,
  IgdbGameCover,
  IgdbGameDescription,
  IgdbGenreList,
  IgdbPlatformList,
  IgdbReleaseCountdown,
  IgdbScreenshotGallery,
} from "./gaming/IgdbGameCard";
export type {
  IgdbAttributionLinkProps,
  IgdbGameCardProps,
  IgdbGameCardVariant,
  IgdbGameCoverProps,
  IgdbGameDescriptionProps,
  IgdbGenreListProps,
  IgdbPlatformListProps,
  IgdbReleaseCountdownProps,
  IgdbScreenshotGalleryProps,
} from "./gaming/IgdbGameCard.types";
export {
  IGDB_ATTRIBUTION_LINK_TEXT,
  IGDB_ATTRIBUTION_TEXT,
  IGDB_COMPACT_CARD_HEIGHT,
  IGDB_MEDIA_RIGHTS_NOTE,
  deriveIgdbGameCardData,
  hasRenderableIgdbGameCard,
  igdbAttributionAccessibilityLabel,
  igdbCoverAccessibilityLabel,
  igdbMasonryHeightReservation,
  igdbMediaForDisplay,
  igdbReleaseCountdownAt,
  igdbScreenshotAccessibilityLabel,
} from "./gaming/igdb-game-card-data";
export type {
  IgdbGameCardData,
  IgdbGameImage,
  IgdbReleaseCountdown as IgdbReleaseCountdownData,
} from "./gaming/igdb-game-card-data";
export { useIgdbReleaseCountdown } from "./gaming/use-igdb-release-countdown";
