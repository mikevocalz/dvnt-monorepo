// src/utilities/secrets.ts
// Secret material for console seats and service-to-service keys.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'

/**
 * Password for a seat nobody is meant to type: staff enter through the app
 * session or set their own through password reset. 32 bytes from the OS CSPRNG.
 */
export function randomSeatPassword(): string {
  return randomBytes(32).toString('base64url')
}

/**
 * Compares a presented key with the expected one without leaking, through
 * timing, how much of it matched. Both sides are hashed first because
 * `timingSafeEqual` throws on unequal lengths, which would reveal the length.
 * An unset expected key never matches.
 */
export function secretsMatch(presented: string | null | undefined, expected: string | null | undefined): boolean {
  if (!presented || !expected) return false
  const digest = (value: string): Buffer => createHash('sha256').update(value).digest()
  return timingSafeEqual(digest(presented), digest(expected))
}

/**
 * The value handed to Payload as its signing secret.
 *
 * Payload refuses to initialise with an empty secret (payload/dist/index.js,
 * `init`), but a whitespace-only value is truthy and would be accepted as a
 * guessable key. Blank input is normalised to '' so that check rejects it.
 * A real secret is returned byte-for-byte: trimming it would change the
 * derived key and sign every staff member out.
 * This deliberately does not throw: `payload generate:types`,
 * `generate:importmap` and `next build` import the config without
 * initialising Payload and must keep working where no secret is set.
 */
export function resolvePayloadSecret(value: string | undefined): string {
  return value && value.trim() ? value : ''
}
