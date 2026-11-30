const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_RE.test(value)
}

export function boundedText(value: unknown, min: number, max: number): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (trimmed.length < min || trimmed.length > max) return null
  return trimmed
}

export function optionalBoundedText(value: unknown, max: number): string | null {
  if (value == null || value === '') return ''
  if (typeof value !== 'string' || value.length > max) return null
  return value.trim()
}

export function parseBooleanField(value: unknown): boolean | null {
  if (value === true || value === 'true' || value === 'on' || value === '1') return true
  if (value === false || value === 'false' || value === 'off' || value === '0' || value == null) return false
  return null
}

export function parseIntegerField(value: unknown, min: number, max: number): number | null {
  const raw = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : Number.NaN
  if (!Number.isInteger(raw) || raw < min || raw > max) return null
  return raw
}

export function parseMoneyField(value: unknown, min: number, max: number): number | null {
  const raw = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : Number.NaN
  if (!Number.isFinite(raw) || raw < min || raw > max) return null
  return Math.round(raw * 100) / 100
}

export type ReviewDecisionInput = {
  contentId: string
  decision: 'approved' | 'rejected' | 'requested_changes'
  note: string
}

export function validateReviewDecision(input: Record<string, unknown>): ReviewDecisionInput | { error: string } {
  if (!isUuid(input.contentId)) return { error: 'invalid_content' }
  const decision = input.decision
  if (decision !== 'approved' && decision !== 'rejected' && decision !== 'requested_changes') {
    return { error: 'invalid_decision' }
  }
  const note = optionalBoundedText(input.note, 1000)
  if (note == null) return { error: 'invalid_note' }
  if (decision !== 'approved' && note.length < 3) return { error: 'note_required' }
  return { contentId: input.contentId, decision, note }
}

export function validateReturnPath(value: unknown): string {
  if (typeof value !== 'string' || !value.startsWith('/ai-studio') || value.startsWith('//')) return '/ai-studio'
  if (value.includes('\\')) return '/ai-studio'
  return value.slice(0, 500)
}
