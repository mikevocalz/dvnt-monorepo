import { boundedText, isUuid, optionalBoundedText } from './validation.ts'

export type IgdbGameSummary = {
  key: string
  igdbId: number | null
  rowId: string | null
  slug: string | null
  name: string
  summary: string | null
  storyline: string | null
  url: string | null
  firstReleaseAt: string | null
  rating: number | null
  ratingCount: number | null
  popularity: number | null
  lastSyncedAt: string | null
  coverUrl: string | null
  platforms: string[]
  genres: string[]
  rawPayload: Record<string, unknown>
}

export type IgdbMediaAsset = {
  key: string
  kind: 'cover' | 'screenshot' | 'artwork'
  igdbId: number | null
  gameKey: string | null
  url: string
  width: number | null
  height: number | null
}

export type IgdbRelease = {
  key: string
  gameKey: string | null
  gameName: string | null
  platformId: number | null
  platformName: string | null
  releaseAt: string | null
  human: string | null
}

export type IgdbGameDetail = IgdbGameSummary & {
  media: IgdbMediaAsset[]
  releases: IgdbRelease[]
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

function textValue(...values: unknown[]): string | null {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value.trim()
    if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  }
  return null
}

function numberValue(...values: unknown[]): number | null {
  for (const value of values) {
    if (typeof value === 'number' && Number.isFinite(value)) return value
    if (typeof value === 'string' && value.trim()) {
      const parsed = Number(value)
      if (Number.isFinite(parsed)) return parsed
    }
  }
  return null
}

export function normalizeIgdbDateValue(value: unknown): string | null {
  if (value == null || value === '') return null
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString()
  const numeric = numberValue(value)
  if (numeric != null && numeric > 0) {
    const milliseconds = numeric > 1_000_000_000_000 ? numeric : numeric * 1000
    const date = new Date(milliseconds)
    return Number.isNaN(date.getTime()) ? null : date.toISOString()
  }
  if (typeof value === 'string') {
    const date = new Date(value)
    return Number.isNaN(date.getTime()) ? null : date.toISOString()
  }
  return null
}

export function igdbImageSizeForKind(kind: IgdbMediaAsset['kind'] | 'cover'): string {
  return kind === 'cover' ? 't_cover_big_2x' : 't_1080p'
}

export function upgradeIgdbImageUrl(url: string, kind: IgdbMediaAsset['kind'] | 'cover'): string {
  const size = igdbImageSizeForKind(kind)
  return url.replace(/(\/igdb\/image\/upload\/)t_[^/]+(\/)/i, `$1${size}$2`)
}

export function normalizeIgdbMediaUrl(urlValue: unknown, imageIdValue?: unknown, kind: IgdbMediaAsset['kind'] | 'cover' = 'cover'): string | null {
  const url = textValue(urlValue)
  if (url) {
    const normalized = url.startsWith('//') ? `https:${url}` : url
    if (/^https:\/\//i.test(normalized)) return upgradeIgdbImageUrl(normalized, kind)
    return null
  }
  const imageId = textValue(imageIdValue)
  if (!imageId || !/^[a-zA-Z0-9_-]{3,120}$/.test(imageId)) return null
  return `https://images.igdb.com/igdb/image/upload/${igdbImageSizeForKind(kind)}/${imageId}.jpg`
}

function stableKeyFragment(value: string): string {
  let hash = 5381
  for (let index = 0; index < value.length; index += 1) {
    hash = ((hash << 5) + hash + value.charCodeAt(index)) >>> 0
  }
  return hash.toString(36)
}

function referenceId(value: unknown): number | null {
  if (typeof value === 'number' || typeof value === 'string') return numberValue(value)
  const record = asRecord(value)
  return numberValue(record.id, record.igdb_id)
}

function referenceIds(value: unknown): number[] {
  if (!Array.isArray(value)) return []
  return value.map(referenceId).filter((id): id is number => id != null)
}

function referenceNames(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value
    .map((item) => textValue(asRecord(item).name, typeof item === 'string' ? item : null))
    .filter((name): name is string => Boolean(name))
}

function rawPayloadOf(record: Record<string, unknown>): Record<string, unknown> {
  return asRecord(record.raw_payload ?? record.raw ?? record.payload)
}

function gameKeyFromParts(igdbId: number | null, rowId: string | null, slug: string | null): string | null {
  if (igdbId != null) return `igdb:${Math.trunc(igdbId)}`
  if (rowId) return `row:${rowId}`
  if (slug) return `slug:${slug}`
  return null
}

export function gameKeyForIgdbId(value: unknown): string | null {
  const id = numberValue(value)
  return id == null ? null : `igdb:${Math.trunc(id)}`
}

export function normalizeIgdbGame(row: unknown): IgdbGameSummary | null {
  const record = asRecord(row)
  const raw = rawPayloadOf(record)
  const igdbId = numberValue(record.igdb_id, record.igdbId, record.id, raw.id)
  const rowId = textValue(typeof record.id === 'string' ? record.id : null)
  const slug = textValue(record.slug, raw.slug)
  const name = textValue(record.name, record.title, raw.name, raw.title)
  const key = gameKeyFromParts(igdbId, rowId, slug)
  if (!key || !name) return null
  const platformNames = referenceNames(raw.platforms ?? record.platforms)
  const genreNames = referenceNames(raw.genres ?? record.genres)
  const firstReleaseAt = normalizeIgdbDateValue(
    record.first_release_at ?? record.firstReleaseAt ?? record.release_at ?? raw.first_release_at ?? raw.first_release_date,
  )
  return {
    key,
    igdbId: igdbId == null ? null : Math.trunc(igdbId),
    rowId,
    slug,
    name,
    summary: textValue(record.summary, raw.summary),
    storyline: textValue(record.storyline, raw.storyline),
    url: textValue(record.url, raw.url),
    firstReleaseAt,
    rating: numberValue(record.total_rating, record.rating, raw.total_rating, raw.rating),
    ratingCount: numberValue(record.total_rating_count, record.rating_count, raw.total_rating_count, raw.rating_count),
    popularity: numberValue(record.popularity, raw.popularity),
    lastSyncedAt: normalizeIgdbDateValue(record.last_synced_at ?? record.synced_at ?? record.updated_at),
    coverUrl: normalizeIgdbMediaUrl(record.cover_url, record.cover_image_id),
    platforms: platformNames,
    genres: genreNames,
    rawPayload: raw,
  }
}

export function normalizeIgdbMedia(row: unknown, kind: IgdbMediaAsset['kind']): IgdbMediaAsset | null {
  const record = asRecord(row)
  const raw = rawPayloadOf(record)
  const igdbId = numberValue(record.igdb_id, record.id, raw.id)
  const imageId = textValue(record.image_id, raw.image_id)
  const url = normalizeIgdbMediaUrl(record.url ?? record.image_url ?? raw.url, imageId, kind)
  if (!url) return null
  const gameId = numberValue(record.game_id, record.igdb_game_id, raw.game instanceof Object ? asRecord(raw.game).id : raw.game)
  const keyId = igdbId != null ? String(Math.trunc(igdbId)) : textValue(imageId, url ? stableKeyFragment(url) : null)
  if (!keyId) return null
  return {
    key: `${kind}:${keyId}`,
    kind,
    igdbId: igdbId == null ? null : Math.trunc(igdbId),
    gameKey: gameKeyForIgdbId(gameId),
    url,
    width: numberValue(record.width, raw.width),
    height: numberValue(record.height, raw.height),
  }
}

export function normalizeIgdbRelease(row: unknown): IgdbRelease | null {
  const record = asRecord(row)
  const raw = rawPayloadOf(record)
  const igdbId = numberValue(record.igdb_id, record.id, raw.id)
  const releaseAt = normalizeIgdbDateValue(record.release_at ?? record.release_date ?? record.date ?? raw.date ?? raw.release_date)
  const human = textValue(record.human, raw.human)
  if (!releaseAt && !human) return null
  const gameId = numberValue(record.game_id, record.igdb_game_id, raw.game instanceof Object ? asRecord(raw.game).id : raw.game)
  const platformId = numberValue(record.platform_id, raw.platform instanceof Object ? asRecord(raw.platform).id : raw.platform)
  return {
    key: igdbId != null ? `release:${Math.trunc(igdbId)}` : `release:${gameId ?? 'unknown'}:${releaseAt ?? human}`,
    gameKey: gameKeyForIgdbId(gameId),
    gameName: null,
    platformId: platformId == null ? null : Math.trunc(platformId),
    platformName: textValue(record.platform_name, raw.platform instanceof Object ? asRecord(raw.platform).name : null),
    releaseAt,
    human,
  }
}

export function extractReferenceIds(record: Record<string, unknown>, key: 'platforms' | 'genres'): number[] {
  const raw = rawPayloadOf(record)
  return referenceIds(raw[key] ?? record[key])
}

function formatReleaseFact(iso: string | null): string | null {
  if (!iso) return null
  return `First release date: ${iso.slice(0, 10)}`
}

export function captionSeedForGame(game: Pick<IgdbGameSummary, 'name' | 'firstReleaseAt' | 'genres' | 'platforms'>): string {
  const facts = [
    formatReleaseFact(game.firstReleaseAt),
    game.genres.length > 0 ? `Genres: ${game.genres.slice(0, 3).join(', ')}` : null,
    game.platforms.length > 0 ? `Platforms: ${game.platforms.slice(0, 4).join(', ')}` : null,
  ].filter((fact): fact is string => Boolean(fact))
  if (facts.length === 0) return `${game.name}.`
  return `${game.name}. ${facts.join('. ')}.`
}

export const IGDB_ATTRIBUTION_TEXT = 'Game data provided by IGDB'
export const IGDB_MEDIA_RIGHTS_TEXT = 'Artwork display is authorized for integration use, but artwork and game assets remain subject to third-party intellectual property rights. Selection here does not represent a finalized data partnership or a broader media license.'


export type IgdbSyncMode = 'priority' | 'incremental' | 'full'

export function buildIgdbSyncRequestBody(mode: IgdbSyncMode): Record<string, unknown> {
  if (mode === 'priority') {
    return {
      action: 'sync-editorial-priority',
      limit: 25,
      triggered_by: 'ai-studio',
    }
  }
  return {
    action: 'sync-catalog',
    mode,
    max_pages: 1,
    triggered_by: 'ai-studio',
  }
}

export type IgdbDraftInput = {
  accountId: string
  gameKey: string
  title: string
  caption: string
  summary: string
  publishAtLocal: string
  sensitive: boolean
  mediaKeys: string[]
  mediaRightsConfirmed: boolean
}

export function validateIgdbDraftInput(input: Record<string, unknown>): IgdbDraftInput | { error: string } {
  if (!isUuid(input.accountId)) return { error: 'invalid_account' }
  const gameKey = boundedText(input.gameKey, 3, 140)
  if (!gameKey || !/^(igdb|row|slug):[a-zA-Z0-9:_@./-]+$/.test(gameKey)) return { error: 'invalid_game' }
  const title = boundedText(input.title, 3, 180)
  if (!title) return { error: 'invalid_title' }
  const caption = boundedText(input.caption, 12, 6000)
  if (!caption) return { error: 'invalid_caption' }
  const summary = optionalBoundedText(input.summary, 500)
  if (summary == null) return { error: 'invalid_summary' }
  const publishAtLocal = optionalBoundedText(input.publishAtLocal, 32)
  if (publishAtLocal == null) return { error: 'invalid_publish_at' }
  const rawMediaKeys = Array.isArray(input.mediaKeys) ? input.mediaKeys : []
  if (rawMediaKeys.length > 6) return { error: 'too_many_media' }
  const mediaKeys: string[] = []
  for (const item of rawMediaKeys) {
    const key = boundedText(item, 5, 180)
    if (!key || !/^(cover|screenshot|artwork):[a-zA-Z0-9:._~+/-]+$/.test(key)) return { error: 'invalid_media' }
    if (!mediaKeys.includes(key)) mediaKeys.push(key)
  }
  const mediaRightsConfirmed = input.mediaRightsConfirmed === true
  if (mediaKeys.length > 0 && !mediaRightsConfirmed) return { error: 'media_rights_confirmation_required' }
  return {
    accountId: input.accountId,
    gameKey,
    title,
    caption,
    summary,
    publishAtLocal,
    sensitive: input.sensitive === true,
    mediaKeys,
    mediaRightsConfirmed,
  }
}

export function buildIgdbDraftBody(caption: string, game: Pick<IgdbGameSummary, 'name' | 'url'>): string {
  const sourceLine = game.url
    ? `${IGDB_ATTRIBUTION_TEXT}. Source: ${game.url}`
    : `${IGDB_ATTRIBUTION_TEXT}.`
  return `${caption.trim()}\n\n${sourceLine}`.slice(0, 8000)
}

export function buildIgdbDraftMetadata(game: IgdbGameSummary, media: IgdbMediaAsset[], mediaRightsConfirmed = false): Record<string, unknown> {
  const selectedMedia = media.map((asset) => ({
    key: asset.key,
    kind: asset.kind,
    igdb_id: asset.igdbId,
    url: asset.url,
    width: asset.width,
    height: asset.height,
  }))
  const cover = selectedMedia.find((asset) => asset.kind === 'cover')
  const screenshots = selectedMedia.filter((asset) => asset.kind === 'screenshot' || asset.kind === 'artwork')
  return {
    source: 'igdb',
    provider: 'igdb',
    igdb_game_key: game.key,
    igdb_game_id: game.igdbId,
    igdb_game_name: game.name,
    igdb_game_url: game.url,
    igdb_game_slug: game.slug,
    title: game.name,
    summary: game.summary,
    releaseDate: game.firstReleaseAt,
    platforms: game.platforms,
    genres: game.genres,
    cover,
    screenshots,
    igdb_media: selectedMedia,
    media_rights_confirmed: mediaRightsConfirmed === true && selectedMedia.length > 0,
    attribution: IGDB_ATTRIBUTION_TEXT,
    media_rights_note: 'Integration display only. Third-party intellectual property review remains required before publication.',
  }
}

const SENSITIVE_METADATA_KEY_RE = /(secret|token|password|authorization|api[-_]?key|private[-_]?key|system[-_]?prompt)/i

export function validateStudioMetadata(value: unknown, depth = 0): boolean {
  if (depth > 6) return false
  if (value == null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return true
  if (Array.isArray(value)) return value.length <= 40 && value.every((item) => validateStudioMetadata(item, depth + 1))
  if (typeof value !== 'object') return false
  const entries = Object.entries(value as Record<string, unknown>)
  if (entries.length > 80) return false
  return entries.every(([key, item]) => !SENSITIVE_METADATA_KEY_RE.test(key) && validateStudioMetadata(item, depth + 1))
}

export function metadataJsonWithinLimit(value: unknown, limit = 6000): boolean {
  try {
    return JSON.stringify(value).length <= limit
  } catch {
    return false
  }
}
