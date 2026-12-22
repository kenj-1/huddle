/**
 * Huddle — Opt-In Quiet Hours, Transition Window & Anti-Nag Policy (WBS 3.2.1).
 *
 * Strictly client-side, ₱0 budget, zero push servers:
 * - Suppresses alerts during sleep, quiet hours, active recurring classes/commitments,
 *   and scheduled focus blocks.
 * - Enforces a configurable daily nudge cap (default max 3/day) and respects Level 0 (Silent).
 * - Keeps all reminder copy warm, conversational, and anti-shame (never "OVERDUE").
 * - Persists lightweight daily history in owner-scoped `localStorage` (cleared on sign-out).
 */
import { clockToMinutes, formatClockTime, isSameDay, toDateKey } from './dates.js'
import { readJSON, removeKey, STORAGE_KEYS, writeJSON } from './storage.js'

export const DEFAULT_DAILY_NUDGE_CAP = 3
export const DAILY_NUDGE_CAP_OPTIONS = [1, 2, 3, 5]

let activeUserId = 'local'

function normalizeUserId(userOrId) {
  if (!userOrId) return 'local'
  if (typeof userOrId === 'string') return userOrId.trim() || 'local'
  return String(userOrId.id || 'local').trim() || 'local'
}

function historyKey(userId = activeUserId) {
  return `${STORAGE_KEYS.reminderHistoryPrefix}.${normalizeUserId(userId)}`
}

export function setReminderHistoryUser(userOrId) {
  activeUserId = normalizeUserId(userOrId)
}

export function clearReminderHistory(explicitUserId) {
  removeKey(historyKey(explicitUserId ?? activeUserId))
  if (explicitUserId) removeKey(historyKey('local'))
}

export function readReminderHistory(userId = activeUserId) {
  const raw = readJSON(historyKey(userId), null)
  if (!raw || typeof raw !== 'object') {
    return { dateKey: '', sentTaskIds: [], sentCount: 0, dismissedTaskIds: [] }
  }
  return {
    dateKey: typeof raw.dateKey === 'string' ? raw.dateKey : '',
    sentTaskIds: Array.isArray(raw.sentTaskIds) ? raw.sentTaskIds : [],
    sentCount: Number.isFinite(Number(raw.sentCount)) ? Number(raw.sentCount) : 0,
    dismissedTaskIds: Array.isArray(raw.dismissedTaskIds) ? raw.dismissedTaskIds : [],
  }
}

export function recordReminderSent(taskId, now = new Date()) {
  const todayKey = toDateKey(now)
  const prev = readReminderHistory()
  const base =
    prev.dateKey === todayKey
      ? prev
      : { dateKey: todayKey, sentTaskIds: [], sentCount: 0, dismissedTaskIds: [] }
  const id = String(taskId || '')
  const sentTaskIds = id && !base.sentTaskIds.includes(id)
    ? [...base.sentTaskIds, id]
    : base.sentTaskIds
  const next = {
    ...base,
    dateKey: todayKey,
    sentTaskIds,
    sentCount: base.sentCount + 1,
  }
  writeJSON(historyKey(), next)
  return next
}

export function recordReminderDismissed(taskId, now = new Date()) {
  const todayKey = toDateKey(now)
  const prev = readReminderHistory()
  const base =
    prev.dateKey === todayKey
      ? prev
      : { dateKey: todayKey, sentTaskIds: [], sentCount: 0, dismissedTaskIds: [] }
  const id = String(taskId || '')
  const dismissedTaskIds = id && !base.dismissedTaskIds.includes(id)
    ? [...base.dismissedTaskIds, id]
    : base.dismissedTaskIds
  const next = { ...base, dateKey: todayKey, dismissedTaskIds }
  writeJSON(historyKey(), next)
  return next
}

/** Handles both same-day (`13:00`–`14:30`) and overnight (`22:00`–`08:00`) windows. */
export function isMinuteInClockRange(currentMinutes, startClock, endClock) {
  const start = clockToMinutes(startClock)
  const end = clockToMinutes(endClock)
  if (start === null || end === null || start === end) return false
  if (start < end) {
    return currentMinutes >= start && currentMinutes < end
  }
  return currentMinutes >= start || currentMinutes < end
}

/**
 * Returns `true` when `date` falls inside sleep hours, enabled quiet hours,
 * an active recurring class/commitment, or a scheduled focus block.
 */
export function isInQuietOrBusyWindow(
  date = new Date(),
  profile = {},
  recurringCommitments = [],
  tasks = [],
) {
  const now = date instanceof Date ? date : new Date(date)
  if (Number.isNaN(now.getTime())) return false

  const currentMinutes = now.getHours() * 60 + now.getMinutes()
  const sleepStart = profile?.sleepStart ?? profile?.sleep_start ?? '23:00'
  const sleepEnd = profile?.sleepEnd ?? profile?.sleep_end ?? '07:00'
  if (isMinuteInClockRange(currentMinutes, sleepStart, sleepEnd)) {
    return true
  }

  const quietEnabled = Boolean(profile?.quietHoursEnabled ?? profile?.quiet_hours_enabled ?? true)
  if (quietEnabled) {
    const quietStart = profile?.quietHoursStart ?? profile?.quiet_hours_start ?? '22:00'
    const quietEnd = profile?.quietHoursEnd ?? profile?.quiet_hours_end ?? '08:00'
    if (isMinuteInClockRange(currentMinutes, quietStart, quietEnd)) {
      return true
    }
  }

  const dayOfWeek = now.getDay()
  for (const item of Array.isArray(recurringCommitments) ? recurringCommitments : []) {
    if (!item || item.isActive === false || item.is_active === false) continue
    const dow = Number(item.dayOfWeek ?? item.day_of_week)
    if (dow !== dayOfWeek) continue
    const start = item.startTime ?? item.start_time
    const end = item.endTime ?? item.end_time
    if (isMinuteInClockRange(currentMinutes, start, end)) {
      return true
    }
  }

  const nowMs = now.getTime()
  for (const task of Array.isArray(tasks) ? tasks : []) {
    if (!task || task.status === 'done' || task.status === 'dropped') continue
    const startIso = task.scheduledStart ?? task.scheduled_start
    const endIso = task.scheduledEnd ?? task.scheduled_end
    if (!startIso || !endIso) continue
    const startMs = Date.parse(startIso)
    const endMs = Date.parse(endIso)
    if (Number.isFinite(startMs) && Number.isFinite(endMs) && nowMs >= startMs && nowMs < endMs) {
      return true
    }
  }

  return false
}

/**
 * Enforces anti-nag daily cap and skips tasks/profiles set to Level 0 (Silent).
 */
export function canSendNotification({
  task,
  history = null,
  maxDaily = DEFAULT_DAILY_NUDGE_CAP,
  profileRoughness = 1,
  now = new Date(),
} = {}) {
  if (!task || task.status === 'done' || task.status === 'dropped') return false
  if (Number(profileRoughness) === 0) return false
  const taskRoughness = task.roughnessLevel ?? task.roughness_level
  if (taskRoughness !== undefined && taskRoughness !== null && Number(taskRoughness) === 0) {
    return false
  }

  const todayKey = toDateKey(now instanceof Date ? now : new Date(now))
  const safeHistory = history || readReminderHistory()
  const cap = Math.max(1, Number(maxDaily) || DEFAULT_DAILY_NUDGE_CAP)

  if (safeHistory.dateKey === todayKey) {
    if ((safeHistory.sentCount || 0) >= cap) return false
    const id = String(task.id || '')
    if (id && safeHistory.dismissedTaskIds?.includes(id)) return false
    if (id && safeHistory.sentTaskIds?.includes(id)) return false
  }

  return true
}

/**
 * Builds a calm, non-shaming daily summary of today's confirmed count,
 * next transition anchor, and optional gentle capacity cue.
 */
export function buildDailySummary(
  tasks = [],
  recurringCommitments = [],
  date = new Date(),
  maxDailyMinutes = 240,
) {
  const now = date instanceof Date ? date : new Date(date)
  const safeTasks = Array.isArray(tasks) ? tasks : []
  const activeToday = safeTasks.filter((task) => {
    if (!task || task.status === 'done' || task.status === 'dropped') return false
    if (!task.dueAt) return false
    const dueDate = new Date(task.dueAt)
    return !Number.isNaN(dueDate.getTime()) && isSameDay(dueDate, now)
  })

  const confirmedTasks = activeToday.filter((t) => t.certainty !== 'maybe')
  const maybeCount = activeToday.length - confirmedTasks.length
  const totalPlannedMinutes = activeToday.reduce(
    (sum, t) => sum + (Number(t.estimatedMinutes) || 25),
    0,
  )
  const isHeavyPace = totalPlannedMinutes > (Number(maxDailyMinutes) || 240)

  const currentMinutes = now.getHours() * 60 + now.getMinutes()
  const dayOfWeek = now.getDay()
  const upcomingCommitment = (Array.isArray(recurringCommitments) ? recurringCommitments : [])
    .filter((c) => c && c.isActive !== false && Number(c.dayOfWeek ?? c.day_of_week) === dayOfWeek)
    .map((c) => ({
      ...c,
      endMins: clockToMinutes(c.endTime ?? c.end_time),
    }))
    .filter((c) => c.endMins !== null && c.endMins >= currentMinutes)
    .sort((a, b) => a.endMins - b.endMins)[0]

  const nextAnchor = upcomingCommitment
    ? `Right after ${upcomingCommitment.title} (${formatClockTime(upcomingCommitment.endTime ?? upcomingCommitment.end_time)})`
    : 'When you finish your current block'

  const countLabel =
    confirmedTasks.length === 0
      ? 'Your day looks wide open right now.'
      : `${confirmedTasks.length} confirmed ${confirmedTasks.length === 1 ? 'task' : 'tasks'} for today${
          maybeCount > 0 ? ` (${maybeCount} maybe)` : ''
        }.`

  const capacityCue = isHeavyPace
    ? 'Today looks a little full — totally fine to trim one Maybe item or move it to tomorrow.'
    : totalPlannedMinutes > 0
      ? `About ${Math.round(totalPlannedMinutes)}m planned — steady pace.`
      : 'Pick one calm starter step whenever you’re ready.'

  return {
    dateKey: toDateKey(now),
    confirmedCount: confirmedTasks.length,
    maybeCount,
    totalPlannedMinutes,
    isHeavyPace,
    nextAnchor,
    countLabel,
    capacityCue,
    message: `${countLabel} ${capacityCue}`,
  }
}

/**
 * Conversational, non-shaming transition copy referencing `transition_anchor` when available.
 * Never outputs "OVERDUE" or guilt phrasing.
 */
export function formatReminderCopy(task) {
  if (!task) {
    return {
      title: 'Ready for a calm 15m step?',
      body: 'Pick one small task whenever you have a breather.',
    }
  }
  const anchor = String(task.transitionAnchor ?? task.transition_anchor ?? '').trim()
  const starter = String(task.starterStepText ?? task.starter_step_text ?? '').trim()
  const mins = Math.min(25, Number(task.estimatedMinutes) || 15)

  return {
    title: task.title ? `When you have ${mins}m: ${task.title}` : 'Gentle check-in',
    body: anchor
      ? `${anchor} — a calm moment to get started.`
      : starter
        ? `Easy first step: ${starter}`
        : `No rush. You can start for ${mins}m, move it to later, or let it go.`,
  }
}

/** Progressive local notification via Service Worker `showNotification` (no push server). */
export async function tryShowLocalNotification(title, body, tag = 'huddle-gentle-reminder') {
  if (typeof window === 'undefined' || !('Notification' in window)) return false
  if (Notification.permission !== 'granted') return false

  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.ready
      if (reg && typeof reg.showNotification === 'function') {
        await reg.showNotification(title, {
          body,
          tag,
          icon: '/pwa-192x192.png',
          badge: '/pwa-192x192.png',
          renotify: false,
        })
        return true
      }
    }
    new Notification(title, { body, tag, icon: '/pwa-192x192.png' })
    return true
  } catch {
    return false
  }
}
