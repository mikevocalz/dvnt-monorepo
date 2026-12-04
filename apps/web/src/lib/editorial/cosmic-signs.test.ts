import assert from 'node:assert/strict'
import test from 'node:test'
import { buildCosmicArtworkPrompt, cosmicSignSpecs, cosmicSignSpecFor } from './cosmic-signs.ts'

test('cosmic sign specs cover exactly twelve signs in publication order', () => {
  assert.equal(cosmicSignSpecs.length, 12)
  assert.deepEqual(cosmicSignSpecs.map((spec) => spec.sign), [
    'aries', 'taurus', 'gemini', 'cancer', 'leo', 'virgo', 'libra', 'scorpio', 'sagittarius', 'capricorn', 'aquarius', 'pisces',
  ])
  assert.equal(new Set(cosmicSignSpecs.map((spec) => spec.headline)).size, 12)
  assert.equal(new Set(cosmicSignSpecs.map((spec) => spec.visualMotif)).size, 12)
  assert.equal(new Set(cosmicSignSpecs.map((spec) => `${spec.visualAccent}:${spec.visualSecondary}`)).size, 12)
  for (const spec of cosmicSignSpecs) {
    assert.match(spec.visualAccent, /^#[0-9A-F]{6}$/)
    assert.match(spec.visualSecondary, /^#[0-9A-F]{6}$/)
  }
})

test('cosmic artwork prompt is sign-specific and blocks typography or real people', () => {
  const prompt = buildCosmicArtworkPrompt(cosmicSignSpecFor('aries'))
  assert.match(prompt, /Aries/)
  assert.match(prompt, /no text/i)
  assert.match(prompt, /no photorealistic people/i)
  assert.match(prompt, /negative space/i)
})
