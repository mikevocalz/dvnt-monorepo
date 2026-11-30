/**
 * Additive client-side preservation for editorial metadata already present in
 * the verified post response. This does not fetch, synthesize, or infer data;
 * it only stops transformPost from discarding explicit metadata keys.
 */

const POST_METADATA_KEYS = [
  "accountKind",
  "account_kind",
  "editorial",
  "metadata",
  "postMetadata",
  "post_metadata",
  "sourceMetadata",
  "source_metadata",
  "sources",
  "source",
  "igdbGame",
  "igdb_game",
  "igdb",
  "gameCard",
  "game_card",
  "game",
] as const;

const AUTHOR_METADATA_KEYS = [
  "accountKind",
  "account_kind",
  "editorial",
  "metadata",
  "sources",
  "source",
] as const;

type MetadataKey = (typeof POST_METADATA_KEYS)[number];
type AuthorMetadataKey = (typeof AUTHOR_METADATA_KEYS)[number];

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function copyDefined<Key extends string>(
  source: Record<string, unknown>,
  keys: readonly Key[],
): Partial<Record<Key, unknown>> {
  const output: Partial<Record<Key, unknown>> = {};
  for (const key of keys) {
    if (source[key] !== undefined && source[key] !== null) output[key] = source[key];
  }
  return output;
}

export interface EditorialMetadataProjection {
  post: Partial<Record<MetadataKey, unknown>>;
  author: Partial<Record<AuthorMetadataKey, unknown>>;
}

/** Copy only explicit editorial/game metadata carriers from a server-projected row. */
export function editorialMetadataProjectionFromRow(dbPost: unknown): EditorialMetadataProjection {
  const row = record(dbPost);
  if (!row) return { post: {}, author: {} };

  const post = copyDefined(row, POST_METADATA_KEYS);
  if (post.editorial === undefined && row.editorial_metadata !== undefined && row.editorial_metadata !== null) {
    post.editorial = row.editorial_metadata;
  }

  const authorRow = record(row.author);
  const author = authorRow ? copyDefined(authorRow, AUTHOR_METADATA_KEYS) : {};
  if (authorRow && author.editorial === undefined && authorRow.editorial_metadata !== undefined && authorRow.editorial_metadata !== null) {
    author.editorial = authorRow.editorial_metadata;
  }

  return { post, author };
}
