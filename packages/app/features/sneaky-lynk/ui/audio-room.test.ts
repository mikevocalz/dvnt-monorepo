/**
 * node --test packages/app/features/sneaky-lynk/ui/audio-room.test.ts
 */
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  AUDIO_ROOM_PREVIEW_FLAG,
  audioDock,
  callOnce,
  orderOnStage,
  peopleCount,
  shouldUseAudioRoomView,
} from "./audio-room.ts";

test("the preview flag is off when the env var is unset", () => {
  assert.equal(process.env.EXPO_PUBLIC_FF_SNEAKY_LYNK_AUDIO_ROOM_PREVIEW, undefined);
  assert.equal(AUDIO_ROOM_PREVIEW_FLAG, false);
});

test("the audio view needs the flag and the server saying the Lynk has no video", () => {
  assert.equal(shouldUseAudioRoomView(true, false), true);
  assert.equal(shouldUseAudioRoomView(false, false), false, "flag off keeps the legacy view");
  assert.equal(shouldUseAudioRoomView(true, true), false, "a video Lynk with every camera off stays on the video view");
  assert.equal(shouldUseAudioRoomView(true, undefined), false, "no snapshot yet is not audio-only");
});

test("host, then co-host, then everyone else, in arrival order within each", () => {
  const t = (key: string, isHost = false, isCoHost = false) => ({ key, isHost, isCoHost });
  const tiles = [t("you"), t("ana"), t("co", false, true), t("host", true), t("ben")];
  assert.deepEqual(orderOnStage(tiles).map((x) => x.key), ["host", "co", "you", "ana", "ben"]);
});

test("speaking never changes the order", () => {
  const a = { key: "a", isHost: false, isCoHost: false, isSpeaking: false };
  const b = { key: "b", isHost: false, isCoHost: false, isSpeaking: true };
  assert.deepEqual(orderOnStage([a, b]).map((x) => x.key), ["a", "b"]);
  assert.deepEqual(orderOnStage([a, { ...b, isSpeaking: false }]).map((x) => x.key), ["a", "b"]);
});

const base = { canPublish: true, isMicOn: true, hostMuteLocked: false, isHandRaised: false, isHost: false };

test("someone who can speak gets the microphone in the main slot, labelled with what it does", () => {
  assert.deepEqual(audioDock(base).primary, {
    kind: "mic",
    label: "Mute",
    pressed: true,
    locked: false,
    status: "Mic on",
    hint: "Tap to mute",
  });
  assert.equal(audioDock({ ...base, isMicOn: false }).primary.status, "Muted");
  assert.equal(audioDock({ ...base, isMicOn: false }).primary.label, "Unmute");
  assert.equal(audioDock({ ...base, isMicOn: false, hostMuteLocked: true }).primary.label, "Muted by host");
});

test("someone listening gets the hand in the same slot, never a microphone", () => {
  const listening = { ...base, canPublish: false, isMicOn: false };
  assert.deepEqual(audioDock(listening).primary, {
    kind: "hand",
    label: "Raise hand",
    pressed: false,
    status: "Listening",
    hint: "Raise your hand to speak",
  });
  assert.deepEqual(audioDock({ ...listening, isHandRaised: true }).primary, {
    kind: "hand",
    label: "Lower hand",
    pressed: true,
    status: "Hand raised",
    hint: "Tap to lower your hand",
  });
});

test("only the host ends the Lynk, and only after confirming", () => {
  assert.deepEqual(audioDock(base).exit, { label: "Leave", confirm: false });
  assert.deepEqual(audioDock({ ...base, isHost: true }).exit, { label: "End for everyone", confirm: true });
});

test("leave and end reach the existing handler exactly once", () => {
  let calls = 0;
  const exit = callOnce(() => {
    calls += 1;
  });
  exit();
  exit();
  exit();
  assert.equal(calls, 1);
});

test("people counts agree with the noun", () => {
  assert.equal(peopleCount(1), "1 person");
  assert.equal(peopleCount(12), "12 people");
});
