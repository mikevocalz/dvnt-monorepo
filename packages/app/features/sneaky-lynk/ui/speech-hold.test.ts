/**
 * node --test packages/app/features/sneaky-lynk/ui/speech-hold.test.ts
 *
 * Every test drives the clock by hand: `now` is an argument, so 1.5 s and
 * 1 s are asserted to the millisecond with no timers.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  CHIP_WINDOW_MS,
  EMPTY_SPEECH,
  SPEAKER_HOLD_IN_MS,
  SPEAKER_HOLD_OUT_MS,
  nextChipSpeaker,
  nextMainSpeaker,
  quietFor,
  recentSpeakerIds,
  recordSpeech,
  talkTime,
  type SpeechState,
} from "./speech-hold.ts";

const PRESENT = ["host", "ana", "bo", "me"];
const MAIN_OPTS = { present: PRESENT, fallback: "host", selfId: "me" };

/** Feed speaking sets at the given times, in order. */
function play(steps: ReadonlyArray<readonly [number, readonly string[]]>): SpeechState {
  return steps.reduce<SpeechState>((state, [now, ids]) => recordSpeech(state, ids, now), EMPTY_SPEECH);
}

test("hold constants are the decided 1.5 s in and 1 s out", () => {
  assert.equal(SPEAKER_HOLD_IN_MS, 1500);
  assert.equal(SPEAKER_HOLD_OUT_MS, 1000);
  assert.equal(CHIP_WINDOW_MS, 5000);
});

test("before anyone speaks the main tile is the host", () => {
  assert.equal(nextMainSpeaker(null, EMPTY_SPEECH, 0, MAIN_OPTS), "host");
});

test("a new speaker takes the main tile at exactly 1.5 s, not a millisecond before", () => {
  const speech = play([[1000, ["ana"]]]);
  assert.equal(nextMainSpeaker("host", speech, 2499, MAIN_OPTS), "host");
  assert.equal(nextMainSpeaker("host", speech, 2500, MAIN_OPTS), "ana");
});

test("the main person must be quiet for 1 s before anyone replaces them", () => {
  // Host talks 0..3000; Ana starts at 1000 and keeps going.
  const speech = play([[0, ["host"]], [1000, ["host", "ana"]], [3000, ["ana"]]]);
  assert.equal(nextMainSpeaker("host", speech, 3999, MAIN_OPTS), "host");
  assert.equal(nextMainSpeaker("host", speech, 4000, MAIN_OPTS), "ana");
});

test("two people trading short sentences never flip the main tile", () => {
  // Each turn is 1.2 s, under the 1.5 s hold.
  const turns: Array<readonly [number, readonly string[]]> = [];
  for (let i = 0; i < 6; i++) turns.push([i * 1200, [i % 2 === 0 ? "ana" : "bo"]]);
  let main: string | null = "host";
  let speech = EMPTY_SPEECH;
  for (const [now, ids] of turns) {
    speech = recordSpeech(speech, ids, now);
    for (let t = now; t < now + 1200; t += 100) main = nextMainSpeaker(main, speech, t, MAIN_OPTS);
  }
  assert.equal(main, "host");
});

test("you never become your own main tile", () => {
  const speech = play([[0, ["me"]]]);
  assert.equal(nextMainSpeaker("host", speech, 10_000, MAIN_OPTS), "host");
});

test("when the main person leaves, the current speaker takes over at once", () => {
  const speech = play([[0, ["ana"]], [100, ["ana", "bo"]]]);
  const opts = { ...MAIN_OPTS, present: ["host", "bo", "me"] };
  assert.equal(nextMainSpeaker("ana", speech, 200, opts), "bo");
});

test("when the main person leaves and nobody speaks, the host returns", () => {
  const opts = { ...MAIN_OPTS, present: ["host", "bo", "me"] };
  assert.equal(nextMainSpeaker("ana", EMPTY_SPEECH, 200, opts), "host");
});

test("talk time counts only the last 5 s, open runs included", () => {
  const speech = play([[0, ["ana"]], [2000, []], [6000, ["ana"]]]);
  // At 7000 the window is 2000..7000: closed run contributes 0, open run 1000.
  assert.equal(talkTime(speech, "ana", 7000), 1000);
  assert.equal(talkTime(speech, "ana", 6500), 500 + 500);
});

test("quietFor is 0 while speaking and counts from the end of the last run", () => {
  const speech = play([[0, ["ana"]], [1000, []]]);
  assert.equal(quietFor(speech, "ana", 1500), 500);
  assert.equal(quietFor(recordSpeech(speech, ["ana"], 1600), "ana", 1700), 0);
  assert.equal(quietFor(speech, "bo", 1500), Number.POSITIVE_INFINITY);
});

test("runs older than the 5 s window are dropped", () => {
  const speech = play([[0, ["ana"]], [100, []], [5200, ["bo"]]]);
  assert.deepEqual(speech.closed, []);
});

test("the chip appears after 1.5 s of speech and hides 1 s after it stops", () => {
  const opts = { present: PRESENT, selfId: "me" };
  const speaking = play([[0, ["ana"]]]);
  assert.equal(nextChipSpeaker(null, speaking, 1499, opts), null);
  assert.equal(nextChipSpeaker(null, speaking, 1500, opts), "ana");
  const stopped = recordSpeech(speaking, [], 3000);
  assert.equal(nextChipSpeaker("ana", stopped, 3999, opts), "ana");
  assert.equal(nextChipSpeaker("ana", stopped, 4000, opts), null);
});

test("the chip names whoever has spoken longest in the last 5 s", () => {
  const opts = { present: PRESENT, selfId: "me" };
  // Bo spoke 0..2000, stopped, then both restart; Bo has more talk time.
  const speech = play([[0, ["bo"]], [2000, []], [3000, ["ana", "bo"]]]);
  assert.equal(nextChipSpeaker(null, speech, 4600, opts), "bo");
});

test("the chip holds its person while they talk, even if someone else passes them", () => {
  const opts = { present: PRESENT, selfId: "me" };
  const speech = play([[0, ["ana"]], [100, ["ana", "bo"]]]);
  assert.equal(nextChipSpeaker("bo", speech, 4000, opts), "bo");
});

test("the chip drops a person who left", () => {
  const speech = play([[0, ["ana"]]]);
  assert.equal(nextChipSpeaker("ana", speech, 2000, { present: ["host", "me"], selfId: "me" }), null);
});

test("recent speakers list the person speaking now first, then the latest to stop", () => {
  const speech = play([[0, ["ana"]], [500, ["bo"]], [900, ["bo", "host"]]]);
  assert.deepEqual(recentSpeakerIds(speech), ["host", "bo", "ana"]);
});
