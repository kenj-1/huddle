/**
 * Huddle — Pure Client-Side Conflict-Free Auto-Scheduler & Workload Evaluator
 * (Phase 3, Step 4 — WBS 2.3.1 & WBS 2.3.2).
 *
 * Guardrails (AGENTS.md & SECURITY.md):
 * - 100% in-browser computation: zero extra API calls, zero paid backend services.
 * - Privacy-preserving: operates strictly on the current user's loaded tasks, commitments,
 *   and profile guardrails; never alters `visibility` or `shared_space_id`.
 * - Zero overlaps: respects sleep hours, active `recurringCommitments`, already-scheduled tasks,
 *   and `break_buffer_minutes` between focus blocks.
 */

import {
  addDays,
  clockToMinutes,
  formatDayLabel,
  formatTimeRange,
  isSameDay,
  minutesToClock,
  normalizeClockTime,
  startOfDay,
  toDateKey,
} from './dates.js'

const DAY_MINUTES = 24 * 60
const DEFAULT_SLEEP_START = '23:00'
const DEFAULT_SLEEP_END = '07:00'
const DEFAULT_MAX_DAILY_MINUTES = 240
const DEFAULT_SESSION_MINUTES = 25
const DEFAULT_BREAK_MINUTES = 10
const MIN_TAIL_CHUNK_MINUTES = 10
const SNAP_STEP_MINUTES = 5

const INACTIVE_TASK_STATUSES = new Set([
  'done',
  'completed',
  'complete',
  'dropped',
  'not_doing',
  'cancelled',
  'canceled',
  'archived',
])

function clampNumber(raw, min, max, fallback) {
  const num = Number(raw)
  if (!Number.isFinite(num)) return fallback
  return Math.min(max, Math.max(min, Math.round(num)))
}

export function resolveSchedulerGuardrails(profile = {}) {
  const safe = profile && typeof profile === 'object' ? profile : {}
  const sleepStart = normalizeClockTime(
    safe.sleepStart ?? safe.sleep_start,
    DEFAULT_SLEEP_START,
  )
  const sleepEnd = normalizeClockTime(
    safe.sleepEnd ?? safe.sleep_end,
    DEFAULT_SLEEP_END,
  )
  const maxDailyMinutes = clampNumber(
    safe.maxDailyWorkloadMinutes ?? safe.max_daily_workload_minutes,
    60,
    720,
    DEFAULT_MAX_DAILY_MINUTES,
  )
  const preferredSessionMinutes = clampNumber(
    safe.preferredSessionMinutes ?? safe.preferred_session_minutes,
    15,
    180,
    DEFAULT_SESSION_MINUTES,
  )
  const breakBufferMinutes = clampNumber(
    safe.breakBufferMinutes ?? safe.break_buffer_minutes,
    0,
    60,
    DEFAULT_BREAK_MINUTES,
  )

  return {
    sleepStart,
    sleepEnd,
    maxDailyMinutes,
    preferredSessionMinutes,
    breakBufferMinutes,
  }
}

export function mergeBusyIntervals(intervals) {
  const valid = intervals
    .map(([s, e]) => [
      Math.max(0, Math.min(DAY_MINUTES, Math.floor(s))),
      Math.max(0, Math.min(DAY_MINUTES, Math.ceil(e))),
    ])
    .filter(([s, e]) => e > s)
    .sort((a, b) => a[0] - b[0] || a[1] - b[1])

  if (valid.length <= 1) return valid
  const merged = [[valid[0][0], valid[0][1]]]
  for (let i = 1; i < valid.length; i += 1) {
    const prev = merged[merged.length - 1]
    const [curStart, curEnd] = valid[i]
    if (curStart <= prev[1]) {
      prev[1] = Math.max(prev[1], curEnd)
    } else {
      merged.push([curStart, curEnd])
    }
  }
  return merged
}

export function invertBusyToFreeGaps(mergedBusy) {
  const gaps = []
  let cursor = 0
  for (const [bStart, bEnd] of mergedBusy) {
    if (bStart > cursor) {
      gaps.push([cursor, bStart])
    }
    cursor = Math.max(cursor, bEnd)
  }
  if (cursor < DAY_MINUTES) {
    gaps.push([cursor, DAY_MINUTES])
  }
  return gaps
}

function buildSleepIntervals(sleepStart, sleepEnd) {
  const startMin = clockToMinutes(sleepStart, 23 * 60)
  const endMin = clockToMinutes(sleepEnd, 7 * 60)
  if (startMin === endMin) return []
  if (startMin > endMin) {
    return [
      [0, endMin],
      [startMin, DAY_MINUTES],
    ]
  }
  return [[startMin, endMin]]
}

function isActiveTask(task) {
  if (!task || typeof task !== 'object') return false
  const status = String(task.status ?? 'open').trim().toLowerCase()
  return !INACTIVE_TASK_STATUSES.has(status)
}

function parseIsoOrNull(raw) {
  if (!raw) return null
  const date = raw instanceof Date ? raw : new Date(raw)
  return Number.isNaN(date.getTime()) ? null : date
}

function resolveTaskEstimatedMinutes(task, fallbackMinutes) {
  const raw = Number(task.estimatedMinutes ?? task.estimated_minutes)
  if (Number.isFinite(raw) && raw > 0) {
    return Math.min(480, Math.max(5, Math.round(raw)))
  }
  return fallbackMinutes
}

/**
 * Splits a task's total estimated duration into `preferredSessionMinutes` chunks,
 * merging any tiny `< 10m` tail into the previous chunk so no micro-fragments appear.
 */
export function splitIntoSessionChunks(totalMinutes, preferredSessionMinutes) {
  const total = Math.max(5, Math.round(Number(totalMinutes) || preferredSessionMinutes))
  const pref = Math.max(15, Math.round(Number(preferredSessionMinutes) || DEFAULT_SESSION_MINUTES))

  if (total <= pref + (MIN_TAIL_CHUNK_MINUTES - 1)) {
    return [total]
  }

  const chunks = []
  let remaining = total
  while (remaining > 0) {
    if (remaining <= pref) {
      if (chunks.length > 0 && remaining < MIN_TAIL_CHUNK_MINUTES) {
        chunks[chunks.length - 1] += remaining
      } else {
        chunks.push(remaining)
      }
      remaining = 0
    } else if (remaining - pref < MIN_TAIL_CHUNK_MINUTES) {
      chunks.push(remaining)
      remaining = 0
    } else {
      chunks.push(pref)
      remaining -= pref
    }
  }
  return chunks
}

function resolveDeadlineCutoffMs(task, anchorDayStart, now) {
  const dueDate = parseIsoOrNull(task.dueAt ?? task.due_at ?? task.due_date)
  if (!dueDate) return null

  const explicitHasTime = task.hasTime ?? task.has_time
  const hasTime =
    typeof explicitHasTime === 'boolean'
      ? explicitHasTime
      : dueDate.getHours() !== 0 || dueDate.getMinutes() !== 0

  const effectiveDueMs = hasTime
    ? dueDate.getTime()
    : addDays(startOfDay(dueDate), 1).getTime() - 1000

  // Carried-over tasks whose deadline already passed remain schedulable without artificial rejection.
  if (effectiveDueMs <= Math.max(now.getTime(), anchorDayStart.getTime())) {
    return null
  }
  return effectiveDueMs
}

function compareUnscheduledTasks(a, b) {
  // 1. Tasks with explicit due dates before undated tasks; earlier due dates first.
  if (a.sortDueMs !== null && b.sortDueMs !== null && a.sortDueMs !== b.sortDueMs) {
    return a.sortDueMs - b.sortDueMs
  }
  if ((a.sortDueMs !== null) !== (b.sortDueMs !== null)) {
    return a.sortDueMs !== null ? -1 : 1
  }

  // 2. Confirmed before Maybe.
  const aMaybe = a.certainty === 'maybe'
  const bMaybe = b.certainty === 'maybe'
  if (aMaybe !== bMaybe) return aMaybe ? 1 : -1

  // 3. In-progress tasks before open tasks.
  const aStarted = a.status === 'started'
  const bStarted = b.status === 'started'
  if (aStarted !== bStarted) return aStarted ? -1 : 1

  // 4. Deterministic fallback.
  return String(a.createdAt || '').localeCompare(String(b.createdAt || '')) || a.title.localeCompare(b.title)
}

function snapUpMinutes(min, step = SNAP_STEP_MINUTES) {
  return Math.ceil(min / step) * step
}

function dateAtDayMinute(dayDate, minuteOfDay) {
  const result = new Date(dayDate)
  result.setHours(Math.floor(minuteOfDay / 60), minuteOfDay % 60, 0, 0)
  return result
}

/**
 * Computes conflict-free focus blocks and per-day workload / overload metrics.
 *
 * @param {object} params
 * @param {Array} params.activeTasks
 * @param {Array} params.recurringCommitments
 * @param {object} params.profile
 * @param {Date|string} [params.startDate]
 * @param {number} [params.daysCount=3]
 * @param {Date} [params.now]
 */
export function buildAutoSchedule({
  activeTasks = [],
  recurringCommitments = [],
  profile = {},
  startDate = new Date(),
  daysCount = 3,
  now = new Date(),
} = {}) {
  const guardrails = resolveSchedulerGuardrails(profile)
  const cleanDaysCount = clampNumber(daysCount, 1, 14, 3)
  const anchorStart = startOfDay(startDate instanceof Date ? startDate : new Date(startDate))
  const windowEndMs = addDays(anchorStart, cleanDaysCount).getTime()

  const openTasks = (Array.isArray(activeTasks) ? activeTasks : []).filter(isActiveTask)
  const activeCommitments = (Array.isArray(recurringCommitments) ? recurringCommitments : []).filter(
    (item) => item && item.isActive !== false && item.is_active !== false,
  )

  const alreadyScheduledWindows = []
  const unscheduledCandidates = []

  for (const task of openTasks) {
    const estMinutes = resolveTaskEstimatedMinutes(task, guardrails.preferredSessionMinutes)
    const schedStart = parseIsoOrNull(task.scheduledStart ?? task.scheduled_start)
    const rawSchedEnd = parseIsoOrNull(task.scheduledEnd ?? task.scheduled_end)
    const schedEnd =
      schedStart && rawSchedEnd && rawSchedEnd > schedStart
        ? rawSchedEnd
        : schedStart
          ? new Date(schedStart.getTime() + estMinutes * 60_000)
          : null

    // Treat future or today-active scheduled tasks as fixed busy blocks; carried-over past blocks re-enter the pool.
    const hasCurrentSchedule = Boolean(
      schedStart && schedEnd && schedEnd.getTime() > anchorStart.getTime(),
    )

    if (hasCurrentSchedule) {
      alreadyScheduledWindows.push({
        taskId: String(task.id),
        title: String(task.title || 'Scheduled task'),
        certainty: task.certainty === 'maybe' ? 'maybe' : 'confirmed',
        start: schedStart,
        end: schedEnd,
      })
      continue
    }

    const rawDue = parseIsoOrNull(task.dueAt ?? task.due_at ?? task.due_date)
    const explicitHasTime = task.hasTime ?? task.has_time
    const hasTime =
      typeof explicitHasTime === 'boolean'
        ? explicitHasTime
        : Boolean(rawDue && (rawDue.getHours() !== 0 || rawDue.getMinutes() !== 0))
    const sortDueMs = rawDue
      ? hasTime
        ? rawDue.getTime()
        : addDays(startOfDay(rawDue), 1).getTime() - 1000
      : null

    unscheduledCandidates.push({
      rawTask: task,
      taskId: String(task.id),
      title: String(task.title || 'Untitled task'),
      category: task.category || null,
      course: task.course ?? task.course_or_subject ?? null,
      certainty: task.certainty === 'maybe' ? 'maybe' : 'confirmed',
      status: String(task.status || 'open').toLowerCase(),
      dueAt: rawDue ? rawDue.toISOString() : null,
      hasTime,
      sortDueMs,
      deadlineCutoffMs: resolveDeadlineCutoffMs(task, anchorStart, now),
      estimatedMinutes: estMinutes,
      createdAt: task.createdAt ?? task.created_at ?? '',
    })
  }

  unscheduledCandidates.sort(compareUnscheduledTasks)

  // Initialize per-day schedule state.
  const sleepIntervals = buildSleepIntervals(guardrails.sleepStart, guardrails.sleepEnd)
  const days = []

  for (let offset = 0; offset < cleanDaysCount; offset += 1) {
    const dayDate = addDays(anchorStart, offset)
    const dayStartMs = dayDate.getTime()
    const dayEndMs = addDays(dayDate, 1).getTime()
    const dateKey = toDateKey(dayDate)
    const dow = dayDate.getDay()

    const fixedBusy = [...sleepIntervals]
    let classMinutes = 0
    let existingScheduledMinutes = 0

    // Block already-elapsed clock time on Today (with a small 5-minute breathing margin).
    if (dayEndMs <= now.getTime()) {
      fixedBusy.push([0, DAY_MINUTES])
    } else if (isSameDay(dayDate, now)) {
      const nowMin = now.getHours() * 60 + now.getMinutes()
      const cutoff = Math.min(DAY_MINUTES, snapUpMinutes(nowMin + 5, 15))
      if (cutoff > 0) fixedBusy.push([0, cutoff])
    }

    // Active recurring classes / shifts / org commitments on this weekday.
    for (const commitment of activeCommitments) {
      if (Number(commitment.dayOfWeek ?? commitment.day_of_week) !== dow) continue
      const cStart = clockToMinutes(commitment.startTime ?? commitment.start_time, 0)
      const cEnd = clockToMinutes(commitment.endTime ?? commitment.end_time, 0)
      if (cEnd > cStart) {
        fixedBusy.push([cStart, cEnd])
        classMinutes += cEnd - cStart
      }
    }

    // Already-scheduled tasks overlapping this day.
    for (const win of alreadyScheduledWindows) {
      const ovStart = Math.max(dayStartMs, win.start.getTime())
      const ovEnd = Math.min(dayEndMs, win.end.getTime())
      if (ovEnd > ovStart) {
        const sMin = Math.floor((ovStart - dayStartMs) / 60_000)
        const eMin = Math.ceil((ovEnd - dayStartMs) / 60_000)
        existingScheduledMinutes += Math.max(0, eMin - sMin)
        // Reserve break buffer right after existing focus blocks so new suggestions don't collide back-to-back.
        fixedBusy.push([sMin, Math.min(DAY_MINUTES, eMin + guardrails.breakBufferMinutes)])
      }
    }

    const mergedFixedBusy = mergeBusyIntervals(fixedBusy)
    const initialFreeGaps = invertBusyToFreeGaps(mergedFixedBusy)
    const initialFreeMinutes = initialFreeGaps.reduce((sum, [s, e]) => sum + (e - s), 0)

    days.push({
      offset,
      dayDate,
      dayStartMs,
      dayEndMs,
      dateKey,
      dayLabel: formatDayLabel(dayDate, now),
      fixedBusy: mergedFixedBusy,
      workingBusy: mergedFixedBusy.map(([s, e]) => [s, e]),
      classMinutes,
      existingScheduledMinutes,
      proposedMinutes: 0,
      initialFreeMinutes,
    })
  }

  function findSlotForChunk(chunkMinutes, minAfterMs, deadlineCutoffMs, enforceDailyCap) {
    for (const day of days) {
      if (deadlineCutoffMs !== null && day.dayStartMs >= deadlineCutoffMs) {
        break
      }
      if (
        enforceDailyCap &&
        day.existingScheduledMinutes + day.proposedMinutes + chunkMinutes >
          guardrails.maxDailyMinutes
      ) {
        continue
      }

      const gaps = invertBusyToFreeGaps(day.workingBusy)
      for (const [gapStart, gapEnd] of gaps) {
        let candidateStart = snapUpMinutes(gapStart, SNAP_STEP_MINUTES)
        if (minAfterMs > day.dayStartMs) {
          const minAfterInDay = snapUpMinutes(
            Math.ceil((minAfterMs - day.dayStartMs) / 60_000),
            SNAP_STEP_MINUTES,
          )
          candidateStart = Math.max(candidateStart, minAfterInDay)
        }

        const candidateEnd = candidateStart + chunkMinutes
        if (candidateEnd > gapEnd) continue

        const endDate = dateAtDayMinute(day.dayDate, candidateEnd)
        if (deadlineCutoffMs !== null && endDate.getTime() > deadlineCutoffMs) {
          continue
        }

        const startDateObj = dateAtDayMinute(day.dayDate, candidateStart)
        return {
          dayOffset: day.offset,
          dateKey: day.dateKey,
          dayLabel: day.dayLabel,
          startMin: candidateStart,
          endMin: candidateEnd,
          startDate: startDateObj,
          endDate,
        }
      }
    }
    return null
  }

  function attemptPlaceTask(candidate, enforceDailyCap) {
    const chunkSizes = splitIntoSessionChunks(
      candidate.estimatedMinutes,
      guardrails.preferredSessionMinutes,
    )
    const snapshotBusy = days.map((d) => d.workingBusy.map(([s, e]) => [s, e]))
    const snapshotProposed = days.map((d) => d.proposedMinutes)

    const placements = []
    let minNextStartMs = anchorStart.getTime()

    for (let idx = 0; idx < chunkSizes.length; idx += 1) {
      const chunkMins = chunkSizes[idx]
      const slot = findSlotForChunk(
        chunkMins,
        minNextStartMs,
        candidate.deadlineCutoffMs,
        enforceDailyCap,
      )
      if (!slot) {
        // Roll back partial placements so unplaceable tasks never leave orphaned fragments.
        for (let dIdx = 0; dIdx < days.length; dIdx += 1) {
          days[dIdx].workingBusy = snapshotBusy[dIdx]
          days[dIdx].proposedMinutes = snapshotProposed[dIdx]
        }
        return null
      }

      const targetDay = days[slot.dayOffset]
      targetDay.workingBusy = mergeBusyIntervals([
        ...targetDay.workingBusy,
        [slot.startMin, Math.min(DAY_MINUTES, slot.endMin + guardrails.breakBufferMinutes)],
      ])
      targetDay.proposedMinutes += chunkMins
      minNextStartMs =
        slot.endDate.getTime() + guardrails.breakBufferMinutes * 60_000

      const startClock = minutesToClock(slot.startMin)
      const endClock = minutesToClock(slot.endMin)
      placements.push({
        id: `${candidate.taskId}:chunk-${idx + 1}`,
        taskId: candidate.taskId,
        title: candidate.title,
        category: candidate.category,
        course: candidate.course,
        certainty: candidate.certainty,
        dueAt: candidate.dueAt,
        hasTime: candidate.hasTime,
        dateKey: slot.dateKey,
        dayLabel: slot.dayLabel,
        startMinutes: slot.startMin,
        endMinutes: slot.endMin,
        startClock,
        endClock,
        rangeLabel: formatTimeRange(startClock, endClock),
        startIso: slot.startDate.toISOString(),
        endIso: slot.endDate.toISOString(),
        minutes: chunkMins,
        chunkIndex: idx + 1,
        totalChunks: chunkSizes.length,
      })
    }

    return placements
  }

  const proposedBlocks = []
  const unscheduledTasks = []

  for (const candidate of unscheduledCandidates) {
    // Pass 1: Fit comfortably within `maxDailyMinutes`.
    let placed = attemptPlaceTask(candidate, true)

    // Pass 2: If a task has an explicit deadline within this planning window (or carried-over),
    // allow placing into real conflict-free gaps even if that day crosses `maxDailyMinutes`
    // so the Overload Evaluator can flag the heavy day and offer 1-tap relief.
    const hasUrgentWindowDeadline =
      candidate.sortDueMs !== null && candidate.sortDueMs <= windowEndMs
    if (!placed && hasUrgentWindowDeadline) {
      placed = attemptPlaceTask(candidate, false)
    }

    if (placed) {
      proposedBlocks.push(...placed)
    } else {
      const reason =
        candidate.deadlineCutoffMs !== null && candidate.deadlineCutoffMs <= windowEndMs
          ? 'before_deadline'
          : 'daily_cap'
      unscheduledTasks.push({
        ...candidate.rawTask,
        id: candidate.taskId,
        title: candidate.title,
        category: candidate.category,
        course: candidate.course,
        certainty: candidate.certainty,
        estimatedMinutes: candidate.estimatedMinutes,
        dueAt: candidate.dueAt,
        hasTime: candidate.hasTime,
        reason,
      })
    }
  }

  proposedBlocks.sort(
    (a, b) =>
      a.dateKey.localeCompare(b.dateKey) ||
      a.startMinutes - b.startMinutes ||
      a.chunkIndex - b.chunkIndex,
  )

  const dailyLoad = days.map((day) => {
    const scheduledMinutes = day.existingScheduledMinutes + day.proposedMinutes
    const remainingGaps = invertBusyToFreeGaps(day.workingBusy)
    const remainingFreeMinutes = remainingGaps.reduce((sum, [s, e]) => sum + (e - s), 0)
    const utilizationRatio =
      guardrails.maxDailyMinutes > 0
        ? Number((scheduledMinutes / guardrails.maxDailyMinutes).toFixed(2))
        : 0
    return {
      dateKey: day.dateKey,
      dayLabel: day.dayLabel,
      classMinutes: day.classMinutes,
      existingScheduledMinutes: day.existingScheduledMinutes,
      proposedMinutes: day.proposedMinutes,
      scheduledMinutes,
      freeMinutes: day.initialFreeMinutes,
      remainingFreeMinutes,
      maxDailyMinutes: guardrails.maxDailyMinutes,
      utilizationRatio,
      isOverloaded: scheduledMinutes > guardrails.maxDailyMinutes,
    }
  })

  return {
    proposedBlocks,
    unscheduledTasks,
    dailyLoad,
    guardrails,
    alreadyScheduledCount: alreadyScheduledWindows.length,
    unscheduledCandidateCount: unscheduledCandidates.length,
  }
}

/**
 * Recomputes per-day load metrics dynamically as the user toggles proposed blocks
 * on/off or edits block start times inside `AutoScheduleSheet`.
 */
export function evaluateDailyLoadWithSelection(baseDailyLoad = [], activeBlocks = []) {
  const minutesByDate = new Map()
  for (const block of activeBlocks) {
    if (!block?.dateKey) continue
    minutesByDate.set(
      block.dateKey,
      (minutesByDate.get(block.dateKey) || 0) + (Number(block.minutes) || 0),
    )
  }

  return baseDailyLoad.map((day) => {
    const proposedMinutes = minutesByDate.get(day.dateKey) || 0
    const scheduledMinutes = (Number(day.existingScheduledMinutes) || 0) + proposedMinutes
    const remainingFreeMinutes = Math.max(0, (Number(day.freeMinutes) || 0) - proposedMinutes)
    const utilizationRatio =
      day.maxDailyMinutes > 0
        ? Number((scheduledMinutes / day.maxDailyMinutes).toFixed(2))
        : 0
    return {
      ...day,
      proposedMinutes,
      scheduledMinutes,
      remainingFreeMinutes,
      utilizationRatio,
      isOverloaded: scheduledMinutes > day.maxDailyMinutes,
    }
  })
}

/**
 * Aggregates included proposed chunks per `taskId` into single-record `{ taskId, scheduledStart, scheduledEnd }`
 * updates. Contiguous chunks (separated only by `<= breakBufferMinutes + 5`) merge into one clean session block;
 * non-contiguous chunks separated by classes/days anchor to the earliest upcoming focus session so a task
 * never falsely spans across a class in My Planner or Hub.
 */
export function collapseBlocksToTaskUpdates(includedBlocks = [], breakBufferMinutes = DEFAULT_BREAK_MINUTES) {
  const byTask = new Map()
  for (const block of includedBlocks) {
    if (!block?.taskId || !block?.startIso || !block?.endIso) continue
    if (!byTask.has(block.taskId)) byTask.set(block.taskId, [])
    byTask.get(block.taskId).push(block)
  }

  const maxBridgeMs = (Math.max(0, Number(breakBufferMinutes) || 0) + 5) * 60_000
  const updates = []

  for (const [taskId, blocks] of byTask.entries()) {
    const ordered = [...blocks].sort(
      (a, b) => new Date(a.startIso).getTime() - new Date(b.startIso).getTime(),
    )
    const first = ordered[0]
    let mergedEndMs = new Date(first.endIso).getTime()

    for (let i = 1; i < ordered.length; i += 1) {
      const nextStartMs = new Date(ordered[i].startIso).getTime()
      const nextEndMs = new Date(ordered[i].endIso).getTime()
      if (nextStartMs - mergedEndMs <= maxBridgeMs) {
        mergedEndMs = Math.max(mergedEndMs, nextEndMs)
      } else {
        break
      }
    }

    updates.push({
      taskId,
      scheduledStart: first.startIso,
      scheduledEnd: new Date(mergedEndMs).toISOString(),
    })
  }

  return updates
}
