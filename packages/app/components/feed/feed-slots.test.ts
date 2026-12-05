import test from "node:test";
import assert from "node:assert/strict";
import {
  EMPTY_FEED_CURSOR,
  buildFeedSlots,
  type FeedSlot,
} from "./feed-slots.ts";

type P = { id: string };
type E = { id: string };

const posts = (n: number, o = 0): P[] =>
  Array.from({ length: n }, (_, i) => ({ id: `p${i + o}` }));
const events = (n: number, o = 0): E[] =>
  Array.from({ length: n }, (_, i) => ({ id: `e${i + o}` }));
const boosts = (n: number, o = 0) =>
  Array.from({ length: n }, (_, i) => ({
    event: { id: `b${i + o}` },
    campaignId: i + o,
    placementToken: `tok-${i + o}`,
  }));

const eventId = (e: E) => e.id;
const kinds = (slots: FeedSlot<P, E>[]) => slots.map((s) => s.type);
const base = { eventId, googleSlotsAllowed: true } as const;

test("a free viewer alternates event, ad, event, ad at every interval", () => {
  const { slots } = buildFeedSlots({
    ...base,
    posts: posts(28),
    events: events(4),
  });
  assert.deepEqual(kinds(slots), [
    "masonry", "organic_event",
    "masonry", "google_ad",
    "masonry", "organic_event",
    "masonry", "google_ad",
  ]);
});

test("a paid viewer gets an unsponsored event where the ad would be, never a boost", () => {
  const { slots } = buildFeedSlots({
    ...base,
    googleSlotsAllowed: false,
    posts: posts(28),
    events: events(4),
    promoted: boosts(4),
  });
  assert.equal(kinds(slots).includes("google_ad"), false, "no ad slots");
  const fills = slots.filter((s) => s.type !== "masonry");
  // Slot 1 and 3 are event slots and may be boosts. Slot 2 and 4 replaced ads
  // and must NOT be.
  assert.equal(fills[0].type, "promoted_event");
  assert.equal(fills[1].type, "organic_event", "an ad slot never backfills a boost");
  assert.equal(fills[2].type, "promoted_event");
  assert.equal(fills[3].type, "organic_event", "an ad slot never backfills a boost");
});

test("boosts fill event slots ahead of ordinary recommendations", () => {
  const { slots } = buildFeedSlots({
    ...base,
    posts: posts(7),
    events: events(3),
    promoted: boosts(1),
  });
  const fill = slots.find((s) => s.type !== "masonry");
  assert.equal(fill?.type, "promoted_event");
  assert.equal(fill?.type === "promoted_event" && fill.campaignId, 0);
  assert.equal(fill?.type === "promoted_event" && fill.placementToken, "tok-0");
});

test("no post is dropped and order never changes, whatever the remainder", () => {
  for (const n of [0, 1, 6, 7, 8, 13, 14, 27, 100]) {
    const { slots } = buildFeedSlots({ ...base, posts: posts(n), events: events(20) });
    const seen = slots
      .filter((s) => s.type === "masonry")
      .flatMap((s) => (s as Extract<FeedSlot<P, E>, { type: "masonry" }>).posts.map((p) => p.id));
    assert.equal(seen.length, n, `lost posts at ${n}`);
    assert.deepEqual(seen, posts(n).map((p) => p.id), `reordered at ${n}`);
  }
});

test("a feed shorter than one interval is never padded with a promotion", () => {
  const { slots } = buildFeedSlots({
    ...base,
    posts: posts(4),
    events: events(9),
    promoted: boosts(9),
  });
  assert.deepEqual(kinds(slots), ["masonry"]);
});

test("pagination continues the sequence instead of restarting at E1", () => {
  const page1 = buildFeedSlots({ ...base, posts: posts(7), events: events(4) });
  assert.deepEqual(kinds(page1.slots), ["masonry", "organic_event"]);
  assert.equal(page1.nextCursor.boundariesCrossed, 1);

  // Page two opens on boundary 2, which is a Google slot — not another E1.
  const page2 = buildFeedSlots({
    ...base,
    posts: posts(7, 7),
    events: events(4),
    cursor: page1.nextCursor,
  });
  assert.deepEqual(kinds(page2.slots), ["masonry", "google_ad"]);
  assert.equal(page2.nextCursor.boundariesCrossed, 2);
});

test("an event already emitted on an earlier page is not emitted again", () => {
  const page1 = buildFeedSlots({ ...base, posts: posts(7), events: events(2) });
  const first = page1.slots.find((s) => s.type === "organic_event");
  assert.equal(first?.type === "organic_event" && first.event.id, "e0");

  const page3 = buildFeedSlots({
    ...base,
    posts: posts(7, 14),
    events: events(2),
    cursor: { boundariesCrossed: 2, seenEventIds: page1.nextCursor.seenEventIds },
  });
  const second = page3.slots.find((s) => s.type === "organic_event");
  assert.equal(second?.type === "organic_event" && second.event.id, "e1", "no repeat");
});

test("a boost is never duplicated against an organic appearance of the same event", () => {
  const shared = { id: "e0" };
  const { slots } = buildFeedSlots({
    ...base,
    posts: posts(21),
    events: [shared, { id: "e1" }],
    promoted: [{ event: shared, campaignId: 9, placementToken: "t9" }],
  });
  const ids = slots
    .filter((s) => s.type === "promoted_event" || s.type === "organic_event")
    .map((s) => (s as { event: E }).event.id);
  assert.equal(new Set(ids).size, ids.length, `duplicate event in ${ids.join(",")}`);
});

test("with nothing to place, the post run stays intact rather than showing a blank", () => {
  const { slots } = buildFeedSlots({
    ...base,
    googleSlotsAllowed: false,
    posts: posts(21),
    events: [],
    promoted: [],
  });
  assert.deepEqual(kinds(slots), ["masonry"], "one uninterrupted run");
});

test("a Google no-fill does not advance the next ad's turn", () => {
  // The builder emits opportunities; a slot that could not be filled is simply
  // not emitted, so the following boundary keeps its own identity.
  const { slots, nextCursor } = buildFeedSlots({
    ...base,
    posts: posts(14),
    events: events(1),
  });
  assert.deepEqual(kinds(slots), ["masonry", "organic_event", "masonry", "google_ad"]);
  assert.equal(nextCursor.boundariesCrossed, 2);
});

test("the web rail halves the in-feed cadence rather than doubling the Google surfaces", () => {
  const withRail = buildFeedSlots({
    ...base,
    posts: posts(56),
    events: events(8),
    railVisible: true,
  });
  const withoutRail = buildFeedSlots({
    ...base,
    posts: posts(56),
    events: events(8),
    railVisible: false,
  });
  const ads = (r: typeof withRail) =>
    r.slots.filter((s) => s.type === "google_ad").length;
  assert.equal(ads(withoutRail), 4);
  assert.equal(ads(withRail), 2, "every second Google slot only");
  // The slots the rail gave up became unsponsored events, not boosts.
  assert.equal(
    withRail.slots.filter((s) => s.type === "promoted_event").length,
    0,
  );
});

test("an empty cursor and no cursor behave identically", () => {
  const a = buildFeedSlots({ ...base, posts: posts(14), events: events(2) });
  const b = buildFeedSlots({
    ...base,
    posts: posts(14),
    events: events(2),
    cursor: EMPTY_FEED_CURSOR,
  });
  assert.deepEqual(kinds(a.slots), kinds(b.slots));
});

type EditorialFixturePost = {
  id: string;
  author: {
    id: string;
    accountKind?: string;
    editorial?: { channel?: string; zodiacSign?: string };
  };
};

const memberPost = (id: string): EditorialFixturePost => ({
  id,
  author: { id: `member-${id}`, accountKind: "member" },
});
const editorialPost = (
  id: string,
  options: { authorId?: string; channel?: string; zodiacSign?: string } = {},
): EditorialFixturePost => ({
  id,
  author: {
    id: options.authorId ?? `editorial-${id}`,
    accountKind: "editorial",
    ...(options.channel || options.zodiacSign
      ? {
          editorial: {
            ...(options.channel ? { channel: options.channel } : {}),
            ...(options.zodiacSign ? { zodiacSign: options.zodiacSign } : {}),
          },
        }
      : {}),
  },
});
const memberFixtures = (n: number, o = 0): EditorialFixturePost[] =>
  Array.from({ length: n }, (_, i) => memberPost(`m${i + o}`));
const masonryPosts = (slots: FeedSlot<EditorialFixturePost, E>[]) =>
  slots.flatMap((slot) => (slot.type === "masonry" ? slot.posts : []));
type FlattenedFixtureEntry =
  | { type: "post"; post: EditorialFixturePost }
  | {
      type: "filler";
      slotType: Exclude<FeedSlot<EditorialFixturePost, E>["type"], "masonry">;
      slot: FeedSlot<EditorialFixturePost, E>;
    };
const flattenedEntries = (
  slots: FeedSlot<EditorialFixturePost, E>[],
): FlattenedFixtureEntry[] => {
  const out: FlattenedFixtureEntry[] = [];
  for (const slot of slots) {
    if (slot.type === "masonry") {
      for (const post of slot.posts) out.push({ type: "post", post });
    } else {
      out.push({ type: "filler", slotType: slot.type, slot });
    }
  }
  return out;
};

test("editorial density is balanced to one per eight ordinary positions without changing member rank", () => {
  const input = [
    editorialPost("e0"),
    editorialPost("e1"),
    editorialPost("e2"),
    ...memberFixtures(24),
  ];
  const { slots } = buildFeedSlots<EditorialFixturePost, E>({
    ...base,
    posts: input,
    events: events(4),
  });
  const output = masonryPosts(slots);
  const editorialPositions = output
    .map((post, index) => ({ post, index }))
    .filter(({ post }) => post.author.accountKind === "editorial")
    .map(({ index }) => index);

  assert.equal(output.length, input.length, "enough members let delayed editorial posts remain in the load");
  assert.deepEqual(editorialPositions, [0, 8, 16]);
  assert.deepEqual(
    output.filter((post) => post.author.accountKind !== "editorial").map((post) => post.id),
    memberFixtures(24).map((post) => post.id),
    "member post rank is unchanged",
  );
});

test("adjacent input editorial posts are not made adjacent when there is no room", () => {
  const { slots } = buildFeedSlots<EditorialFixturePost, E>({
    ...base,
    posts: [editorialPost("e0"), editorialPost("e1"), memberPost("m0")],
    events: [],
    googleSlotsAllowed: false,
  });
  assert.deepEqual(masonryPosts(slots).map((post) => post.id), ["e0", "m0"]);
});

test("event and ad filler positions keep the existing cadence around balanced editorial posts", () => {
  const input = [
    editorialPost("e0"),
    editorialPost("e1"),
    editorialPost("e2"),
    ...memberFixtures(24),
  ];
  const { slots } = buildFeedSlots<EditorialFixturePost, E>({
    ...base,
    posts: input,
    events: events(4),
  });
  const entries = flattenedEntries(slots);
  const fillers = entries
    .map((entry, index) => ({ entry, index }))
    .filter(({ entry }) => entry.type === "filler");

  assert.deepEqual(
    fillers.map(({ index }) => index),
    [7, 15, 23],
  );
  assert.deepEqual(
    fillers.map(({ entry }) => entry.type === "filler" ? entry.slotType : "post"),
    ["organic_event", "google_ad", "organic_event"],
  );
  assert.equal(
    fillers.every(({ entry }) => entry.type === "filler"),
    true,
    "editorial posts remain masonry posts and never occupy filler slots",
  );
});

test("a muted editorial author is removed entirely while member posts remain", () => {
  const { slots } = buildFeedSlots<EditorialFixturePost, E>({
    ...base,
    posts: [
      editorialPost("e0", { authorId: "ed-1" }),
      memberPost("m0"),
      editorialPost("e1", { authorId: "ed-1" }),
      memberPost("m1"),
    ],
    events: [],
    googleSlotsAllowed: false,
    mutedEditorialAuthorIds: ["ed-1"],
  });
  assert.deepEqual(masonryPosts(slots).map((post) => post.id), ["m0", "m1"]);
});

test("Home releases every Cosmic post through editorial spacing", () => {
  const input = [
    editorialPost("culture", { channel: "culture" }),
    editorialPost("cosmic-taurus", { channel: "cosmic", zodiacSign: "taurus" }),
    editorialPost("cosmic-leo", { channel: "cosmic", zodiacSign: "leo" }),
    ...memberFixtures(24),
  ];
  const { slots } = buildFeedSlots<EditorialFixturePost, E>({
    ...base,
    posts: input,
    events: [],
    googleSlotsAllowed: false,
    memberZodiacSign: "leo",
  });
  const ids = masonryPosts(slots).map((post) => post.id);

  assert.equal(ids.includes("cosmic-leo"), true);
  assert.equal(ids.includes("cosmic-taurus"), true);
  assert.equal(ids.filter((id) => id.startsWith("cosmic-")).length, 2);
  assert.equal(ids.includes("culture"), true);
});

test("editorial spacing survives cursor pagination", () => {
  const page1 = buildFeedSlots<EditorialFixturePost, E>({
    ...base,
    posts: [...memberFixtures(7), editorialPost("e0")],
    events: [],
    googleSlotsAllowed: false,
  });
  assert.equal(page1.nextCursor.lastEditorialPostPosition, 7);

  const page2 = buildFeedSlots<EditorialFixturePost, E>({
    ...base,
    posts: [editorialPost("e1"), ...memberFixtures(7, 7)],
    events: [],
    googleSlotsAllowed: false,
    cursor: page1.nextCursor,
  });
  const output = masonryPosts(page2.slots);
  assert.equal(output.some((post) => post.id === "e1"), true);
  assert.equal(
    page2.nextCursor.lastEditorialPostPosition! - page1.nextCursor.lastEditorialPostPosition!,
    8,
  );
});

test("Spicy Home renders ranked organic events with zero or few posts", () => {
  for (const count of [0, 1, 6, 7, 14]) {
    const upcoming = events(3);
    const { slots, nextCursor } = buildFeedSlots({
      ...base,
      googleSlotsAllowed: false,
      includeRemainingOrganicEvents: true,
      posts: posts(count),
      events: [...upcoming, upcoming[0]],
    });
    assert.deepEqual(slots.flatMap((slot) => slot.type === "organic_event" ? [slot.event.id] : []),
      ["e0", "e1", "e2"]);
    assert.deepEqual(nextCursor.seenEventIds, ["e0", "e1", "e2"]);
    assert.deepEqual(slots.flatMap((slot) => slot.type === "masonry" ? slot.posts : []), posts(count));
  }
});

test("only organic cards fill sparse Spicy Home; the default Sweet cadence is unchanged", () => {
  const input = { ...base, posts: posts(1), events: events(1), promoted: boosts(1) };
  assert.deepEqual(kinds(buildFeedSlots(input).slots), ["masonry"]);
  assert.deepEqual(kinds(buildFeedSlots({ ...input, includeRemainingOrganicEvents: true }).slots),
    ["masonry", "organic_event"]);
});
