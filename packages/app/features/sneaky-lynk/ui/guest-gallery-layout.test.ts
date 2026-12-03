import { test } from "node:test";
import assert from "node:assert/strict";
import { clampGalleryPage, guestGalleryPosition, roomGalleryLayout } from "./guest-gallery-layout.ts";

test("two people stack with equal-height videos on phones, tablets, and desktop", () => {
  for (const [width, height] of [[296, 320], [366, 540], [740, 650], [1024, 420], [1400, 620], [700, 150]]) {
    const layout = roomGalleryLayout(width, height, 1);
    assert.ok(layout.guestTop >= layout.host.height + layout.gap);
    assert.ok(Math.abs(layout.host.height - layout.tileHeight) <= 1);
    assert.equal(layout.columns, 1);
    assert.equal(layout.rows, 1);
    assert.equal(layout.pageCount, 1);
    assert.ok(layout.guestTop + layout.guestHeight <= height);
    assert.ok(layout.host.width <= width);
    assert.ok(layout.tileWidth <= width);
  }
});

test("additional guests form horizontal pages of rows, not a vertical feed or single strip", () => {
  const layout = roomGalleryLayout(390, 650, 9);
  assert.equal(layout.columns, 2);
  assert.equal(layout.rows, 2);
  assert.equal(layout.pageSize, 4);
  assert.equal(layout.pageCount, 3);
  assert.deepEqual(guestGalleryPosition(0, layout), { page: 0, left: 0, top: 0 });
  assert.equal(guestGalleryPosition(2, layout).top, layout.tileHeight + layout.gap);
  assert.equal(guestGalleryPosition(4, layout).left, layout.width);
  assert.equal(guestGalleryPosition(8, layout).left, layout.width * 2);
});

test("short landscape rooms keep the host above a one-row guest page", () => {
  const layout = roomGalleryLayout(700, 180, 9);
  assert.equal(layout.columns, 4);
  assert.equal(layout.rows, 1);
  assert.equal(layout.pageCount, 3);
  assert.ok(layout.guestTop > 0);
  assert.ok(layout.contentHeight + layout.footerHeight <= 180);
});

test("a short group stage grows the focus past an even split and keeps a guest row", () => {
  const layout = roomGalleryLayout(579, 210, 29);
  assert.ok(layout.host.height > Math.floor((layout.contentHeight - layout.gap) / 2), "the focus takes more than half");
  assert.ok(layout.host.height >= 80, `focus is ${layout.host.height}px`);
  assert.ok(layout.guestHeight >= 64, `guest row is ${layout.guestHeight}px`);
  const tall = roomGalleryLayout(390, 650, 9);
  assert.equal(tall.host.height, Math.floor((tall.contentHeight - tall.gap) / 2), "a tall stage keeps the even split");
});

test("join and leave transitions preserve the host region and clamp departed pages", () => {
  const duo = roomGalleryLayout(390, 650, 1);
  const joined = roomGalleryLayout(390, 650, 5);
  const left = roomGalleryLayout(390, 650, 2);
  assert.equal(duo.pageCount, 1);
  assert.equal(joined.pageCount, 2);
  assert.equal(left.pageCount, 1);
  assert.equal(clampGalleryPage(1, left.pageCount), 0);
  assert.equal(clampGalleryPage(0, joined.pageCount), 0);
  assert.deepEqual(joined.host, left.host, "guest changes do not resize the group host");
});

test("all pages fit within measured usable space, including narrow and tiny layouts", () => {
  for (const width of [0, 120, 260, 320, 768, 1440]) {
    for (const height of [0, 30, 180, 400, 900]) {
      for (const count of [0, 1, 2, 5, 20]) {
        const layout = roomGalleryLayout(width, height, count);
        assert.ok(layout.width <= width);
        assert.ok(layout.host.height + layout.gap + layout.guestHeight <= height);
        assert.ok(layout.contentHeight + layout.footerHeight <= height);
        assert.ok(layout.tileHeight >= 0 && layout.tileWidth >= 0);
        for (let i = 0; i < count; i++) {
          const box = guestGalleryPosition(i, layout);
          assert.ok(box.left >= box.page * layout.width);
          assert.ok(box.left + layout.tileWidth <= (box.page + 1) * layout.width);
          assert.ok(box.top + layout.tileHeight <= layout.guestHeight);
        }
      }
    }
  }
});

test("missing or invalid measurements never produce invalid CSS dimensions", () => {
  for (const value of [NaN, Infinity, -Infinity, -1]) {
    const layout = roomGalleryLayout(value, value, value);
    assert.equal(layout.width, 0);
    assert.equal(layout.contentHeight, 0);
    assert.equal(layout.pageCount, 1);
    assert.ok(Object.values(layout.host).every(Number.isFinite));
    assert.equal(clampGalleryPage(-1, 1), 0);
  }
});

test("a host and six guests share one page from tablet width up", () => {
  for (const [width, height] of [[768, 900], [1024, 700], [1280, 720], [1440, 800], [1920, 960]]) {
    const layout = roomGalleryLayout(width, height, 6);
    assert.equal(layout.pageCount, 1, `${width}x${height}`);
    assert.deepEqual([layout.columns, layout.rows], [3, 2], "six guests read as 3 + 3");
    assert.ok(layout.tileWidth >= 140 && layout.tileHeight >= 140, `${width}x${height} tiles stay face-sized`);
    assert.ok(layout.width <= 1280, "ultrawide stages stay bounded");
  }
});

test("a phone pages six guests two-by-two and never drops one", () => {
  const layout = roomGalleryLayout(390, 650, 6);
  assert.deepEqual([layout.columns, layout.rows, layout.pageCount], [2, 2, 2]);
  const slots = Array.from({ length: 6 }, (_, index) => guestGalleryPosition(index, layout));
  assert.equal(new Set(slots.map((slot) => `${slot.left}:${slot.top}`)).size, 6, "no two guests overlap");
  assert.deepEqual(slots.map((slot) => slot.page), [0, 0, 0, 0, 1, 1]);
});

test("guest tiles never shrink below a readable width when more people join", () => {
  for (const width of [320, 390, 768, 1024, 1440]) {
    for (const count of [2, 3, 6, 7, 12, 30, 200]) {
      const layout = roomGalleryLayout(width, 800, count);
      assert.ok(layout.tileWidth >= 140, `${width}px, ${count} guests: ${layout.tileWidth}px tiles`);
      assert.ok(layout.pageSize * layout.pageCount >= count);
    }
  }
});

test("two guests on a phone take whichever arrangement holds the larger 4:3 picture in a full-bleed tile", () => {
  // Stacked full-width tiles hold a 194px-wide picture. Side by side only
  // beats that once each half of the stage is wider than 194px.
  const expected: Array<[number, "stacked" | "side by side"]> = [
    [300, "stacked"], [320, "stacked"], [390, "stacked"], [430, "side by side"],
  ];
  for (const [width, arrangement] of expected) {
    const layout = roomGalleryLayout(width, 650, 2);
    const grid = arrangement === "stacked" ? [1, 2, 1] : [2, 1, 1];
    assert.deepEqual([layout.columns, layout.rows, layout.pageCount], grid, `${width}px is ${arrangement}`);
    const picture = (tileWidth: number, tileHeight: number) => Math.min(tileWidth, tileHeight * 4 / 3);
    const half = (size: number) => (size - layout.gap) / 2;
    const chosen = picture(layout.tileWidth, layout.tileHeight);
    const other = arrangement === "stacked"
      ? picture(half(width), layout.guestHeight)
      : picture(width, half(layout.guestHeight));
    assert.ok(chosen >= Math.floor(other), `${width}px: ${chosen}px picture beats ${other}px`);
    assert.ok(chosen >= 190, `${width}px keeps a ${chosen}px-wide picture`);
  }
});
