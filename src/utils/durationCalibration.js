/**
 * Huddle — Completion History Calibration (WBS 3.3.1).
 *
 * Strictly client-side & owner-scoped:
 * - Stores lightweight duration records (`{ groupKey, course, category, estimatedMinutes, actualMinutes, completedAt }`)
 *   in `localStorage` keyed to the current user ID (never raw task titles or notes).
 * - Cleared automatically on sign-out so shared browsers never leak one account's habits to another.
 * - Requires at least 3 logged completions before suggesting an adjustment.
 */
import { readJSON, removeKey, STORAGE_KEYS, writeJSON } from './storage.js'

const MAX_RECORDS = 120
const MIN_SAMPLES = 3
const MIN_DIFF_MINUTES = 5

const CATEGORY_LABELS = {
  study: 'Study',
  submit: 'Submit',
  meeting: 'Meeting',
  chore: 'Chore',
  personal: 'Personal',
  task: 'To-do',
}

let activeUserId = 'local'

function normalizeUserId(userOrId) {
  if (!userOrId) return 'local'
  if (typeof userOrId === 'string') return userOrId.trim() || 'local'
  return String(userOrId.id || 'local').trim() || 'local'
}

function keyFor(userId = activeUserId) {
  return `${STORAGE_KEYS.durationCalibrationPrefix}.${normalizeUserId(userId)}`
}

function readRecords(userId = activeUserId) {
  const data = readJSON(keyFor(userId), [])
  return Array.isArray(data) ? data : []
}

function writeRecords(records, userId = activeUserId) {
  writeJSON(keyFor(userId), records.slice(-MAX_RECORDS))
}

function clampMinutes(value, fallback = 25) {
  const num = Number(value)
  if (!Number.isFinite(num) || num <= 0) return fallback
  return Math.max(5, Math.min(480, Math.round(num)))
}

function roundToFive(minutes) {
  return Math.max(5, Math.min(240, Math.round(minutes / 5) * 5))
}

function median(values) {
  if (!values.length) return 1
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid]
}

export function setDurationCalibrationUser(userOrId) {
  activeUserId = normalizeUserId(userOrId)
}

export function clearDurationCalibration(explicitUserId) {
  removeKey(keyFor(explicitUserId ?? activeUserId))
  if (explicitUserId) removeKey(keyFor('local'))
}

/**
 * Derives a compact grouping key for calibration:
 * - Course prefix (e.g. "IT 101" / "IT312" -> `course:it`, "IT courses")
 * - Fallback to category (e.g. `cat:study`, "Study tasks")
 */
export function deriveCalibrationKey({ course = '', category = '' } = {}) {
  const cleanCourse = String(course || '').trim()
  if (cleanCourse && cleanCourse.toLowerCase() !== 'general') {
    const prefixMatch = cleanCourse.match(/^([A-Za-z]{2,8})[\s-]?\d/)
    const rawPrefix = prefixMatch ? prefixMatch[1] : cleanCourse.split(/\s+/)[0]
    const token = rawPrefix.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 12)
    if (token.length >= 2) {
      return {
        groupKey: `course:${token}`,
        displayLabel: `${rawPrefix.toUpperCase()} courses`,
      }
    }
  }

  const cat = String(category || 'task').trim().toLowerCase()
  const safeCat = Object.hasOwn(CATEGORY_LABELS, cat) ? cat : 'task'
  return {
    groupKey: `cat:${safeCat}`,
    displayLabel: `${CATEGORY_LABELS[safeCat]} tasks`,
  }
}

/**
 * Logs one optional actual-duration completion sample for the active user.
 * Never logs task titles, descriptions, or notes.
 */
export function recordActualDuration({
  course = '',
  category = 'task',
  estimatedMinutes = 25,
  actualMinutes,
}) {
  const safeActual = Number(actualMinutes)
  if (!Number.isFinite(safeActual) || safeActual < 5 || safeActual > 480) return null

  const safeEstimate = clampMinutes(estimatedMinutes, 25)
  const { groupKey } = deriveCalibrationKey({ course, category })
  const entry = {
    groupKey,
    course: String(course || '').trim().slice(0, 32),
    category: String(category || 'task').trim().toLowerCase().slice(0, 16),
    estimatedMinutes: safeEstimate,
    actualMinutes: Math.round(safeActual),
    completedAt: new Date().toISOString(),
  }

  const next = [...readRecords(), entry]
  writeRecords(next)
  return entry
}

/**
 * Returns a gentle calibration suggestion when at least 3 completions exist for the
 * course/category and the rolling factor shifts the estimate by >= 5 minutes.
 */
export function getCalibrationSuggestion({
  course = '',
  category = 'task',
  currentEstimate = 25,
}) {
  const { groupKey, displayLabel } = deriveCalibrationKey({ course, category })
  const matches = readRecords().filter((entry) => entry?.groupKey === groupKey)
  if (matches.length < MIN_SAMPLES) return null

  const safeEstimate = clampMinutes(currentEstimate, 25)
  const recent = matches.slice(-12)
  const ratios = recent
    .map((entry) => {
      const est = clampMinutes(entry.estimatedMinutes, 25)
      const act = clampMinutes(entry.actualMinutes, est)
      return Math.max(0.5, Math.min(2.2, act / est))
    })
    .filter((value) => Number.isFinite(value))

  if (ratios.length < MIN_SAMPLES) return null

  const factor = median(ratios)
  const suggestedMinutes = roundToFive(safeEstimate * factor)
  if (Math.abs(suggestedMinutes - safeEstimate) < MIN_DIFF_MINUTES) {
    return null
  }

  return {
    groupKey,
    displayLabel,
    suggestedMinutes,
    sampleCount: matches.length,
    factor: Number(factor.toFixed(2)),
    message: `Usually takes ~${suggestedMinutes}m for ${displayLabel}`,
  }
}
