import { assertEquals } from "jsr:@std/assert";
import { attachEditorialPostMetadata, publicEditorialPostMetadata } from "./editorial-post-projection.ts";

Deno.test("public editorial projection whitelists IGDB provenance and drops internal metadata", () => {
  const projected = publicEditorialPostMetadata({
    sign: "scorpio",
    kind: "editorial",
    metadata: {
      source: "igdb",
      igdb_game_id: 1942,
      igdb_game_name: "The Witcher 3: Wild Hunt",
      igdb_game_url: "https://www.igdb.com/games/the-witcher-3-wild-hunt",
      generationId: "internal-generation-id",
      systemPrompt: "internal prompt",
      model: "internal model",
    },
  }, { slug: "multiverse-rewind", handle: "@multiverserewind" });
  assertEquals(projected.accountKind, "editorial");
  assertEquals((projected.igdbGame as Record<string, unknown>).title, "The Witcher 3: Wild Hunt");
  assertEquals((projected.igdbGame as Record<string, unknown>).igdbId, 1942);
  assertEquals(JSON.stringify(projected).includes("internal"), false);
  assertEquals(JSON.stringify(projected).includes("systemPrompt"), false);
});

Deno.test("attachment preserves ordinary posts and adds safe editorial data only to published editorial posts", async () => {
  const db = {
    from(table: string) {
      if (table === "editorial_content") {
        return {
          select() {
            return {
              async in() {
                return {
                  data: [{
                    id: "content-1",
                    account_id: "account-1",
                    sign: "scorpio",
                    kind: "editorial",
                    published_post_id: 10,
                    metadata: {
                      sourceReferences: [{ igdbGame: { kind: "igdb-game", igdbId: 1942, name: "The Witcher 3", url: "https://www.igdb.com/games/the-witcher-3-wild-hunt", media: [] } }],
                      secretLikeInternalValue: "must-not-leak",
                    },
                  }],
                  error: null,
                };
              },
            };
          },
        };
      }
      if (table === "editorial_accounts") {
        return {
          select() {
            return {
              async in() {
                return { data: [{ id: "account-1", slug: "multiverse-rewind", handle: "@multiverserewind" }], error: null };
              },
            };
          },
        };
      }
      throw new Error(`unexpected table ${table}`);
    },
  };
  const [ordinary, editorial] = await attachEditorialPostMetadata(db as never, [{ id: 9 }, { id: 10 }] as never);
  assertEquals(ordinary, { id: 9 });
  assertEquals((editorial.editorial as Record<string, unknown>).accountKind, "editorial");
  assertEquals((((editorial.editorial as Record<string, unknown>).igdbGame) as Record<string, unknown>).igdbId, 1942);
  assertEquals(JSON.stringify(editorial).includes("must-not-leak"), false);
});
