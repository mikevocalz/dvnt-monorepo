import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { URL } from "node:url";

const read = (file: string) => readFileSync(new URL(file, import.meta.url), "utf8");
const web = read("./report-room.ts");
const native = read("../../routes/screens/(protected)/sneaky-lynk/room/[id].tsx");
const header = read("../ui/web/room-header.tsx");
const room = read("../screens/room.web.tsx");

/** The `.from(table).insert({ ... })` a client sends, with identifiers that
 *  differ only by where each screen keeps the room id and title normalised. */
function reportInsert(source: string) {
  const match = source.match(/\.from\("(reports_[a-z_]+)"\)\.insert\(\{([^}]*\}?[^}]*)\}\)/);
  assert.ok(match, "a report insert is present");
  const row = match[2]
    .replace(/params\.roomId\b|\bid\b(?=,)/g, "ROOM")
    .replace(/params\.roomTitle|roomTitle/g, "TITLE")
    .replace(/\s+/g, " ")
    .trim();
  return { table: match[1], row };
}

test("web files the same report row as native", () => {
  const sent = reportInsert(web);
  assert.deepEqual(sent, reportInsert(native), "table, columns, reason and details stay in lockstep");
  assert.equal(sent.table, "reports_video_rooms");
  assert.equal(
    sent.row,
    'room_id: ROOM, reporter_id: reporterId, reason: "in_room_report", details: `Reported from active Lynk room: ${TITLE}`,',
  );
  for (const source of [web, native]) {
    assert.match(source, /reporterId = await getCurrentUserAuthId\(\)/, "the reporter is the signed-in account, as RLS requires");
  }
});

test("a report tells nobody in the Lynk", () => {
  assert.doesNotMatch(web, /channel\(|broadcast|\.send\(|invoke|video_room_events|sneakyLynkApi|videoApi/);
  const submit = room.slice(room.indexOf("const submitReport"), room.indexOf("const muteOne"));
  assert.ok(submit.length > 0, "the web room submits reports");
  assert.doesNotMatch(submit, /channel|broadcast|videoApi|sneakyLynkApi|notifyLocalCapture/);
  assert.doesNotMatch(submit, /error\??\.message/, "server text is not shown to the reporter");
});

test("every role can report, behind a confirmation and a single-flight lock", () => {
  assert.equal(header.match(/Report this Lynk/g)?.length, 3, "one wide control (label and title) and one overflow item");
  for (const [control] of header.matchAll(/<button[^>]*onReport[^>]*>/g)) {
    const before = header.slice(0, header.indexOf(control));
    const hostBlocks = (before.match(/\{isHost \? <>/g) ?? []).length;
    const closed = (before.match(/<\/> : null\}/g) ?? []).length;
    assert.equal(hostBlocks, closed, "the report control sits outside every host-only block");
  }
  assert.match(room, /onReport=\{openReport\}/, "the header opens the dialog, it does not submit");
  assert.match(room, /if \(reportInFlightRef\.current\) return;\s*reportInFlightRef\.current = true;\s*setReportRoomStep\("sending"\);/);
  assert.match(room, /const closeReport = useCallback\(\(\) => \{\s*if \(!reportInFlightRef\.current\) setReportRoomStep\("idle"\);/);
  assert.match(room, /open=\{reportRoomStep !== "idle"\}\s*onClose=\{closeReport\}\s*title="Report this Lynk\?"/);
});
