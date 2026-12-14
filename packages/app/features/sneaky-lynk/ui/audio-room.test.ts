/**
 * node --test packages/app/features/sneaky-lynk/ui/audio-room.test.ts
 */
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  isAudioRoomSpeaker,
  audioDock,
  orderOnStage,
  peopleCount,
  shouldUseAudioRoomView,
} from "./audio-room.ts";

test("only the server saying that the Lynk has no video picks the audio view", () => {
  assert.equal(shouldUseAudioRoomView(false), true);
  assert.equal(shouldUseAudioRoomView(true), false, "a video Lynk with every camera off stays on the video view");
  assert.equal(shouldUseAudioRoomView(undefined), false, "no snapshot yet is not audio-only");
});

test("joining as a participant does not grant the audio stage", () => {
  for (const role of ["host", "co-host", "speaker"]) assert.equal(isAudioRoomSpeaker(role), true, role);
  for (const role of ["participant", "listener", "moderator", null, undefined]) {
    assert.equal(isAudioRoomSpeaker(role), false, String(role));
  }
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

test("a host-held mic says whether it resumes and offers Stay off", () => {
  const paused = audioDock({ ...base, isMicOn: false, micRequested: true, hostMuteLocked: true }).primary;
  assert.equal(paused.kind, "mic");
  assert.equal(paused.status, "Paused by host");
  assert.equal(paused.label, "Stay off");
  assert.equal(paused.hint, "Tap to stay off");
  assert.equal(paused.pressed, false, "a paused mic is not sending");
  const off = audioDock({ ...base, isMicOn: false, micRequested: false, hostMuteLocked: true }).primary;
  assert.equal(off.status, "Muted by host");
  assert.equal(off.hint, "Wait for the host");
});

test("pending capture does not claim that an audio mic is already sending", () => {
  const primary = audioDock({ ...base, isMicOn: false, micRequested: true }).primary;
  assert.equal(primary.status, "Opening microphone…");
  assert.equal(primary.hint, "Tap to cancel");
  assert.equal(primary.pressed, false);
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
    hint: "Tap to lower it",
  });
});

test("only the host's exit says End; guests Leave", () => {
  assert.deepEqual(audioDock(base).exit, { label: "Leave" });
  assert.deepEqual(audioDock({ ...base, isHost: true }).exit, { label: "End" });
});

test("a refused microphone says so instead of claiming Muted", () => {
  const p = audioDock({ ...base, isMicOn: false, micUnavailable: true }).primary;
  assert.equal(p.status, "Mic unavailable");
  assert.equal(p.hint, "Check your audio settings");
});

test("people counts agree with the noun", () => {
  assert.equal(peopleCount(1), "1 person");
  assert.equal(peopleCount(12), "12 people");
});
