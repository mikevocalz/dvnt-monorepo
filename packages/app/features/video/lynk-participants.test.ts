/**
 * node --test packages/app/features/video/lynk-participants.test.ts
 *
 * The roster's rtc peer id is the only join between a member and conference
 * media. peerIdForMember stays the room's stable id for a member.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

import { mergeParticipants, peerIdForMember } from "./lynk-participants.ts";
import type { RoomMember } from "./types.ts";

const member = (over: Partial<RoomMember> = {}): RoomMember => ({
  roomId: "r1",
  userId: "usr_abc123",
  role: "speaker",
  status: "active",
  joinedAt: "2026-09-03T00:00:00Z",
  username: "dana",
  ...over,
});

const media = (video: unknown | null, hasAudio = true) => ({ video, hasAudio });
const cam = { id: "stream-1" };

// ── peer id: mirrors peerIdFor() in the edge function ──────────────────
test("peer id is the user id when the member is not anonymous", () => {
  assert.equal(peerIdForMember("usr_abc123", null), "usr_abc123");
});

test("peer id strips characters that are not path-safe", () => {
  assert.equal(peerIdForMember("usr:ab/c 1", null), "usrabc1");
});

test("an anonymous member's peer id comes from the anon label's number", () => {
  assert.equal(peerIdForMember("usr_abc123", "Anon 7"), "anon-7");
  assert.equal(peerIdForMember("usr_abc123", "Anonymous"), "anon-0");
});

// ── merge ──────────────────────────────────────────────────────────────
test("conference media is joined to its member by the roster's rtc peer id", () => {
  const [p] = mergeParticipants({
    members: [member({ rtcPeerId: "fj-1" })],
    conference: new Map([["fj-1", media(cam)]]),
  });
  assert.equal(p.userId, "usr_abc123");
  assert.equal(p.username, "dana");
  assert.equal(p.isCameraOn, true);
  assert.equal(p.isMicOn, true);
  assert.equal(p.videoStream, cam);
  assert.equal(p.odId, "usr_abc123");
});

test("an anonymous member keeps the anon id and matches by rtc peer id", () => {
  const [p] = mergeParticipants({
    members: [member({ isAnonymous: true, anonLabel: "Anon 3", rtcPeerId: "fj-3" })],
    conference: new Map([["fj-3", media(cam)]]),
  });
  assert.equal(p.odId, "anon-3");
  assert.equal(p.videoStream, cam);
  assert.equal(p.anonLabel, "Anon 3");
});

test("a member with no live media, or no rtc peer id, is listed without media", () => {
  const out = mergeParticipants({
    members: [member({ rtcPeerId: "fj-1" }), member({ userId: "usr_no_peer" })],
    conference: new Map([["fj-other", media(cam)]]),
  });
  assert.deepEqual(out.map((p) => [p.userId, p.isCameraOn, p.isMicOn, p.videoStream]),
    [["usr_abc123", false, false, undefined], ["usr_no_peer", false, false, undefined]]);
});

test("audio without a camera reads as mic-on, camera-off", () => {
  const [p] = mergeParticipants({
    members: [member({ rtcPeerId: "fj-1" })],
    conference: new Map([["fj-1", media(null)]]),
  });
  assert.equal(p.isCameraOn, false);
  assert.equal(p.isMicOn, true);
  assert.equal(p.videoStream, undefined);
});

test("the local user is excluded — the screen renders its own preview", () => {
  const out = mergeParticipants({
    members: [member(), member({ userId: "usr_other" })],
    conference: new Map(),
    localUserId: "usr_abc123",
  });
  assert.deepEqual(out.map((p) => p.userId), ["usr_other"]);
});

test("members who left or were banned are not participants", () => {
  const out = mergeParticipants({
    members: [
      member({ userId: "u_left", status: "left" }),
      member({ userId: "u_banned", status: "banned" }),
      member(),
    ],
    conference: new Map(),
  });
  assert.deepEqual(out.map((p) => p.userId), ["usr_abc123"]);
});

test("conference media for a peer no member owns is never rendered", () => {
  const out = mergeParticipants({
    members: [member({ rtcPeerId: "fj-1" })],
    conference: new Map([["fj-1", media(cam)], ["ghost", media({ id: "ghost" })]]),
  });
  assert.equal(out.length, 1);
  assert.equal(out[0].videoStream, cam);
});
