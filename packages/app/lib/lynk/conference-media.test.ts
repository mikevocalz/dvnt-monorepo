import { test } from "node:test";
import assert from "node:assert/strict";
import { snapshotConferenceMedia, type ConferencePeerLike } from "./conference-media.ts";

const stream = (id: string) => ({ id });
const peer = (id: string, over: Partial<ConferencePeerLike<{ id: string }>> = {}): ConferencePeerLike<{ id: string }> => ({
  id, cameraTrack: { stream: stream(`${id}-cam`) }, microphoneTrack: { stream: stream(`${id}-mic`) }, ...over,
});

test("only roster-authorized peers are shown, never our own peer", () => {
  const media = snapshotConferenceMedia([peer("me"), peer("guest"), peer("kicked")], new Set(["me", "guest"]), "me", new Map());
  assert.deepEqual([...media.keys()], ["guest"]);
});

test("a paused camera is no video, a paused microphone is no audio", () => {
  const media = snapshotConferenceMedia([
    peer("a", { cameraTrack: { stream: stream("a-cam"), metadata: { paused: true } } }),
    peer("b", { microphoneTrack: { stream: stream("b-mic"), metadata: { paused: true } } }),
    peer("c", { cameraTrack: { stream: stream("c"), metadata: { paused: true } }, microphoneTrack: null }),
  ], new Set(["a", "b", "c"]), "me", new Map());
  assert.equal(media.get("a")?.video, null);
  assert.equal(media.get("a")?.hasAudio, true);
  assert.equal(media.get("b")?.hasAudio, false);
  assert.ok(media.get("b")?.video);
  assert.equal(media.has("c"), false, "a peer with nothing live is not listed");
});

test("the same streams return the same Map, a new stream returns a new one", () => {
  const camera = stream("cam");
  const peers = [peer("a", { cameraTrack: { stream: camera } })];
  const first = snapshotConferenceMedia(peers, new Set(["a"]), "me", new Map());
  assert.equal(snapshotConferenceMedia([peer("a", { cameraTrack: { stream: camera } })], new Set(["a"]), "me", first), first);
  assert.notEqual(snapshotConferenceMedia([peer("a")], new Set(["a"]), "me", first), first);
});

test("useVAD speaking marks a peer with live audio, and changes the Map", () => {
  const camera = stream("cam");
  const mic = stream("mic");
  const peers = [peer("a", { cameraTrack: { stream: camera }, microphoneTrack: { stream: mic } }), peer("b", { microphoneTrack: null })];
  const quiet = snapshotConferenceMedia(peers, new Set(["a", "b"]), "me", new Map());
  assert.equal(quiet.get("a")?.speaking, false);
  const talking = snapshotConferenceMedia(peers, new Set(["a", "b"]), "me", quiet, new Set(["a", "b"]));
  assert.notEqual(talking, quiet, "a speaking change is a new Map");
  assert.equal(talking.get("a")?.speaking, true);
  assert.equal(talking.get("b")?.speaking, false, "no live microphone, no speaking ring");
  assert.equal(snapshotConferenceMedia(peers, new Set(["a", "b"]), "me", talking, new Set(["a"])), talking);
});
