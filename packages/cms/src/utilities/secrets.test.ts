import test from 'node:test'
import assert from 'node:assert/strict'
import { randomSeatPassword, resolvePayloadSecret, secretsMatch } from './secrets.ts'

test('seat passwords come from the OS random source, not Math.random', () => {
  const realRandom = Math.random
  Math.random = () => 0.5
  try {
    const seen = new Set(Array.from({ length: 200 }, () => randomSeatPassword()))
    assert.equal(seen.size, 200)
    for (const value of seen) {
      assert.match(value, /^[A-Za-z0-9_-]{43}$/)
    }
  } finally {
    Math.random = realRandom
  }
})

test('the sync key matches only when it is exactly the configured key', () => {
  assert.equal(secretsMatch('cron-key-123', 'cron-key-123'), true)
  assert.equal(secretsMatch('cron-key-124', 'cron-key-123'), false)
  assert.equal(secretsMatch('cron-key-12', 'cron-key-123'), false)
  assert.equal(secretsMatch('cron-key-1234', 'cron-key-123'), false)
})

test('a key of a different length is rejected instead of throwing', () => {
  assert.doesNotThrow(() => secretsMatch('x', 'a-much-longer-configured-key'))
  assert.equal(secretsMatch('x', 'a-much-longer-configured-key'), false)
})

test('an unset sync key never matches, even an empty or missing header', () => {
  for (const expected of [undefined, null, '']) {
    for (const presented of [undefined, null, '', 'anything']) {
      assert.equal(secretsMatch(presented, expected), false)
    }
  }
  assert.equal(secretsMatch(null, 'configured'), false)
  assert.equal(secretsMatch('', 'configured'), false)
})

test('an unset or blank Payload secret resolves to empty so Payload refuses to start', () => {
  for (const value of [undefined, '', ' ', '\n', ' \t ']) assert.equal(resolvePayloadSecret(value), '')
})

test('a configured Payload secret is passed through unchanged, and loading the config never throws', () => {
  assert.equal(resolvePayloadSecret('s3cret-value'), 's3cret-value')
  assert.equal(resolvePayloadSecret(' padded '), ' padded ')
  assert.doesNotThrow(() => resolvePayloadSecret(undefined))
})
