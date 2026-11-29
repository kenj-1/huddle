const DAY_MS = 24 * 60 * 60 * 1000

export const DAY_NAMES = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
]

export const SHORT_DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

// Monday-first ordering for weekly student schedules, keeping 0=Sun..6=Sat values intact.
export const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0]

export function startOfDay(date) {
  const result = new Date(date)
  result.setHours(0, 0, 0, 0)
  return result
}

export function addDays(date, days) {
  const result = new Date(date)
  result.setDate(result.getDate() + days)
  return result
}

export function isSameDay(a, b) {
  return startOfDay(a).getTime() === startOfDay(b).getTime()
}

export function dayDiff(date, now = new Date()) {
  return Math.round((startOfDay(date) - startOfDay(now)) / DAY_MS)
}

export function formatTime(date) {
  return new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(date)
}

/** Formats "09:00" or "09:00:00" → "9:00 AM". */
export function formatClockTime(hhmm) {
  if (!hhmm || typeof hhmm !== 'string') return ''
  const [hStr, mStr = '00'] = hhmm.split(':')
  const hours = Number(hStr)
  const minutes = Number(mStr)
  if (Number.isNaN(hours) || Number.isNaN(minutes)) return hhmm.slice(0, 5)
  const sample = new Date(2026, 0, 1, hours, minutes, 0, 0)
  return formatTime(sample)
}

export function formatTimeRange(startTime, endTime) {
  const start = formatClockTime(startTime)
  const end = formatClockTime(endTime)
  if (start && end) return `${start} – ${end}`
  return start || end || 'Time TBD'
}

/** Normalizes "9:00" or "09:00:00" → "09:00" for <input type="time"> and sorting. */
export function normalizeClockTime(value, fallback = '09:00') {
  if (!value || typeof value !== 'string') return fallback
  const match = value.trim().match(/^(\d{1,2}):(\d{2})/)
  if (!match) return fallback
  const hh = String(Math.min(23, Math.max(0, Number(match[1])))).padStart(2, '0')
  const mm = String(Math.min(59, Math.max(0, Number(match[2])))).padStart(2, '0')
  return `${hh}:${mm}`
}

export function clockMinutesBetween(startTime, endTime) {
  const [sh, sm] = normalizeClockTime(startTime, '00:00').split(':').map(Number)
  const [eh, em] = normalizeClockTime(endTime, '00:00').split(':').map(Number)
  const diff = eh * 60 + em - (sh * 60 + sm)
  return diff > 0 ? diff : 0
}

export function formatDayLabel(date, now = new Date()) {
  const diff = dayDiff(date, now)
  if (diff === 0) return 'Today'
  if (diff === 1) return 'Tomorrow'
  if (diff === -1) return 'Yesterday'
  if (diff > 1 && diff < 7) return new Intl.DateTimeFormat(undefined, { weekday: 'long' }).format(date)
  return new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric' }).format(date)
}

/** "Today · 5:00 PM", "Friday", "Tue, Dec 8" — or null when there is no date. */
export function formatDue(value, hasTime, now = new Date()) {
  if (!value) return null
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return null
  const day = formatDayLabel(date, now)
  return hasTime ? `${day} · ${formatTime(date)}` : day
}

export function formatLongDate(date) {
  return new Intl.DateTimeFormat(undefined, { weekday: 'long', month: 'long', day: 'numeric' }).format(date)
}

/** 95 → "1h 35m", 25 → "25m", 120 → "2h". */
export function formatMinutes(totalMinutes) {
  const minutes = Math.max(0, Math.round(Number(totalMinutes) || 0))
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  if (hours === 0) return `${rest}m`
  return rest === 0 ? `${hours}h` : `${hours}h ${rest}m`
}

/** Converts an ISO date to local YYYY-MM-DD for <input type="date">. */
export function toDateInputValue(isoValue) {
  if (!isoValue) return ''
  const date = new Date(isoValue)
  if (Number.isNaN(date.getTime())) return ''
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

/** Converts an ISO date to local HH:MM for <input type="time"> when hasTime is true. */
export function toTimeInputValue(isoValue, hasTime) {
  if (!isoValue || !hasTime) return ''
  const date = new Date(isoValue)
  if (Number.isNaN(date.getTime())) return ''
  const h = String(date.getHours()).padStart(2, '0')
  const m = String(date.getMinutes()).padStart(2, '0')
  return `${h}:${m}`
}

/** Combines local YYYY-MM-DD and optional HH:MM into { dueAt: ISOString|null, hasTime: boolean }. */
export function combineDateAndTime(dateValue, timeValue) {
  if (!dateValue) return { dueAt: null, hasTime: false }
  const [y, m, d] = dateValue.split('-').map(Number)
  if (!y || !m || !d) return { dueAt: null, hasTime: false }
  const hasTime = Boolean(timeValue && /^\d{1,2}:\d{2}$/.test(timeValue))
  const [hh, mm] = hasTime ? timeValue.split(':').map(Number) : [0, 0]
  const combined = new Date(y, m - 1, d, hh, mm, 0, 0)
  return { dueAt: combined.toISOString(), hasTime }
}

/** Local YYYY-MM-DD key for calendar bucketing. */
export function toDateKey(value) {
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

export function parseDateKey(dateKey) {
  if (!dateKey || typeof dateKey !== 'string') return startOfDay(new Date())
  const [y, m, d] = dateKey.split('-').map(Number)
  if (!y || !m || !d) return startOfDay(new Date())
  return new Date(y, m - 1, d, 0, 0, 0, 0)
}

/** Monday 00:00 of the week containing `date`. */
export function startOfWeekMonday(date) {
  const day = startOfDay(date)
  const dow = day.getDay() // 0 Sun .. 6 Sat
  const diffToMonday = dow === 0 ? -6 : 1 - dow
  return addDays(day, diffToMonday)
}

/** 7 local Dates (Mon → Sun) for the week containing `anchorDate`. */
export function buildWeekDays(anchorDate) {
  const monday = startOfWeekMonday(anchorDate)
  return Array.from({ length: 7 }, (_, idx) => addDays(monday, idx))
}

/** 35 or 42 Monday-first cells `{ date, dateKey, inMonth }` covering `year` and `month` (0–11). */
export function buildMonthGrid(year, month) {
  const firstOfMonth = new Date(year, month, 1, 0, 0, 0, 0)
  const lastOfMonth = new Date(year, month + 1, 0, 0, 0, 0, 0)
  const gridStart = startOfWeekMonday(firstOfMonth)
  const totalDaysInSpan = Math.round((lastOfMonth - gridStart) / DAY_MS) + 1
  const cellCount = totalDaysInSpan > 35 ? 42 : 35
  return Array.from({ length: cellCount }, (_, idx) => {
    const cellDate = addDays(gridStart, idx)
    return {
      date: cellDate,
      dateKey: toDateKey(cellDate),
      inMonth: cellDate.getMonth() === month && cellDate.getFullYear() === year,
    }
  })
}

export function formatMonthYearLabel(date) {
  return new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' }).format(date)
}

export function formatWeekRangeLabel(anchorDate) {
  const monday = startOfWeekMonday(anchorDate)
  const sunday = addDays(monday, 6)
  const sameMonth = monday.getMonth() === sunday.getMonth()
  const startFmt = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }).format(monday)
  const endFmt = new Intl.DateTimeFormat(
    undefined,
    sameMonth ? { day: 'numeric' } : { month: 'short', day: 'numeric' },
  ).format(sunday)
  return `${startFmt} – ${endFmt}`
}

/** Converts minutes since 00:00 (e.g. 570) to "09:30". */
export function minutesToClock(totalMinutes) {
  const clamped = Math.max(0, Math.min(24 * 60, Math.round(Number(totalMinutes) || 0)))
  const hh = String(Math.floor(clamped / 60) % 24).padStart(2, '0')
  const mm = String(clamped % 60).padStart(2, '0')
  return `${hh}:${mm}`
}

/** Converts "09:30" or "09:30:00" to minutes since 00:00 (570). */
export function clockToMinutes(hhmm, fallback = 0) {
  if (!hhmm || typeof hhmm !== 'string') return fallback
  const match = hhmm.trim().match(/^(\d{1,2}):(\d{2})/)
  if (!match) return fallback
  const hh = Math.min(23, Math.max(0, Number(match[1])))
  const mm = Math.min(59, Math.max(0, Number(match[2])))
  return hh * 60 + mm
}
