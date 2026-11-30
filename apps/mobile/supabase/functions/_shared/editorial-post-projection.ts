/**
 * Public editorial metadata projection for posts published by the AI editorial
 * network. This module whitelists user-facing provenance only. Internal
 * generation, moderation, prompt, model, budget and retry metadata never cross
 * the post-read boundary.
 */

type Row = Record<string, unknown>;

function object(value: unknown): Row | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Row : null;
}

function text(value: unknown, max = 500): string | undefined {
  if (typeof value !== "string") return undefined;
  const normalized = value.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
  return normalized ? normalized.slice(0, max) : undefined;
}

function positiveInteger(value: unknown): number | undefined {
  const numeric = typeof value === "string" && /^\d+$/.test(value.trim()) ? Number(value.trim()) : value;
  return typeof numeric === "number" && Number.isSafeInteger(numeric) && numeric > 0 ? numeric : undefined;
}

function validIgdbUrl(value: unknown): string | undefined {
  const raw = text(value, 2048);
  if (!raw) return undefined;
  try {
    const url = new URL(raw);
    const host = url.hostname.toLowerCase();
    if ((host === "igdb.com" || host === "www.igdb.com") && /^\/games\/[^/?#]+/.test(url.pathname) && (url.protocol === "https:" || url.protocol === "http:")) {
      url.protocol = "https:";
      return url.toString();
    }
  } catch {
    return undefined;
  }
  return undefined;
}

function imageUrl(value: unknown): string | undefined {
  const raw = text(value, 2048);
  if (!raw) return undefined;
  const normalized = raw.startsWith("//") ? `https:${raw}` : raw;
  try {
    const url = new URL(normalized);
    return url.protocol === "https:" ? url.toString() : undefined;
  } catch {
    return undefined;
  }
}

function names(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const output: string[] = [];
  for (const entry of value) {
    const name = text(entry, 120) ?? text(object(entry)?.name, 120);
    if (name && !output.includes(name)) output.push(name);
    if (output.length >= 8) break;
  }
  return output;
}

function mediaReference(value: unknown): Row | undefined {
  const row = object(value);
  if (!row) return undefined;
  const kind = text(row.kind, 30)?.toLowerCase();
  if (!kind || !["cover", "screenshot", "artwork"].includes(kind)) return undefined;
  const url = imageUrl(row.url);
  if (!url) return undefined;
  return {
    kind,
    url,
    ...(positiveInteger(row.width) ? { width: positiveInteger(row.width) } : {}),
    ...(positiveInteger(row.height) ? { height: positiveInteger(row.height) } : {}),
  };
}

function directStudioGame(metadata: Row): Row | null {
  const title = text(metadata.igdb_game_name ?? metadata.igdbGameName ?? metadata.title, 300);
  const igdbId = positiveInteger(metadata.igdb_game_id ?? metadata.igdbGameId);
  const igdbUrl = validIgdbUrl(metadata.igdb_game_url ?? metadata.igdbGameUrl);
  if (!title || (!igdbId && !igdbUrl)) return null;
  const selected = Array.isArray(metadata.igdb_media) ? metadata.igdb_media : [];
  const directCover = mediaReference({ kind: "cover", ...(object(metadata.cover) ?? {}) });
  const mediaCover = selected.map(mediaReference).find((entry) => entry?.kind === "cover");
  const screenshots = [
    ...(Array.isArray(metadata.screenshots) ? metadata.screenshots : []),
    ...selected,
  ].map((entry) => {
    const row = object(entry);
    if (!row) return undefined;
    return mediaReference({ ...row, kind: row.kind === "artwork" ? "artwork" : "screenshot" });
  }).filter((entry): entry is Row => Boolean(entry)).slice(0, 8);
  return {
    provider: "igdb",
    title,
    name: title,
    ...(igdbId ? { igdbId } : {}),
    ...(text(metadata.igdb_game_slug ?? metadata.igdbGameSlug ?? metadata.slug, 160) ? { slug: text(metadata.igdb_game_slug ?? metadata.igdbGameSlug ?? metadata.slug, 160) } : {}),
    ...(igdbUrl ? { igdbUrl } : {}),
    ...(text(metadata.summary, 1000) ? { summary: text(metadata.summary, 1000) } : {}),
    ...(text(metadata.releaseDate ?? metadata.firstReleaseAt ?? metadata.first_release_at, 80) ? { releaseDate: text(metadata.releaseDate ?? metadata.firstReleaseAt ?? metadata.first_release_at, 80) } : {}),
    platforms: names(metadata.platforms),
    genres: names(metadata.genres),
    ...(directCover || mediaCover ? { cover: directCover ?? mediaCover } : {}),
    screenshots,
    mediaRightsConfirmed: metadata.media_rights_confirmed === true || metadata.mediaRightsConfirmed === true,
  };
}

function factsGame(value: unknown): Row | null {
  const facts = object(value);
  if (!facts || facts.kind !== "igdb-game") return null;
  const title = text(facts.name, 300);
  const igdbId = positiveInteger(facts.igdbId);
  const igdbUrl = validIgdbUrl(facts.url);
  if (!title || (!igdbId && !igdbUrl)) return null;
  const media = Array.isArray(facts.media) ? facts.media.map(mediaReference).filter((entry): entry is Row => Boolean(entry)) : [];
  return {
    provider: "igdb",
    title,
    name: title,
    ...(igdbId ? { igdbId } : {}),
    ...(text(facts.slug, 160) ? { slug: text(facts.slug, 160) } : {}),
    ...(igdbUrl ? { igdbUrl } : {}),
    ...(text(facts.firstReleaseAt, 80) ? { releaseDate: text(facts.firstReleaseAt, 80) } : {}),
    platforms: names(facts.platforms),
    genres: names(facts.genres),
    ...(media.find((entry) => entry.kind === "cover") ? { cover: media.find((entry) => entry.kind === "cover") } : {}),
    screenshots: media.filter((entry) => entry.kind === "screenshot" || entry.kind === "artwork").slice(0, 8),
    // Fact extraction alone is metadata, not an operator asset-display decision.
    mediaRightsConfirmed: false,
  };
}

function gameProjection(metadata: Row): Row | null {
  const direct = directStudioGame(metadata);
  if (direct) return direct;
  const references = Array.isArray(metadata.sourceReferences) ? metadata.sourceReferences : [];
  for (const reference of references) {
    const game = factsGame(object(reference)?.igdbGame);
    if (game) return game;
  }
  return factsGame(metadata.igdbGame);
}

function sourceProjection(metadata: Row, game: Row | null): Row | undefined {
  if (metadata.source === "igdb" || metadata.provider === "igdb" || game) {
    return {
      name: "IGDB",
      ...(validIgdbUrl(metadata.igdb_game_url ?? metadata.igdbGameUrl ?? game?.igdbUrl) ? { url: validIgdbUrl(metadata.igdb_game_url ?? metadata.igdbGameUrl ?? game?.igdbUrl) } : {}),
    };
  }
  const references = Array.isArray(metadata.sourceReferences) ? metadata.sourceReferences : [];
  const first = object(references[0]);
  const provider = text(first?.provider, 160);
  const url = text(first?.url, 2048);
  return provider ? { name: provider, ...(url ? { url } : {}) } : undefined;
}

/** Whitelisted editorial metadata safe to attach to a visible post. */
export function publicEditorialPostMetadata(content: Row, account: Row | undefined): Row {
  const metadata = object(content.metadata) ?? {};
  const game = gameProjection(metadata);
  const source = sourceProjection(metadata, game);
  return {
    accountKind: "editorial",
    channel: text(account?.slug, 120) ?? text(account?.handle, 120)?.replace(/^@/, "") ?? "editorial",
    ...(text(content.sign, 30) ? { zodiacSign: text(content.sign, 30)?.toLowerCase() } : {}),
    ...(text(content.kind, 80) ? { contentKind: text(content.kind, 80) } : {}),
    ...(source ? { source } : {}),
    ...(game ? { igdbGame: game } : {}),
  };
}

function integerPostId(value: unknown): number | null {
  const id = positiveInteger(value);
  return id && id <= 2147483647 ? id : null;
}

/**
 * Batch-load editorial provenance for visible posts and return a copy of the
 * posts with safe additive metadata. Rows without editorial publication stay
 * byte-for-byte on the existing member-post path.
 */
export async function attachEditorialPostMetadata(db: any, posts: Row[]): Promise<Row[]> {
  const ids = posts.map((post) => integerPostId(post.id)).filter((id): id is number => id !== null);
  if (ids.length === 0) return posts;

  const contentsResult = await db
    .from("editorial_content")
    .select("id, account_id, sign, kind, metadata, published_post_id")
    .in("published_post_id", ids);
  if (contentsResult.error) throw contentsResult.error;
  const contents = (contentsResult.data ?? []).filter((row: unknown) => object(row));
  if (contents.length === 0) return posts;

  const accountIds = [...new Set(contents.map((row: Row) => text(row.account_id, 80)).filter((id: string | undefined): id is string => Boolean(id)))];
  const accountsResult = accountIds.length > 0
    ? await db.from("editorial_accounts").select("id, slug, handle, display_name").in("id", accountIds)
    : { data: [], error: null };
  if (accountsResult.error) throw accountsResult.error;
  const accountsById = new Map<string, Row>();
  for (const account of accountsResult.data ?? []) {
    const row = object(account);
    const id = row ? text(row.id, 80) : undefined;
    if (row && id) accountsById.set(id, row);
  }

  const contentByPostId = new Map<number, Row>();
  for (const content of contents) {
    const row = object(content);
    const postId = row ? integerPostId(row.published_post_id) : null;
    if (row && postId) contentByPostId.set(postId, row);
  }

  return posts.map((post) => {
    const postId = integerPostId(post.id);
    const content = postId ? contentByPostId.get(postId) : undefined;
    if (!content) return post;
    const account = accountsById.get(text(content.account_id, 80) ?? "");
    return { ...post, editorial: publicEditorialPostMetadata(content, account) };
  });
}
