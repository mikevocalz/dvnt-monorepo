const SENSITIVE_KEY_RE = /(secret|token|password|authorization|api[-_]?key|private[-_]?key|system[-_]?prompt)/i

export function redactSensitiveValue(value: unknown, depth = 0): unknown {
  if (depth > 8) return '[redacted-depth]'
  if (Array.isArray(value)) return value.map((item) => redactSensitiveValue(item, depth + 1))
  if (!value || typeof value !== 'object') return value
  const output: Record<string, unknown> = {}
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    output[key] = SENSITIVE_KEY_RE.test(key) ? '[redacted]' : redactSensitiveValue(item, depth + 1)
  }
  return output
}

export function redactErrorMessage(message: unknown): string {
  if (typeof message !== 'string' || message.length === 0) return 'operation failed'
  return message
    .replace(/(api[-_]?key|token|secret|password|authorization)("?\s*[:=]\s*"?)([^\s",;}]+)/gi, '$1$2[redacted]')
    .replace(/bearer\s+[a-z0-9._~+/=-]+/gi, 'Bearer [redacted]')
    .slice(0, 240)
}

export function envKeyPresent(envName: string | undefined, env: Readonly<Record<string, string | undefined>> = process.env): boolean | null {
  if (!envName) return null
  return Boolean(env[envName])
}
