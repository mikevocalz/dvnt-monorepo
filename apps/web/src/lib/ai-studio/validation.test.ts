import assert from 'node:assert/strict'
import test from 'node:test'
import { redactErrorMessage, redactSensitiveValue, envKeyPresent } from './redaction.ts'
import { validateReviewDecision, validateReturnPath } from './validation.ts'

const contentId = '5f22ea65-8cae-4f4e-a57d-b365de7d5a71'

test('accepts a valid approval without a note', () => {
  assert.deepEqual(validateReviewDecision({ contentId, decision: 'approved', note: '' }), {
    contentId,
    decision: 'approved',
    note: '',
  })
})

test('requires a note for rejection and requested changes', () => {
  assert.deepEqual(validateReviewDecision({ contentId, decision: 'rejected', note: '' }), { error: 'note_required' })
  assert.deepEqual(validateReviewDecision({ contentId, decision: 'requested_changes', note: 'x' }), { error: 'note_required' })
})

test('refuses malformed queue mutation input', () => {
  assert.deepEqual(validateReviewDecision({ contentId: 'not-a-uuid', decision: 'approved' }), { error: 'invalid_content' })
  assert.deepEqual(validateReviewDecision({ contentId, decision: 'delete' }), { error: 'invalid_decision' })
  assert.deepEqual(validateReviewDecision({ contentId, decision: 'approved', note: 4 }), { error: 'invalid_note' })
})

test('redacts nested secrets and system prompts recursively', () => {
  const redacted = redactSensitiveValue({
    api_key: 'abcd',
    nested: { authorization: 'Bearer abc', safe: 'yes' },
    list: [{ systemPrompt: 'hidden' }],
  }) as {
    api_key: unknown
    nested: { authorization: unknown; safe: unknown }
    list: Array<{ systemPrompt: unknown }>
  }
  assert.equal(redacted.api_key, '[redacted]')
  assert.equal(redacted.nested.authorization, '[redacted]')
  assert.equal(redacted.nested.safe, 'yes')
  assert.equal(redacted.list[0]?.systemPrompt, '[redacted]')
})

test('redacts credentials from error text', () => {
  const message = redactErrorMessage('upstream api_key=sk-test authorization=abc Bearer tok.en failed')
  const jsonMessage = redactErrorMessage('upstream {"token":"secret-value"} failed')
  assert.equal(message.includes('sk-test'), false)
  assert.equal(message.includes('tok.en'), false)
  assert.equal(jsonMessage.includes('secret-value'), false)
  assert.equal(message.includes('[redacted]'), true)
})

test('reports key presence as a boolean only', () => {
  assert.equal(envKeyPresent('TEST_STUDIO_KEY', { TEST_STUDIO_KEY: 'secret' }), true)
  assert.equal(envKeyPresent('TEST_STUDIO_KEY', {}), false)
  assert.equal(envKeyPresent(undefined, {}), null)
})

test('restricts mutation return paths to the studio tree', () => {
  assert.equal(validateReturnPath('/ai-studio/queue?x=1'), '/ai-studio/queue?x=1')
  assert.equal(validateReturnPath('https://evil.example'), '/ai-studio')
  assert.equal(validateReturnPath('//evil.example'), '/ai-studio')
  assert.equal(validateReturnPath('/settings'), '/ai-studio')
})
