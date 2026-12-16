export const ROOM_AVATARS = {
  nova: "Nova pilot",
  ember: "Ember fox",
  pixel: "Pixel bot",
  onyx: "Onyx knight",
  orbit: "Orbit alien",
  ivy: "Ivy sprite",
} as const;

export type RoomAvatarPreset = keyof typeof ROOM_AVATARS;

export type RoomAppearance = {
  isAnonymous?: boolean;
  avatar?: string;
  roomNickname?: string | null;
  roomAvatarPreset?: string | null;
};

export function roomAvatarUrl(preset?: string | null) {
  return preset && Object.prototype.hasOwnProperty.call(ROOM_AVATARS, preset)
    ? `/lynk-avatars/${preset}.svg`
    : undefined;
}

export function roomDisplayAvatar(profile?: RoomAppearance) {
  return roomAvatarUrl(profile?.roomAvatarPreset) ?? (profile?.isAnonymous ? undefined : profile?.avatar);
}

export function validRoomNickname(value: string) {
  const trimmed = value.trim();
  return trimmed === "" || /^[A-Za-z0-9][A-Za-z0-9 ._'-]{0,23}$/.test(trimmed);
}
