import assert from "node:assert/strict";
import test from "node:test";
import { getSneakyUserLabel } from "../../../lib/user-label.ts";
import { peerIdForMember } from "../../video/lynk-participants.ts";
import { ROOM_AVATARS, roomDisplayAvatar, validRoomNickname } from "./room-appearance.ts";

test("only a room-local nickname may replace a stable anonymous label", () => {
  const member = { userId: "user-id", username: "secret-account", isAnonymous: true, anonLabel: "Anon 7" };
  assert.equal(getSneakyUserLabel(member), "Anon 7");
  assert.equal(getSneakyUserLabel({ ...member, roomNickname: "Nova Pilot" }), "Nova Pilot");
  assert.equal(peerIdForMember(member.userId, member.anonLabel), "anon-7");
});
test("anonymous avatars do not fall back to account photos or arbitrary URLs", () => {
  assert.equal(roomDisplayAvatar({ isAnonymous: true, avatar: "https://example.test/private.jpg" }), undefined);
  for (const id of ["__proto__", "https://example.test/", "../bad"]) {
    assert.equal(roomDisplayAvatar({ isAnonymous: true, roomAvatarPreset: id }), undefined);
  }
  for (const id of Object.keys(ROOM_AVATARS)) {
    assert.equal(roomDisplayAvatar({ isAnonymous: true, roomAvatarPreset: id }), `/lynk-avatars/${id}.svg`);
  }
});
test("nickname limits match the backend allowlist", () => {
  for (const name of ["", "Solar Scout", " O'Neil-2 "]) assert.equal(validRoomNickname(name), true);
  for (const name of ["<script>", "A".repeat(25), "one\ntwo", "@username"]) assert.equal(validRoomNickname(name), false);
});

test("a named membership can use its chosen room name and avatar without changing defaults", () => {
  const named = { displayName: "Default Name", username: "default", avatar: "/account.svg" };
  assert.equal(getSneakyUserLabel(named), "Default Name");
  assert.equal(getSneakyUserLabel({ ...named, roomNickname: "Room Pilot" }), "Room Pilot");
  assert.equal(roomDisplayAvatar(named), "/account.svg");
  assert.equal(roomDisplayAvatar({ ...named, roomAvatarPreset: "ivy" }), "/lynk-avatars/ivy.svg");
  assert.equal(roomDisplayAvatar({ ...named, isAnonymous: true }), undefined);
});
