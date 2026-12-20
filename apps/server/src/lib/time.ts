import { randomBytes } from 'node:crypto'

export function nowIso(): string {
  return new Date().toISOString()
}

export function isValidTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone }).format(new Date())
    return true
  } catch {
    return false
  }
}

export function detectSystemTimeZone(): string {
  try {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
    if (zone && isValidTimeZone(zone)) return zone
  } catch {
    // Fall through to the safe UTC default.
  }
  return 'UTC'
}

export function dateInTimeZone(date: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date)
  const pick = (type: string) => parts.find((part) => part.type === type)?.value ?? ''
  return `${pick('year')}-${pick('month')}-${pick('day')}`
}

export function todayInTimeZone(timeZone: string): string {
  return dateInTimeZone(new Date(), timeZone)
}

export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00.000Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

function timeZoneOffsetMs(instant: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(instant)
  const pick = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? '0')
  const asUtc = Date.UTC(
    pick('year'),
    pick('month') - 1,
    pick('day'),
    pick('hour'),
    pick('minute'),
    pick('second'),
  )
  return asUtc - instant.getTime()
}

/**
 * Converts a business date's local midnight in an IANA time zone to a UTC ISO
 * timestamp, respecting DST transitions rather than assuming fixed offsets.
 */
export function dateStartInTimeZoneIso(date: string, timeZone: string): string {
  const midnightUtc = Date.parse(`${date}T00:00:00.000Z`)
  const firstOffset = timeZoneOffsetMs(new Date(midnightUtc), timeZone)
  let candidate = midnightUtc - firstOffset
  const secondOffset = timeZoneOffsetMs(new Date(candidate), timeZone)
  if (secondOffset !== firstOffset) candidate = midnightUtc - secondOffset
  return new Date(candidate).toISOString()
}

/** RFC 9562 UUIDv7. IDs remain opaque to all clients. */
export function newId(): string {
  const bytes = randomBytes(16)
  const timestamp = BigInt(Date.now())
  for (let i = 0; i < 6; i += 1) {
    bytes[i] = Number((timestamp >> BigInt(8 * (5 - i))) & 0xffn)
  }
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x70
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80
  const hex = bytes.toString('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}
