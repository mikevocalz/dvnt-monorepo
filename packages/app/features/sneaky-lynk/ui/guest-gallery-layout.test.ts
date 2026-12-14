import { test } from "node:test";
import assert from "node:assert/strict";
import { clampGalleryPage, guestGalleryPosition, roomGalleryLayout } from "./guest-gallery-layout.ts";
import { clampSize, COMPACT_CLAMP, holdsClamp, REGULAR_CLAMP } from "./tile-aspect.ts";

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
  const inset = (layout.width - 2 * layout.tileWidth - layout.gap) / 2;
  assert.deepEqual(guestGalleryPosition(0, layout), { page: 0, left: inset, top: 0 });
  assert.equal(guestGalleryPosition(2, layout).top, layout.tileHeight + layout.gap);
  assert.equal(guestGalleryPosition(4, layout).left, layout.width + inset);
  assert.equal(guestGalleryPosition(8, layout).left, layout.width * 2 + inset);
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
  const layout = roomGalleryLayout(579, 193, 29);
  assert.ok(layout.host.height > Math.floor((layout.contentHeight - layout.gap) / 2), "the focus takes more than half");
  assert.ok(layout.host.height >= 80, `focus is ${layout.host.height}px`);
  assert.ok(layout.guestHeight >= 56, `guest row is ${layout.guestHeight}px`);
  const tall = roomGalleryLayout(390, 650, 9);
  assert.ok(tall.host.height > (tall.contentHeight - tall.gap) / 2);
  assert.equal(tall.host.width, tall.host.height, "portrait group rooms give the focused face a square frame");
  assert.equal(tall.rows, 2, "the portrait focus still leaves space for both guest rows");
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

test("two guests on a phone take whichever arrangement holds the larger portrait or square picture", () => {
  // Phone stages (under 700 wide) keep guest tiles between 3:4 and 1:1, so the
  // picture is measured inside that clamp. The best arrangement depends on both
  // the stage width and the height left below the focused participant.
  for (const width of [300, 320, 390, 430]) {
    const layout = roomGalleryLayout(width, 650, 2);
    assert.equal(layout.pageCount, 1, `${width}px shows both guests`);
    assert.ok(holdsClamp({ width: layout.tileWidth, height: layout.tileHeight }, COMPACT_CLAMP), `${width}px: ${layout.tileWidth}x${layout.tileHeight} is portrait or square`);
    const area = (w: number, h: number) => { const box = clampSize(w, h, COMPACT_CLAMP); return box.width * box.height; };
    const half = (size: number) => (size - layout.gap) / 2;
    const chosen = layout.tileWidth * layout.tileHeight;
    const other = layout.columns === 1 ? area(half(width), layout.guestHeight) : area(width, half(layout.guestHeight));
    assert.ok(chosen >= other, `${width}px: ${chosen}px² picture beats ${other}px²`);
    assert.ok(layout.tileWidth >= 140, `${width}px keeps a ${layout.tileWidth}px-wide picture`);
  }
});

test("large screens keep camera tiles landscape, 4:3 to 16:9, and center the guest row within its page", () => {
  for (const width of [768, 1120, 1920]) for (const guests of [0, 1, 2, 6, 12]) {
    const layout = roomGalleryLayout(width, 640, guests);
    assert.ok(holdsClamp(layout.host, REGULAR_CLAMP), `${width}px host ${layout.host.width}x${layout.host.height}`);
    if (guests === 0) continue;
    assert.ok(holdsClamp({ width: layout.tileWidth, height: layout.tileHeight }, REGULAR_CLAMP), `${width}px, ${guests} guests: ${layout.tileWidth}x${layout.tileHeight}`);
    const first = guestGalleryPosition(0, layout);
    const last = guestGalleryPosition(layout.columns - 1, layout);
    assert.equal(first.left, layout.width - last.left - layout.tileWidth);
  }
});

test("every box the web gallery returns holds its stage's clamp, both ways", () => {
  // Phone stages: portrait or square. Tablet and desktop stages: landscape.
  for (const [width, height] of [[296, 320], [320, 480], [366, 540], [390, 650], [430, 760], [579, 193], [700, 180], [740, 650], [1024, 420], [1024, 768], [1400, 620], [1440, 900]]) {
    const clamp = width >= 700 ? REGULAR_CLAMP : COMPACT_CLAMP;
    for (const guests of [0, 1, 2, 3, 6, 7, 12, 25, 49]) {
      const layout = roomGalleryLayout(width, height, guests);
      const where = `${width}x${height}, ${guests} guests`;
      assert.ok(holdsClamp(layout.host, clamp), `${where}: host ${layout.host.width}x${layout.host.height}`);
      if (guests > 0) assert.ok(holdsClamp({ width: layout.tileWidth, height: layout.tileHeight }, clamp), `${where}: guest ${layout.tileWidth}x${layout.tileHeight}`);
      assert.ok(layout.host.height <= layout.contentHeight && layout.host.width <= layout.width, `${where}: host fits`);
      assert.ok(layout.tileWidth <= layout.width && layout.guestTop + layout.rows * layout.tileHeight + (layout.rows - 1) * layout.gap <= layout.contentHeight || guests === 0, `${where}: guests fit`);
    }
  }
});

test("a phone gallery never draws a landscape guest tile; a desktop gallery never draws a portrait one", () => {
  const phone = roomGalleryLayout(390, 650, 6);
  assert.ok(phone.tileHeight >= phone.tileWidth, `phone guest ${phone.tileWidth}x${phone.tileHeight}`);
  const desktop = roomGalleryLayout(1440, 760, 6);
  assert.ok(desktop.tileWidth > desktop.tileHeight, `desktop guest ${desktop.tileWidth}x${desktop.tileHeight}`);
});
