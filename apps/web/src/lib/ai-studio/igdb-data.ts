import 'server-only'

import { rowsResult, unavailableResult } from './budget.ts'
import { loadAccounts } from './data.ts'
import {
  extractReferenceIds,
  gameKeyForIgdbId,
  normalizeIgdbGame,
  normalizeIgdbMedia,
  normalizeIgdbRelease,
  type IgdbGameDetail,
  type IgdbGameSummary,
  type IgdbMediaAsset,
  type IgdbRelease,
} from './igdb.ts'
import { redactErrorMessage, redactSensitiveValue } from './redaction.ts'
import { studioDatabaseConfigured, studioQuery, studioTableExists } from './server.ts'
import type { DataResult, EditorialAccount, EditorialContent, EditorialJob } from './types.ts'

const IGDB_SCHEMA_TABLES = [
  'igdb_games',
  'igdb_covers',
  'igdb_screenshots',
  'igdb_artworks',
  'igdb_platforms',
  'igdb_genres',
  'igdb_release_dates',
  'igdb_sync_state',
  'igdb_endpoint_sync_state',
  'igdb_sync_runs',
  'igdb_game_platforms',
  'igdb_game_genres',
] as const

type IgdbTableName = (typeof IGDB_SCHEMA_TABLES)[number]

export type IgdbSchema =
  | { status: 'ok'; tables: Map<IgdbTableName, Set<string>> }
  | { status: 'unavailable'; reason: string }

function quoteIdentifier(identifier: string): string {
  if (!/^[a-z][a-z0-9_]*$/.test(identifier)) throw new Error('unsafe_identifier')
  return `"${identifier}"`
}

export async function loadIgdbSchema(): Promise<IgdbSchema> {
  if (!studioDatabaseConfigured()) return { status: 'unavailable', reason: 'APP_DATABASE_URL is not configured' }
  try {
    const rows = await studioQuery<{ table_name: string; column_name: string }>(
      `select table_name, column_name
         from information_schema.columns
        where table_schema = 'public'
          and table_name = any($1::text[])
        order by table_name, ordinal_position`,
      [[...IGDB_SCHEMA_TABLES]],
    )
    const tables = new Map<IgdbTableName, Set<string>>()
    for (const table of IGDB_SCHEMA_TABLES) tables.set(table, new Set())
    for (const row of rows) {
      const table = row.table_name as IgdbTableName
      if (tables.has(table)) tables.get(table)?.add(row.column_name)
    }
    return { status: 'ok', tables }
  } catch {
    return { status: 'unavailable', reason: 'IGDB schema inspection failed' }
  }
}

function tableExists(schema: IgdbSchema, table: IgdbTableName): boolean {
  return schema.status === 'ok' && (schema.tables.get(table)?.size ?? 0) > 0
}

function hasColumn(schema: IgdbSchema, table: IgdbTableName, column: string): boolean {
  return schema.status === 'ok' && (schema.tables.get(table)?.has(column) ?? false)
}

function escapeIlike(value: string): string {
  return value.replace(/[\\%_]/g, (character) => `\\${character}`)
}

function jsonRows<T>(
  rows: Array<{ row: unknown }>,
  normalize: (row: unknown) => T | null,
): T[] {
  return rows.map((row) => normalize(row.row)).filter((row): row is T => row != null)
}

function unavailableForTable(table: string): DataResult<never[]> {
  return unavailableResult(`public.${table} is not installed`)
}

async function attachCoverUrls(schema: IgdbSchema, games: IgdbGameSummary[]): Promise<IgdbGameSummary[]> {
  if (!tableExists(schema, 'igdb_covers') || games.length === 0) return games
  const ids = games.map((game) => game.igdbId).filter((id): id is number => id != null).map(String)
  if (ids.length === 0) return games
  const relationColumns = ['game_id', 'igdb_game_id', 'game'].filter((column) => hasColumn(schema, 'igdb_covers', column))
  if (relationColumns.length === 0) return games
  const clauses = relationColumns.map((column) => `c.${quoteIdentifier(column)}::text = any($1::text[])`)
  try {
    const rows = await studioQuery<{ row: unknown }>(
      `select to_jsonb(c) as row
         from public.igdb_covers c
        where ${clauses.join(' or ')}
        limit 500`,
      [ids],
    )
    const covers = jsonRows(rows, (row) => normalizeIgdbMedia(row, 'cover'))
    const byGame = new Map<string, IgdbMediaAsset>()
    for (const cover of covers) {
      if (cover.gameKey && !byGame.has(cover.gameKey)) byGame.set(cover.gameKey, cover)
    }
    return games.map((game) => ({ ...game, coverUrl: game.coverUrl ?? byGame.get(game.key)?.url ?? null }))
  } catch {
    return games
  }
}

export async function loadIgdbGameCatalog(schema: IgdbSchema, searchInput: string): Promise<DataResult<IgdbGameSummary[]>> {
  if (!tableExists(schema, 'igdb_games')) return unavailableForTable('igdb_games')
  const params: unknown[] = []
  const clauses: string[] = []
  const search = searchInput.trim().slice(0, 100)
  if (search) {
    const searchable = ['name', 'slug', 'summary', 'storyline'].filter((column) => hasColumn(schema, 'igdb_games', column))
    const searchClauses = searchable.map((column) => `lower(coalesce(g.${quoteIdentifier(column)}::text, '')) like lower($1) escape '\\'`)
    if (hasColumn(schema, 'igdb_games', 'raw_payload')) {
      searchClauses.push(`lower(coalesce(g."raw_payload"::text, '')) like lower($1) escape '\\'`)
    }
    if (searchClauses.length > 0) {
      params.push(`%${escapeIlike(search)}%`)
      clauses.push(`(${searchClauses.join(' or ')})`)
    }
  }
  const order: string[] = []
  if (hasColumn(schema, 'igdb_games', 'last_synced_at')) order.push('g."last_synced_at" desc nulls last')
  if (hasColumn(schema, 'igdb_games', 'updated_at')) order.push('g."updated_at" desc nulls last')
  if (hasColumn(schema, 'igdb_games', 'name')) order.push('lower(coalesce(g."name"::text, \'\')) asc')
  if (order.length === 0) order.push('g.ctid')
  try {
    const rows = await studioQuery<{ row: unknown }>(
      `select to_jsonb(g) as row
         from public.igdb_games g
        ${clauses.length > 0 ? `where ${clauses.join(' and ')}` : ''}
        order by ${order.join(', ')}
        limit 60`,
      params,
    )
    const games = jsonRows(rows, normalizeIgdbGame)
    return rowsResult(await attachCoverUrls(schema, games))
  } catch {
    return unavailableResult('public.igdb_games query failed')
  }
}

export async function countIgdbGames(schema: IgdbSchema): Promise<DataResult<number>> {
  if (!tableExists(schema, 'igdb_games')) return unavailableResult('public.igdb_games is not installed')
  try {
    const rows = await studioQuery<{ count: number }>('select count(*)::integer as count from public.igdb_games')
    return { status: 'ok', data: Number(rows[0]?.count ?? 0) }
  } catch {
    return unavailableResult('public.igdb_games count query failed')
  }
}

function detailLookup(key: string): { columnKind: 'igdb' | 'row' | 'slug'; value: string } | null {
  const match = /^(igdb|row|slug):(.+)$/.exec(key)
  if (!match) return null
  return { columnKind: match[1] as 'igdb' | 'row' | 'slug', value: match[2] }
}

async function loadLookupNames(schema: IgdbSchema, table: 'igdb_platforms' | 'igdb_genres', ids: number[]): Promise<string[]> {
  if (!tableExists(schema, table) || ids.length === 0 || !hasColumn(schema, table, 'name')) return []
  const idColumn = hasColumn(schema, table, 'igdb_id') ? 'igdb_id' : hasColumn(schema, table, 'id') ? 'id' : null
  if (!idColumn) return []
  try {
    const rows = await studioQuery<{ name: unknown }>(
      `select ${quoteIdentifier('name')} as name
         from public.${quoteIdentifier(table)}
        where ${quoteIdentifier(idColumn)}::text = any($1::text[])
        limit 200`,
      [ids.map(String)],
    )
    return rows.map((row) => typeof row.name === 'string' ? row.name : null).filter((name): name is string => Boolean(name))
  } catch {
    return []
  }
}

async function loadRelationNames(
  schema: IgdbSchema,
  game: IgdbGameSummary,
  kind: 'platforms' | 'genres',
): Promise<string[]> {
  const lookupTable = kind === 'platforms' ? 'igdb_platforms' : 'igdb_genres'
  const joinTable = kind === 'platforms' ? 'igdb_game_platforms' : 'igdb_game_genres'
  const joinLookupColumn = kind === 'platforms' ? 'platform_id' : 'genre_id'
  const directNames = kind === 'platforms' ? game.platforms : game.genres
  if (game.igdbId != null && tableExists(schema, joinTable) && tableExists(schema, lookupTable) && hasColumn(schema, lookupTable, 'name')) {
    try {
      const rows = await studioQuery<{ name: unknown }>(
        `select lookup."name" as name
           from public.${quoteIdentifier(joinTable)} relation
           join public.${quoteIdentifier(lookupTable)} lookup
             on lookup."igdb_id"::text = relation.${quoteIdentifier(joinLookupColumn)}::text
          where relation."game_id"::text = $1
          order by lookup."name" asc
          limit 40`,
        [String(game.igdbId)],
      )
      const names = rows.map((row) => typeof row.name === 'string' ? row.name : null).filter((name): name is string => Boolean(name))
      if (names.length > 0) return [...new Set([...directNames, ...names])]
    } catch {
      // Fall back to lookup by identifiers retained in the raw API payload.
    }
  }
  const ids = extractReferenceIds({ ...game.rawPayload, raw_payload: game.rawPayload }, kind)
  const names = await loadLookupNames(schema, lookupTable, ids)
  return [...new Set([...directNames, ...names])]
}

function mediaReferenceIds(game: IgdbGameSummary, kind: IgdbMediaAsset['kind']): string[] {
  const key = kind === 'cover' ? 'cover' : kind === 'screenshot' ? 'screenshots' : 'artworks'
  const value = game.rawPayload[key]
  const values = Array.isArray(value) ? value : value != null ? [value] : []
  return values
    .map((item) => {
      if (typeof item === 'number' || typeof item === 'string') return String(item)
      if (item && typeof item === 'object') {
        const id = (item as Record<string, unknown>).id
        if (typeof id === 'number' || typeof id === 'string') return String(id)
      }
      return null
    })
    .filter((id): id is string => Boolean(id))
}

async function loadMediaForGame(schema: IgdbSchema, game: IgdbGameSummary): Promise<IgdbMediaAsset[]> {
  const specs = [
    ['igdb_covers', 'cover'],
    ['igdb_screenshots', 'screenshot'],
    ['igdb_artworks', 'artwork'],
  ] as const
  const output: IgdbMediaAsset[] = []
  const gameIds = [game.igdbId == null ? null : String(game.igdbId), game.rowId].filter((value): value is string => Boolean(value))
  for (const [table, kind] of specs) {
    if (!tableExists(schema, table)) continue
    const relationColumns = ['game_id', 'igdb_game_id', 'game'].filter((column) => hasColumn(schema, table, column))
    const clauses: string[] = []
    const params: unknown[] = [gameIds]
    if (relationColumns.length > 0 && gameIds.length > 0) {
      clauses.push(...relationColumns.map((column) => `m.${quoteIdentifier(column)}::text = any($1::text[])`))
    }
    const referenceIds = mediaReferenceIds(game, kind)
    const mediaIdColumn = hasColumn(schema, table, 'igdb_id') ? 'igdb_id' : hasColumn(schema, table, 'id') ? 'id' : null
    if (mediaIdColumn && referenceIds.length > 0) {
      params.push(referenceIds)
      clauses.push(`m.${quoteIdentifier(mediaIdColumn)}::text = any($${params.length}::text[])`)
    }
    if (clauses.length === 0) continue
    try {
      const rows = await studioQuery<{ row: unknown }>(
        `select to_jsonb(m) as row
           from public.${quoteIdentifier(table)} m
          where ${clauses.join(' or ')}
          limit 80`,
        params,
      )
      output.push(...jsonRows(rows, (row) => normalizeIgdbMedia(row, kind)))
    } catch {
      // Media is optional. Missing or incompatible media tables must not hide metadata.
    }
  }
  const seen = new Set<string>()
  return output.filter((asset) => {
    if (seen.has(asset.key)) return false
    seen.add(asset.key)
    return true
  }).slice(0, 18)
}

async function loadReleasesForGame(schema: IgdbSchema, game: IgdbGameSummary): Promise<IgdbRelease[]> {
  if (!tableExists(schema, 'igdb_release_dates')) return []
  const relationColumns = ['game_id', 'igdb_game_id', 'game'].filter((column) => hasColumn(schema, 'igdb_release_dates', column))
  if (relationColumns.length === 0 || game.igdbId == null) return []
  try {
    const rows = await studioQuery<{ row: unknown }>(
      `select to_jsonb(r) as row
         from public.igdb_release_dates r
        where ${relationColumns.map((column) => `r.${quoteIdentifier(column)}::text = $1`).join(' or ')}
        limit 80`,
      [String(game.igdbId)],
    )
    const releases = jsonRows(rows, normalizeIgdbRelease)
    const platformNames = await loadPlatformNameMap(schema, releases.map((release) => release.platformId).filter((id): id is number => id != null))
    return releases.map((release) => ({
      ...release,
      gameName: game.name,
      platformName: release.platformName ?? (release.platformId == null ? null : platformNames.get(release.platformId) ?? null),
    }))
  } catch {
    return []
  }
}

export async function loadIgdbGameDetail(schema: IgdbSchema, key: string): Promise<DataResult<IgdbGameDetail>> {
  if (!tableExists(schema, 'igdb_games')) return unavailableResult('public.igdb_games is not installed')
  const lookup = detailLookup(key)
  if (!lookup) return { status: 'empty' }
  const candidateColumns = lookup.columnKind === 'igdb'
    ? ['igdb_id', 'id'].filter((column) => hasColumn(schema, 'igdb_games', column))
    : lookup.columnKind === 'row'
      ? ['id'].filter((column) => hasColumn(schema, 'igdb_games', column))
      : ['slug'].filter((column) => hasColumn(schema, 'igdb_games', column))
  if (candidateColumns.length === 0) return { status: 'empty' }
  try {
    const rows = await studioQuery<{ row: unknown }>(
      `select to_jsonb(g) as row
         from public.igdb_games g
        where ${candidateColumns.map((column) => `g.${quoteIdentifier(column)}::text = $1`).join(' or ')}
        limit 1`,
      [lookup.value],
    )
    const game = rows[0] ? normalizeIgdbGame(rows[0].row) : null
    if (!game) return { status: 'empty' }
    const [platforms, genres, media, releases] = await Promise.all([
      loadRelationNames(schema, game, 'platforms'),
      loadRelationNames(schema, game, 'genres'),
      loadMediaForGame(schema, game),
      loadReleasesForGame(schema, game),
    ])
    const withCover = (await attachCoverUrls(schema, [game]))[0] ?? game
    return {
      status: 'ok',
      data: { ...withCover, platforms, genres, media, releases },
    }
  } catch {
    return unavailableResult('public.igdb_games detail query failed')
  }
}

async function loadPlatformNameMap(schema: IgdbSchema, ids: number[]): Promise<Map<number, string>> {
  const output = new Map<number, string>()
  if (ids.length === 0) return output
  const names = await studioQuery<{ igdb_id: unknown; name: unknown }>(
    `select "igdb_id", "name" from public.igdb_platforms where "igdb_id"::text = any($1::text[]) limit 300`,
    [[...new Set(ids)].map(String)],
  ).catch(() => [] as Array<{ igdb_id: unknown; name: unknown }>)
  for (const row of names) {
    const id = Number(row.igdb_id)
    if (Number.isFinite(id) && typeof row.name === 'string') output.set(Math.trunc(id), row.name)
  }
  return output
}

async function loadGamesByKeys(schema: IgdbSchema, keys: string[]): Promise<Map<string, IgdbGameSummary>> {
  const output = new Map<string, IgdbGameSummary>()
  const igdbIds = keys
    .map((key) => /^igdb:(\d+)$/.exec(key)?.[1])
    .filter((id): id is string => Boolean(id))
  if (!tableExists(schema, 'igdb_games') || igdbIds.length === 0 || !hasColumn(schema, 'igdb_games', 'igdb_id')) return output
  try {
    const rows = await studioQuery<{ row: unknown }>(
      `select to_jsonb(g) as row
         from public.igdb_games g
        where g."igdb_id"::text = any($1::text[])
        limit 500`,
      [[...new Set(igdbIds)]],
    )
    for (const game of jsonRows(rows, normalizeIgdbGame)) output.set(game.key, game)
  } catch {
    return output
  }
  return output
}

export async function loadUpcomingIgdbReleases(schema: IgdbSchema): Promise<DataResult<IgdbRelease[]>> {
  if (!tableExists(schema, 'igdb_release_dates')) {
    if (!tableExists(schema, 'igdb_games')) return unavailableForTable('igdb_release_dates')
  }
  const releases: IgdbRelease[] = []
  if (tableExists(schema, 'igdb_release_dates')) {
    const orderColumn = hasColumn(schema, 'igdb_release_dates', 'release_at')
      ? 'r."release_at" desc nulls last'
      : hasColumn(schema, 'igdb_release_dates', 'release_date')
        ? 'r."release_date" desc nulls last'
        : 'r.ctid'
    try {
      const rows = await studioQuery<{ row: unknown }>(
        `select to_jsonb(r) as row
           from public.igdb_release_dates r
          order by ${orderColumn}
          limit 2000`,
      )
      releases.push(...jsonRows(rows, normalizeIgdbRelease))
    } catch {
      return unavailableResult('public.igdb_release_dates query failed')
    }
  }
  const now = Date.now()
  const horizon = now + 1000 * 60 * 60 * 24 * 548
  const upcomingRows = releases.filter((release) => {
    if (!release.releaseAt) return false
    const time = new Date(release.releaseAt).getTime()
    return time >= now - 1000 * 60 * 60 * 12 && time <= horizon
  })
  const gameMap = await loadGamesByKeys(schema, upcomingRows.map((release) => release.gameKey).filter((key): key is string => Boolean(key)))
  const platformMap = await loadPlatformNameMap(schema, upcomingRows.map((release) => release.platformId).filter((id): id is number => id != null))
  if (upcomingRows.length === 0 && tableExists(schema, 'igdb_games') && hasColumn(schema, 'igdb_games', 'first_release_at')) {
    try {
      const rows = await studioQuery<{ row: unknown }>(
        `select to_jsonb(g) as row
           from public.igdb_games g
          order by g."first_release_at" desc nulls last
          limit 1000`,
      )
      for (const game of jsonRows(rows, normalizeIgdbGame)) {
        if (!game.firstReleaseAt) continue
        const time = new Date(game.firstReleaseAt).getTime()
        if (time < now - 1000 * 60 * 60 * 12 || time > horizon) continue
        upcomingRows.push({
          key: `game-release:${game.key}`,
          gameKey: game.key,
          gameName: game.name,
          platformId: null,
          platformName: null,
          releaseAt: game.firstReleaseAt,
          human: null,
        })
      }
    } catch {
      // Release discovery is empty when neither release rows nor compatible game dates can be read.
    }
  }
  const seen = new Set<string>()
  const shaped = upcomingRows
    .map((release) => {
      const game = release.gameKey ? gameMap.get(release.gameKey) : undefined
      return {
        ...release,
        gameName: game?.name ?? release.gameName,
        platformName: release.platformName ?? (release.platformId == null ? null : platformMap.get(release.platformId) ?? null),
      }
    })
    .sort((a, b) => new Date(a.releaseAt ?? 0).getTime() - new Date(b.releaseAt ?? 0).getTime())
    .filter((release) => {
      const key = `${release.gameKey ?? 'unknown'}:${release.platformId ?? 'all'}:${release.releaseAt ?? release.human ?? ''}`
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
    .slice(0, 80)
  return rowsResult(shaped)
}

function redactOperationalValue(value: unknown, depth = 0): unknown {
  if (depth > 8) return '[redacted-depth]'
  if (typeof value === 'string') return redactErrorMessage(value)
  if (Array.isArray(value)) return value.map((item) => redactOperationalValue(item, depth + 1))
  if (!value || typeof value !== 'object') return value
  const output: Record<string, unknown> = {}
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    output[key] = redactOperationalValue(item, depth + 1)
  }
  return output
}

function redactOperationalRow(row: Record<string, unknown>): Record<string, unknown> {
  const redacted = redactSensitiveValue(row) as Record<string, unknown>
  return redactOperationalValue(redacted) as Record<string, unknown>
}

async function loadOperationalRows(schema: IgdbSchema, table: 'igdb_sync_state' | 'igdb_endpoint_sync_state' | 'igdb_sync_runs'): Promise<DataResult<Array<Record<string, unknown>>>> {
  if (!tableExists(schema, table)) return unavailableForTable(table)
  const orderColumn = hasColumn(schema, table, 'started_at')
    ? 'started_at'
    : hasColumn(schema, table, 'updated_at')
      ? 'updated_at'
      : hasColumn(schema, table, 'created_at')
        ? 'created_at'
        : null
  try {
    const rows = await studioQuery<{ row: unknown }>(
      `select to_jsonb(t) as row
         from public.${quoteIdentifier(table)} t
         ${orderColumn ? `order by t.${quoteIdentifier(orderColumn)} desc nulls last` : ''}
         limit 20`,
    )
    return rowsResult(rows.map(({ row }) => redactOperationalRow(row && typeof row === 'object' ? row as Record<string, unknown> : {})))
  } catch {
    return unavailableResult(`public.${table} query failed`)
  }
}

export type IgdbEditorialContentRow = Pick<EditorialContent,
  'id' | 'account_id' | 'kind' | 'title' | 'status' | 'publish_at' | 'published_post_id' | 'created_at' | 'updated_at' | 'account_name'
> & { igdb_game_id: string | null }

export type IgdbEditorialJobRow = EditorialJob & { igdb_game_id: string | null }

export type IgdbPublishLogRow = {
  id: string
  status: string
  target: string
  post_id: number | null
  error: string | null
  created_at: string
  title: string | null
  account_name: string | null
  igdb_game_id: string | null
}

async function loadIgdbContentRows(): Promise<DataResult<IgdbEditorialContentRow[]>> {
  if (!studioDatabaseConfigured()) return unavailableResult('APP_DATABASE_URL is not configured')
  if (!(await studioTableExists('editorial_content'))) return unavailableForTable('editorial_content')
  try {
    const rows = await studioQuery<IgdbEditorialContentRow>(
      `select c.id, c.account_id, c.kind, c.title, c.status, c.publish_at, c.published_post_id,
              c.created_at, c.updated_at, a.display_name as account_name,
              coalesce(c.metadata->>'igdb_game_id', c.metadata->>'igdb_game_key') as igdb_game_id
         from public.editorial_content c
         join public.editorial_accounts a on a.id = c.account_id
        where c.metadata->>'source' = 'igdb'
        order by c.updated_at desc
        limit 60`,
    )
    return rowsResult(rows)
  } catch {
    return unavailableResult('IGDB editorial content query failed')
  }
}

async function loadIgdbJobRows(): Promise<DataResult<IgdbEditorialJobRow[]>> {
  if (!studioDatabaseConfigured()) return unavailableResult('APP_DATABASE_URL is not configured')
  if (!(await studioTableExists('editorial_jobs'))) return unavailableForTable('editorial_jobs')
  try {
    const rows = await studioQuery<IgdbEditorialJobRow>(
      `select j.id, j.account_id, j.content_id, j.job_type, j.status, j.run_at, j.publish_at,
              j.expires_at, j.attempts, j.max_attempts, j.priority, j.last_error_message, j.created_at,
              a.display_name as account_name, c.title as content_title,
              coalesce(c.metadata->>'igdb_game_id', c.metadata->>'igdb_game_key') as igdb_game_id
         from public.editorial_jobs j
         join public.editorial_accounts a on a.id = j.account_id
         join public.editorial_content c on c.id = j.content_id
        where c.metadata->>'source' = 'igdb'
        order by j.created_at desc
        limit 80`,
    )
    return rowsResult(rows.map((row) => ({
      ...row,
      last_error_message: row.last_error_message ? redactErrorMessage(row.last_error_message) : row.last_error_message,
    })))
  } catch {
    return unavailableResult('IGDB editorial job query failed')
  }
}

async function loadIgdbPublishRows(): Promise<DataResult<IgdbPublishLogRow[]>> {
  if (!studioDatabaseConfigured()) return unavailableResult('APP_DATABASE_URL is not configured')
  if (!(await studioTableExists('editorial_publish_logs'))) return unavailableForTable('editorial_publish_logs')
  try {
    const rows = await studioQuery<IgdbPublishLogRow>(
      `select l.id, l.status, l.target, l.post_id, l.error, l.created_at,
              c.title, a.display_name as account_name,
              coalesce(c.metadata->>'igdb_game_id', c.metadata->>'igdb_game_key') as igdb_game_id
         from public.editorial_publish_logs l
         left join public.editorial_content c on c.id = l.content_id
         left join public.editorial_accounts a on a.id = l.account_id
        where c.metadata->>'source' = 'igdb'
        order by l.created_at desc
        limit 60`,
    )
    return rowsResult(rows.map((row) => ({ ...row, error: row.error ? redactErrorMessage(row.error) : row.error })))
  } catch {
    return unavailableResult('IGDB publishing history query failed')
  }
}

export function igdbTriggerConfiguration(env: Readonly<Record<string, string | undefined>> = process.env): {
  supabaseUrlConfigured: boolean
  serviceSecretConfigured: boolean
  endpointConfigured: boolean
} {
  const supabaseUrlConfigured = Boolean(env.SUPABASE_URL ?? env.NEXT_PUBLIC_SUPABASE_URL ?? env.EXPO_PUBLIC_SUPABASE_URL)
  const serviceSecretConfigured = Boolean(env.EDITORIAL_SERVICE_SECRET)
  return {
    supabaseUrlConfigured,
    serviceSecretConfigured,
    endpointConfigured: supabaseUrlConfigured && serviceSecretConfigured,
  }
}


export type IgdbEdgeHealth = {
  status: string
  igdbConfigured: boolean
  dataDumpsEnabled: boolean
  supportedEndpointCount: number
}

function supabaseFunctionOrigin(env: Readonly<Record<string, string | undefined>>): string | null {
  const value = env.SUPABASE_URL ?? env.NEXT_PUBLIC_SUPABASE_URL ?? env.EXPO_PUBLIC_SUPABASE_URL
  if (!value) return null
  try {
    const url = new URL(value)
    if (url.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(url.hostname)) return null
    return url.origin
  } catch {
    return null
  }
}

export async function loadIgdbEdgeHealth(
  env: Readonly<Record<string, string | undefined>> = process.env,
): Promise<DataResult<IgdbEdgeHealth>> {
  const origin = supabaseFunctionOrigin(env)
  const serviceSecret = env.EDITORIAL_SERVICE_SECRET
  if (!origin || !serviceSecret) return unavailableResult('Server-side Supabase function configuration is not available')
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 5_000)
  try {
    const response = await fetch(`${origin}/functions/v1/igdb-sync`, {
      method: 'GET',
      headers: { 'x-editorial-service-secret': serviceSecret },
      cache: 'no-store',
      redirect: 'error',
      signal: controller.signal,
    })
    if (!response.ok) {
      if (response.status === 404) return unavailableResult('The igdb-sync function is not deployed')
      if (response.status === 401 || response.status === 403) return unavailableResult('The igdb-sync function rejected the configured server credential')
      return unavailableResult(`The igdb-sync health check returned HTTP ${response.status}`)
    }
    const body = await response.json().catch(() => null) as {
      data?: { status?: unknown; igdb_configured?: unknown; data_dumps_enabled?: unknown; supported_endpoints?: unknown }
    } | null
    return {
      status: 'ok',
      data: {
        status: typeof body?.data?.status === 'string' ? body.data.status : 'unknown',
        igdbConfigured: body?.data?.igdb_configured === true,
        dataDumpsEnabled: body?.data?.data_dumps_enabled === true,
        supportedEndpointCount: Array.isArray(body?.data?.supported_endpoints) ? body.data.supported_endpoints.length : 0,
      },
    }
  } catch {
    return unavailableResult('The igdb-sync health check could not be completed')
  } finally {
    clearTimeout(timer)
  }
}

export type IgdbGamingSurface = {
  schema: IgdbSchema
  games: DataResult<IgdbGameSummary[]>
  totalGames: DataResult<number>
  selectedGame: DataResult<IgdbGameDetail> | null
  upcoming: DataResult<IgdbRelease[]>
  syncState: DataResult<Array<Record<string, unknown>>>
  syncRuns: DataResult<Array<Record<string, unknown>>>
  accounts: DataResult<EditorialAccount[]>
  content: DataResult<IgdbEditorialContentRow[]>
  jobs: DataResult<IgdbEditorialJobRow[]>
  publishHistory: DataResult<IgdbPublishLogRow[]>
  syncStateTable: 'igdb_sync_state' | 'igdb_endpoint_sync_state' | null
  triggerConfig: ReturnType<typeof igdbTriggerConfiguration>
  edgeHealth: DataResult<IgdbEdgeHealth>
}

function unavailableSurfaceData<T>(reason: string): DataResult<T> {
  return unavailableResult(reason)
}

export async function loadIgdbGamingSurface(search: string, selectedKey: string | null): Promise<IgdbGamingSurface> {
  const schema = await loadIgdbSchema()
  if (schema.status === 'unavailable') {
    const [accounts, content, jobs, publishHistory] = await Promise.all([
      loadAccounts(),
      loadIgdbContentRows(),
      loadIgdbJobRows(),
      loadIgdbPublishRows(),
    ])
    return {
      schema,
      games: unavailableSurfaceData(schema.reason),
      totalGames: unavailableSurfaceData(schema.reason),
      selectedGame: selectedKey ? unavailableSurfaceData(schema.reason) : null,
      upcoming: unavailableSurfaceData(schema.reason),
      syncState: unavailableSurfaceData(schema.reason),
      syncRuns: unavailableSurfaceData(schema.reason),
      accounts,
      content,
      jobs,
      publishHistory,
      syncStateTable: null,
      triggerConfig: igdbTriggerConfiguration(),
      edgeHealth: await loadIgdbEdgeHealth(),
    }
  }
  const syncStateTable = tableExists(schema, 'igdb_sync_state')
    ? 'igdb_sync_state'
    : tableExists(schema, 'igdb_endpoint_sync_state')
      ? 'igdb_endpoint_sync_state'
      : null
  const missingSyncState: DataResult<Array<Record<string, unknown>>> = unavailableResult('No IGDB sync state table is installed')
  const [games, totalGames, selectedGame, upcoming, syncState, syncRuns, accounts, content, jobs, publishHistory, edgeHealth] = await Promise.all([
    loadIgdbGameCatalog(schema, search),
    countIgdbGames(schema),
    selectedKey ? loadIgdbGameDetail(schema, selectedKey) : Promise.resolve(null),
    loadUpcomingIgdbReleases(schema),
    syncStateTable ? loadOperationalRows(schema, syncStateTable) : Promise.resolve(missingSyncState),
    loadOperationalRows(schema, 'igdb_sync_runs'),
    loadAccounts(),
    loadIgdbContentRows(),
    loadIgdbJobRows(),
    loadIgdbPublishRows(),
    loadIgdbEdgeHealth(),
  ])
  return {
    schema,
    games,
    totalGames,
    selectedGame,
    upcoming,
    syncState,
    syncRuns,
    accounts,
    content,
    jobs,
    publishHistory,
    syncStateTable,
    triggerConfig: igdbTriggerConfiguration(),
    edgeHealth,
  }
}
