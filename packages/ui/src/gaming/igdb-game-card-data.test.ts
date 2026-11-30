import { test } from "node:test";
import assert from "node:assert/strict";

import {
  deriveIgdbGameCardData,
  igdbMediaForDisplay,
  igdbReleaseCountdownAt,
} from "./igdb-game-card-data.ts";

test("derives a card from AI Studio snake-case IGDB draft metadata", () => {
  const post = {
    id: "10",
    metadata: {
      source: "igdb",
      igdb_game_id: 42,
      igdb_game_name: "Zelda Example",
      igdb_game_url: "https://www.igdb.com/games/zelda-example",
      summary: "A concise game summary",
      releaseDate: "2026-12-05T00:00:00.000Z",
      platforms: ["Switch"],
      genres: ["Adventure"],
      media_rights_confirmed: true,
      cover: { kind: "cover", url: "https://images.igdb.com/igdb/image/upload/t_cover_big/cover.jpg", width: 264, height: 352 },
      igdb_media: [
        { kind: "cover", url: "https://images.igdb.com/igdb/image/upload/t_cover_big/cover.jpg" },
        { kind: "screenshot", url: "https://images.igdb.com/igdb/image/upload/t_screenshot_big/shot.jpg" },
      ],
    },
  };

  const card = deriveIgdbGameCardData(post);
  assert.ok(card);
  assert.equal(card.title, "Zelda Example");
  assert.equal(card.igdbId, 42);
  assert.equal(card.platforms?.[0], "Switch");
  assert.equal(card.genres?.[0], "Adventure");
  assert.equal(card.mediaRightsConfirmed, true);
  assert.equal(igdbMediaForDisplay(card).cover?.url.includes("cover.jpg"), true);
  assert.equal(igdbMediaForDisplay(card).screenshots.length, 1);
  assert.equal(card.attribution.text, "Game data provided by IGDB");
  assert.equal(card.attribution.linkText, "View on IGDB.com");
});

test("rejects non-IGDB metadata instead of guessing from arbitrary posts", () => {
  assert.equal(deriveIgdbGameCardData({ metadata: { source: "nasa", title: "Moon" } }), null);
  assert.equal(deriveIgdbGameCardData({ caption: "Zelda releases soon" }), null);
});

test("media stays hidden without an explicit asset display decision", () => {
  const card = deriveIgdbGameCardData({
    metadata: {
      source: "igdb",
      igdb_game_id: 42,
      igdb_game_name: "Zelda Example",
      igdb_game_url: "https://www.igdb.com/games/zelda-example",
      cover: { url: "https://images.igdb.com/igdb/image/upload/t_cover_big/cover.jpg" },
    },
  });
  assert.ok(card);
  assert.equal(igdbMediaForDisplay(card).cover, undefined);
  assert.equal(igdbMediaForDisplay(card).screenshots.length, 0);
});



test("rejects generic ids and non-game IGDB urls as identity evidence", () => {
  assert.equal(deriveIgdbGameCardData({ metadata: { title: "Not a game", id: 42 } }), null);
  assert.equal(deriveIgdbGameCardData({ metadata: { title: "Not a game", url: "https://www.igdb.com/categories/example" } }), null);
  assert.equal(deriveIgdbGameCardData({ metadata: { title: "Not a game", slug: "example" } }), null);
});

test("does not confuse post publication time with game release time", () => {
  const card = deriveIgdbGameCardData({
    metadata: {
      source: "igdb",
      igdb_game_id: 42,
      igdb_game_name: "Zelda Example",
      igdb_game_url: "https://www.igdb.com/games/zelda-example",
      publishedAt: "2026-12-01T00:00:00.000Z",
    },
  });
  assert.ok(card);
  assert.equal(card.releaseDate, undefined);
});

test("release countdown is deterministic for upcoming and released dates", () => {
  const now = Date.parse("2026-12-01T12:00:00Z");
  const upcoming = igdbReleaseCountdownAt("2026-12-02T13:30:00Z", now);
  assert.equal(upcoming?.status, "upcoming");
  assert.equal(upcoming?.text, "Releases in 1d 1h");
  const released = igdbReleaseCountdownAt("2026-11-30T00:00:00Z", now);
  assert.equal(released?.status, "released");
});
