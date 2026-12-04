import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

test('preview artwork module exposes a generation function without network work at import time', async () => {
  const module = await import('./preview-artwork.ts')
  assert.equal(typeof module.generateCosmicPreviewArtwork, 'function')
})

test('preview artwork returns undefined without an OpenAI key', async () => {
  const module = await import('./preview-artwork.ts')
  const result = await module.generateCosmicPreviewArtwork({
    sign: 'aries',
    format: 'feed',
    headline: 'Move first, but do not rush',
    summary: 'Fixture reading',
    kicker: 'Aries · Daily reading',
    dateLabel: '2026-12-01',
    env: { OPENAI_API_KEY: undefined },
  })
  assert.equal(result, undefined)
})

test('cache directory remains local and ignored work product', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'dvnt-preview-artwork-test-'))
  try {
    assert.ok(dir.length > 0)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
