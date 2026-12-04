import assert from 'node:assert/strict'
import test from 'node:test'
import {
  buildIgdbDraftBody,
  buildIgdbSyncRequestBody,
  buildIgdbDraftMetadata,
  captionSeedForGame,
  metadataJsonWithinLimit,
  normalizeIgdbGame,
  normalizeIgdbMedia,
  normalizeIgdbRelease,
  validateIgdbDraftInput,
  validateStudioMetadata,
} from './igdb.ts'

const accountId = '5f22ea65-8cae-4f4e-a57d-b365de7d5a71'

test('normalizes production-shaped IGDB game rows defensively', () => {
  const game = normalizeIgdbGame({
    igdb_id: '1942',
    slug: 'the-witcher-3-wild-hunt',
    name: 'The Witcher 3: Wild Hunt',
    summary: 'A role-playing game.',
    first_release_at: '2015-05-19T00:00:00.000Z',
    total_rating: '92.4',
    total_rating_count: '1200',
    raw_payload: {
      id: 1942,
      genres: [{ id: 12, name: 'Role-playing' }],
      platforms: [{ id: 6, name: 'PC' }],
    },
    last_synced_at: '2026-01-01T00:00:00.000Z',
  })
  assert.equal(game?.key, 'igdb:1942')
  assert.equal(game?.name, 'The Witcher 3: Wild Hunt')
  assert.equal(game?.rating, 92.4)
  assert.deepEqual(game?.genres, ['Role-playing'])
  assert.deepEqual(game?.platforms, ['PC'])
})

test('normalizes protocol-relative media URLs and image identifiers', () => {
  const media = normalizeIgdbMedia({
    igdb_id: 88,
    game_id: 1942,
    image_id: 'abc123',
    url: '//images.igdb.com/igdb/image/upload/t_cover_big/abc123.jpg',
    width: 264,
    height: 352,
  }, 'cover')
  assert.equal(media?.key, 'cover:88')
  assert.equal(media?.url, 'https://images.igdb.com/igdb/image/upload/t_cover_big_2x/abc123.jpg')
  assert.equal(media?.gameKey, 'igdb:1942')

  const constructed = normalizeIgdbMedia({ igdb_id: 89, image_id: 'xyz789' }, 'screenshot')
  assert.equal(constructed?.url, 'https://images.igdb.com/igdb/image/upload/t_1080p/xyz789.jpg')

  const thumbnail = normalizeIgdbMedia({ igdb_id: 90, image_id: 'thumb123', url: '//images.igdb.com/igdb/image/upload/t_thumb/thumb123.jpg' }, 'artwork')
  assert.equal(thumbnail?.url, 'https://images.igdb.com/igdb/image/upload/t_1080p/thumb123.jpg')
})

test('normalizes release rows using upstream timestamps or dates', () => {
  const release = normalizeIgdbRelease({
    igdb_id: 10,
    game_id: 1942,
    platform_id: 6,
    release_at: '2026-03-01T05:00:00.000Z',
    human: 'Mar 2026',
  })
  assert.equal(release?.gameKey, 'igdb:1942')
  assert.equal(release?.releaseAt, '2026-03-01T05:00:00.000Z')
  assert.equal(release?.platformId, 6)
})

test('validates IGDB draft input and rejects malformed media selections', () => {
  const valid = validateIgdbDraftInput({
    accountId,
    gameKey: 'igdb:1942',
    title: 'The Witcher 3',
    caption: 'A concise editorial caption.',
    summary: 'Short summary',
    publishAtLocal: '',
    sensitive: false,
    mediaKeys: ['cover:88', 'screenshot:99'],
    mediaRightsConfirmed: true,
  })
  assert.equal('error' in valid, false)
  if (!('error' in valid)) assert.deepEqual(valid.mediaKeys, ['cover:88', 'screenshot:99'])

  assert.deepEqual(validateIgdbDraftInput({
    accountId,
    gameKey: 'igdb:1942',
    title: 'The Witcher 3',
    caption: 'A concise editorial caption.',
    summary: '',
    publishAtLocal: '',
    sensitive: false,
    mediaKeys: ['javascript:alert(1)'],
    mediaRightsConfirmed: true,
  }), { error: 'invalid_media' })
})

test('draft copy includes visible IGDB attribution without hiding the source URL', () => {
  const body = buildIgdbDraftBody('Editorial caption', {
    name: 'Game',
    url: 'https://www.igdb.com/games/game',
  })
  assert.equal(body.includes('Game data provided by IGDB'), true)
  assert.equal(body.includes('https://www.igdb.com/games/game'), true)
})

test('metadata builder keeps only public provenance and selected asset references', () => {
  const game = normalizeIgdbGame({ igdb_id: 1, name: 'Game', url: 'https://www.igdb.com/games/game' })
  const media = normalizeIgdbMedia({ igdb_id: 2, game_id: 1, image_id: 'abc123' }, 'cover')
  assert.ok(game)
  assert.ok(media)
  const metadata = buildIgdbDraftMetadata(game, [media], true)
  assert.equal(metadata.source, 'igdb')
  assert.equal(validateStudioMetadata(metadata), true)
  assert.equal(metadataJsonWithinLimit(metadata), true)
  assert.equal(JSON.stringify(metadata).includes('TWITCH_CLIENT_SECRET'), false)
})



test('draft input requires an explicit media rights decision when artwork is selected', () => {
  assert.deepEqual(validateIgdbDraftInput({
    accountId,
    gameKey: 'igdb:1942',
    title: 'The Witcher 3',
    caption: 'A concise editorial caption.',
    summary: '',
    publishAtLocal: '',
    sensitive: false,
    mediaKeys: ['cover:88'],
    mediaRightsConfirmed: false,
  }), { error: 'media_rights_confirmation_required' })

  const game = normalizeIgdbGame({ igdb_id: 1, slug: 'game-slug', name: 'Game', url: 'https://www.igdb.com/games/game-slug' })
  const media = normalizeIgdbMedia({ igdb_id: 2, game_id: 1, image_id: 'abc123' }, 'cover')
  assert.ok(game)
  assert.ok(media)
  assert.equal(buildIgdbDraftMetadata(game, [media], false).media_rights_confirmed, false)
  const confirmed = buildIgdbDraftMetadata(game, [media], true)
  assert.equal(confirmed.media_rights_confirmed, true)
  assert.equal(confirmed.igdb_game_slug, 'game-slug')
})

test('metadata validation rejects sensitive keys and oversized structures', () => {
  assert.equal(validateStudioMetadata({ access_token: 'secret' }), false)
  assert.equal(validateStudioMetadata({ nested: { api_key: 'secret' } }), false)
  assert.equal(validateStudioMetadata({ safe: ['value'] }), true)
  assert.equal(metadataJsonWithinLimit({ long: 'x'.repeat(7000) }), false)
})

test('caption seed uses only synchronized facts', () => {
  const caption = captionSeedForGame({
    name: 'Example Game',
    firstReleaseAt: '2026-01-02T00:00:00.000Z',
    genres: ['Adventure'],
    platforms: ['PC'],
  })
  assert.equal(caption.includes('Example Game'), true)
  assert.equal(caption.includes('2026-01-02'), true)
  assert.equal(caption.includes('Adventure'), true)
})

test('sync request builder matches the deployed edge function contract', () => {
  assert.deepEqual(buildIgdbSyncRequestBody('priority'), {
    action: 'sync-editorial-priority',
    limit: 25,
    triggered_by: 'ai-studio',
  })
  assert.deepEqual(buildIgdbSyncRequestBody('incremental'), {
    action: 'sync-catalog',
    mode: 'incremental',
    max_pages: 1,
    triggered_by: 'ai-studio',
  })
  assert.deepEqual(buildIgdbSyncRequestBody('full'), {
    action: 'sync-catalog',
    mode: 'full',
    max_pages: 1,
    triggered_by: 'ai-studio',
  })
})
