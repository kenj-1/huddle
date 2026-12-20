import { clockToMinutes, minutesToClock, normalizeClockTime } from './dates.js'

export function getPeriod(hhmm) {
  const clean = normalizeClockTime(hhmm, '09:00')
  const hour24 = Math.floor(clockToMinutes(clean, 9 * 60) / 60)
  return hour24 >= 12 ? 'PM' : 'AM'
}

export function formatDisplayTime12h(hhmm) {
  const clean = normalizeClockTime(hhmm, '09:00')
  const totalMin = clockToMinutes(clean, 9 * 60)
  const hour24 = Math.floor(totalMin / 60)
  const minute = totalMin % 60
  const period = hour24 >= 12 ? 'PM' : 'AM'
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12
  return `${hour12}:${String(minute).padStart(2, '0')} ${period}`
}

export function toggleTimePeriod(hhmm) {
  const clean = normalizeClockTime(hhmm, '09:00')
  const totalMin = clockToMinutes(clean, 9 * 60)
  const flipped = totalMin >= 720 ? totalMin - 720 : totalMin + 720
  return minutesToClock(flipped)
}

/**
 * Adds `deltaMinutes` to an `"HH:MM"` clock string, clamping at `23:59` so end times
 * never silently wrap past midnight into an invalid earlier time.
 */
export function addMinutesToClock(hhmm, deltaMinutes) {
  const startMin = clockToMinutes(normalizeClockTime(hhmm, '09:00'), 9 * 60)
  const clamped = Math.min(23 * 60 + 59, Math.max(0, startMin + Math.round(Number(deltaMinutes) || 0)))
  return minutesToClock(clamped)
}

/**
 * Parses flexible natural time strings into 24-hour `"HH:MM"`, or returns `null` if invalid.
 *
 * Examples (with `fallbackPeriod = 'PM'`):
 * - `'3'`, `'3p'`, `'3pm'`, `'3:00 pm'`, `'15'`, `'15:00'` -> `'15:00'`
 * - `'430'`, `'430p'`, `'4:30pm'`, `'1630'`, `'16:30'` -> `'16:30'`
 * - `'9a'`, `'9am'`, `'0900'` -> `'09:00'`
 */
export function parseFlexibleTime(rawInput, fallbackPeriod = 'AM') {
  if (typeof rawInput !== 'string') return null
  const cleaned = rawInput
    .trim()
    .toLowerCase()
    .replace(/\./g, '')
    .replace(/\s+/g, ' ')
  if (!cleaned) return null

  const match = cleaned.match(/^(\d{1,4})(?:\s*:\s*([0-5]\d))?\s*(am|pm|a|p)?$/)
  if (!match) return null

  const digits = match[1]
  const colonMins = match[2]
  const rawSuffix = match[3] || ''

  let hour
  let minute

  if (colonMins !== undefined) {
    if (digits.length > 2) return null
    hour = Number(digits)
    minute = Number(colonMins)
  } else if (digits.length <= 2) {
    hour = Number(digits)
    minute = 0
  } else if (digits.length === 3) {
    // e.g. '430' -> 4:30, '915' -> 9:15
    hour = Number(digits.slice(0, 1))
    minute = Number(digits.slice(1))
  } else {
    // e.g. '0900' -> 09:00, '1630' -> 16:30
    hour = Number(digits.slice(0, 2))
    minute = Number(digits.slice(2))
  }

  if (minute < 0 || minute > 59 || hour < 0 || hour > 23) return null

  const explicitAm = rawSuffix === 'a' || rawSuffix === 'am'
  const explicitPm = rawSuffix === 'p' || rawSuffix === 'pm'

  if (explicitAm || explicitPm) {
    if (hour < 1 || hour > 12) return null
    if (explicitAm) {
      hour = hour === 12 ? 0 : hour
    } else {
      hour = hour === 12 ? 12 : hour + 12
    }
  } else if (hour >= 1 && hour <= 12) {
    // Preserve current AM/PM state when user omits suffix (unless 4-digit leading zero like '0900').
    const isLeadingZero24 = digits.length === 4 && digits.startsWith('0')
    if (!isLeadingZero24) {
      if (fallbackPeriod === 'PM' && hour !== 12) {
        hour += 12
      } else if (fallbackPeriod === 'AM' && hour === 12) {
        hour = 0
      }
    }
  }

  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
}
