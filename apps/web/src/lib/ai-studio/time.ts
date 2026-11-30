export const EDITORIAL_TIME_ZONE = 'America/New_York'

const dateTimeFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: EDITORIAL_TIME_ZONE,
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
  timeZoneName: 'short',
})

const dayFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: EDITORIAL_TIME_ZONE,
  weekday: 'short',
  month: 'short',
  day: 'numeric',
  year: 'numeric',
})

const keyFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: EDITORIAL_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})

export function formatEasternDateTime(value: string | Date | null | undefined): string {
  if (!value) return 'Not scheduled'
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return 'Invalid time'
  return dateTimeFormatter.format(date)
}

export function formatEasternDay(value: string | Date): string {
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return 'Invalid date'
  return dayFormatter.format(date)
}

export function easternDayKey(value: string | Date): string {
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return 'invalid-date'
  return keyFormatter.format(date)
}

export function todayEastern(now = new Date()): string {
  return easternDayKey(now)
}

export function easternLocalInputToIso(value: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value)
  if (!match) return null
  const [, year, month, day, hour, minute] = match
  const target = Date.UTC(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute))
  if (!Number.isFinite(target)) return null
  let guess = target
  for (let index = 0; index < 2; index += 1) {
    const parts = keyFormatter.formatToParts(new Date(guess))
    const values: Record<string, number> = {}
    for (const part of parts) {
      if (part.type === 'year' || part.type === 'month' || part.type === 'day') values[part.type] = Number(part.value)
    }
    const timeParts = new Intl.DateTimeFormat('en-US', {
      timeZone: EDITORIAL_TIME_ZONE,
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(new Date(guess))
    for (const part of timeParts) {
      if (part.type === 'hour' || part.type === 'minute') values[part.type] = Number(part.value)
    }
    const represented = Date.UTC(values.year, values.month - 1, values.day, values.hour, values.minute)
    guess = target - (represented - guess)
  }
  return new Date(guess).toISOString()
}
