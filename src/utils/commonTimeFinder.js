/**
 * Huddle — Pure client-side "Find a Common Time" engine (WBS 2.1.4).
 *
 * SECURITY.md guarantees:
 * - Operates strictly on display-safe roster sleep guardrails + anonymous/shared Hub intervals.
 * - Never inspects or exposes private tasks, Busy-Only titles, course codes, or notes.
 * - Runs 100% in the browser (₱0 compute, zero server calls).
 */
import {
  addDays,
  clockToMinutes,
  formatDayLabel,
  formatMinutes,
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

function normalizeMember(raw = {}, index = 0) {
  const userId = String(
    raw.userId ?? raw.user_id ?? raw.member_id ?? raw.id ?? `member-${index}`,
  )
  return {
    userId,
    displayName:
      String(
        raw.displayName ?? raw.display_name ?? raw.name ?? raw.place_name ?? 'Member',
      ).trim() || 'Member',
    emoji: String(raw.emoji ?? raw.plate_emoji ?? '🙂').trim() || '🙂',
    sleepStart: normalizeClockTime(raw.sleepStart ?? raw.sleep_start, DEFAULT_SLEEP_START),
    sleepEnd: normalizeClockTime(raw.sleepEnd ?? raw.sleep_end, DEFAULT_SLEEP_END),
  }
}

function mergeIntervals(intervals) {
  const valid = intervals
    .map(([s, e]) => [Math.max(0, Math.min(DAY_MINUTES, s)), Math.max(0, Math.min(DAY_MINUTES, e))])
    .filter(([s, e]) => e > s)
    .sort((a, b) => a[0] - b[0] || a[1] - b[1])

  if (valid.length <= 1) return valid
  const merged = [valid[0]]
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

function sleepIntervalsForDay(member) {
  const startMin = clockToMinutes(member.sleepStart, 23 * 60)
  const endMin = clockToMinutes(member.sleepEnd, 7 * 60)
  if (startMin === endMin) return []
  // Overnight sleep (e.g. 23:00 → 07:00) blocks [00:00, 07:00] and [23:00, 24:00].
  if (startMin > endMin) {
    return [
      [0, endMin],
      [startMin, DAY_MINUTES],
    ]
  }
  // Same-day sleep (e.g. 01:00 → 08:00) blocks [01:00, 08:00].
  return [[startMin, endMin]]
}

function extractTaskWindow(task) {
  const status = String(task.status ?? '').toLowerCase()
  if (['done', 'completed', 'complete', 'dropped', 'not_doing', 'cancelled', 'canceled'].includes(status)) {
    return null
  }
  const visibility = String(task.visibility ?? 'busy_only').toLowerCase()
  if (visibility === 'private') return null

  const schedStartRaw = task.scheduledStart ?? task.scheduled_start ?? null
  const schedEndRaw = task.scheduledEnd ?? task.scheduled_end ?? null
  const estMinutes = Math.max(15, Number(task.estimatedMinutes ?? task.estimated_minutes) || 25)

  if (schedStartRaw) {
    const start = new Date(schedStartRaw)
    if (!Number.isNaN(start.getTime())) {
      const parsedEnd = schedEndRaw ? new Date(schedEndRaw) : null
      const end =
        parsedEnd && !Number.isNaN(parsedEnd.getTime()) && parsedEnd > start
          ? parsedEnd
          : new Date(start.getTime() + estMinutes * 60_000)
      return { start, end }
    }
  }

  const dueRaw = task.dueAt ?? task.due_at ?? task.due_date ?? null
  if (!dueRaw) return null
  const due = new Date(dueRaw)
  if (Number.isNaN(due.getTime())) return null

  const explicitHasTime = task.hasTime ?? task.has_time
  const hasTime =
    typeof explicitHasTime === 'boolean'
      ? explicitHasTime
      : due.getHours() !== 0 || due.getMinutes() !== 0
  if (!hasTime) return null

  return {
    start: due,
    end: new Date(due.getTime() + estMinutes * 60_000),
  }
}

function isBusyAtSlice(busyList, sliceStart, sliceEnd) {
  for (let i = 0; i < busyList.length; i += 1) {
    const [bStart, bEnd] = busyList[i]
    if (bEnd <= sliceStart) continue
    if (bStart >= sliceEnd) break
    return true
  }
  return false
}

function buildWindowDescriptor({
  dayDate,
  dateKey,
  startMin,
  endMin,
  minDuration,
  freeMembers,
  selectedMembers,
  now,
}) {
  const durationMinutes = endMin - startMin
  const cleanSnap = Math.ceil(startMin / 15) * 15
  const suggestedStartMin =
    cleanSnap + minDuration <= endMin ? cleanSnap : startMin
  const suggestedEndMin = suggestedStartMin + minDuration

  const suggestedStartDate = new Date(dayDate)
  suggestedStartDate.setHours(
    Math.floor(suggestedStartMin / 60),
    suggestedStartMin % 60,
    0,
    0,
  )
  const suggestedEndDate = new Date(suggestedStartDate.getTime() + minDuration * 60_000)

  const freeSet = new Set(freeMembers.map((m) => m.userId))
  const busyMembers = selectedMembers.filter((m) => !freeSet.has(m.userId))

  const startClock = minutesToClock(startMin)
  const endClock = minutesToClock(endMin)
  const suggestedStartTime = minutesToClock(suggestedStartMin)
  const suggestedEndTime = minutesToClock(suggestedEndMin)

  return {
    id: `${dateKey}:${startMin}-${endMin}:${freeMembers.map((m) => m.userId).join(',')}`,
    dateKey,
    date: dayDate,
    dayLabel: formatDayLabel(dayDate, now),
    startMinutes: startMin,
    endMinutes: endMin,
    startTime: startClock,
    endTime: endClock,
    rangeLabel: formatTimeRange(startClock, endClock),
    durationMinutes,
    durationLabel: formatMinutes(durationMinutes),
    suggestedStartMinutes: suggestedStartMin,
    suggestedEndMinutes: suggestedEndMin,
    suggestedStartTime,
    suggestedEndTime,
    suggestedRangeLabel: formatTimeRange(suggestedStartTime, suggestedEndTime),
    suggestedStartIso: suggestedStartDate.toISOString(),
    suggestedEndIso: suggestedEndDate.toISOString(),
    freeCount: freeMembers.length,
    totalCount: selectedMembers.length,
    isFullMatch: freeMembers.length === selectedMembers.length,
    freeMembers,
    busyMembers,
  }
}

/**
 * Finds overlapping free time windows across selected Space members.
 *
 * @param {object} params
 * @param {Array} params.roster - Members from `get_space_members_roster` (with `sleep_start`, `sleep_end`)
 * @param {Array} params.hubTasks - Shared Hub tasks (`busy_only` + `details`)
 * @param {Array} params.busyClasses - Recurring Auto-Busy class blocks
 * @param {Date|string} [params.startDate] - First day to scan (defaults to today)
 * @param {number} [params.daysCount=3] - Number of days to scan (e.g. 3 or 7)
 * @param {number} [params.minDurationMinutes=60] - Minimum slot length (30 / 60 / 90 / 120)
 * @param {Array<string>|Set<string>|null} [params.selectedMemberIds] - Subset of member IDs who must attend
 * @param {Date} [params.now] - Reference current timestamp
 */
export function findCommonFreeWindows({
  roster = [],
  hubTasks = [],
  busyClasses = [],
  startDate = new Date(),
  daysCount = 3,
  minDurationMinutes = 60,
  selectedMemberIds = null,
  now = new Date(),
} = {}) {
  const normalizedRoster = (Array.isArray(roster) && roster.length > 0
    ? roster
    : [{ userId: 'me', displayName: 'You', emoji: '🌿' }]
  ).map(normalizeMember)

  let selectedMembers = normalizedRoster
  if (selectedMemberIds != null) {
    const filterSet = new Set(Array.from(selectedMemberIds, (id) => String(id)))
    selectedMembers = normalizedRoster.filter((member) => filterSet.has(member.userId))
  }

  const cleanDays = Math.max(1, Math.min(14, Math.round(Number(daysCount) || 3)))
  const minDuration = Math.max(15, Math.round(Number(minDurationMinutes) || 60))

  if (selectedMembers.length === 0) {
    return {
      windows: [],
      partialWindows: [],
      isPartialFallback: false,
      selectedMembers: [],
      minDurationMinutes: minDuration,
      daysCount: cleanDays,
    }
  }

  const memberMap = new Map(selectedMembers.map((m) => [m.userId, m]))
  const parsedTasks = (Array.isArray(hubTasks) ? hubTasks : [])
    .map((task) => {
      const ownerId = String(task.ownerId ?? task.owner_id ?? task.user_id ?? '')
      if (!memberMap.has(ownerId)) return null
      const win = extractTaskWindow(task)
      return win ? { ownerId, ...win } : null
    })
    .filter(Boolean)

  const activeClasses = (Array.isArray(busyClasses) ? busyClasses : []).filter((cls) => {
    if (cls.isActive === false || cls.is_active === false) return false
    const ownerId = String(
      cls.ownerId ?? cls.owner_id ?? cls.user_id ?? cls.member_id ?? '',
    )
    return memberMap.has(ownerId)
  })

  const anchor = startOfDay(startDate instanceof Date ? startDate : new Date(startDate))
  const exactWindows = []
  const rawPartialCandidates = []

  for (let offset = 0; offset < cleanDays; offset += 1) {
    const dayDate = addDays(anchor, offset)
    const dayStartMs = dayDate.getTime()
    const dayEndMs = addDays(dayDate, 1).getTime()
    const dateKey = toDateKey(dayDate)
    const dow = dayDate.getDay()

    const pastCutoffMin = isSameDay(dayDate, now)
      ? Math.min(
          DAY_MINUTES,
          Math.ceil((now.getHours() * 60 + now.getMinutes()) / 15) * 15,
        )
      : 0

    // Build merged busy intervals for each selected member on this day.
    const busyByMember = new Map()
    const pointSet = new Set([0, DAY_MINUTES])
    if (pastCutoffMin > 0) pointSet.add(pastCutoffMin)

    for (const member of selectedMembers) {
      const rawBusy = [...sleepIntervalsForDay(member)]
      if (pastCutoffMin > 0) rawBusy.push([0, pastCutoffMin])

      for (const task of parsedTasks) {
        if (task.ownerId !== member.userId) continue
        const ovStart = Math.max(dayStartMs, task.start.getTime())
        const ovEnd = Math.min(dayEndMs, task.end.getTime())
        if (ovEnd > ovStart) {
          rawBusy.push([
            Math.floor((ovStart - dayStartMs) / 60_000),
            Math.ceil((ovEnd - dayStartMs) / 60_000),
          ])
        }
      }

      for (const cls of activeClasses) {
        const ownerId = String(
          cls.ownerId ?? cls.owner_id ?? cls.user_id ?? cls.member_id ?? '',
        )
        if (ownerId !== member.userId) continue
        if (Number(cls.dayOfWeek ?? cls.day_of_week) !== dow) continue
        const cStart = clockToMinutes(cls.startTime ?? cls.start_time, 0)
        const cEnd = clockToMinutes(cls.endTime ?? cls.end_time, 0)
        if (cEnd > cStart) rawBusy.push([cStart, cEnd])
      }

      const merged = mergeIntervals(rawBusy)
      busyByMember.set(member.userId, merged)
      for (const [s, e] of merged) {
        pointSet.add(s)
        pointSet.add(e)
      }
    }

    const points = Array.from(pointSet).sort((a, b) => a - b)
    const slices = []
    for (let i = 0; i < points.length - 1; i += 1) {
      const s = points[i]
      const e = points[i + 1]
      if (e <= s) continue
      const freeMembers = selectedMembers.filter(
        (m) => !isBusyAtSlice(busyByMember.get(m.userId) || [], s, e),
      )
      slices.push({ start: s, end: e, freeMembers })
    }

    // 1. Collect 100% overlap windows on this day.
    let runStart = null
    let runEnd = null
    for (const slice of slices) {
      if (slice.freeMembers.length === selectedMembers.length) {
        if (runStart === null) runStart = slice.start
        runEnd = slice.end
      } else {
        if (runStart !== null && runEnd - runStart >= minDuration) {
          exactWindows.push(
            buildWindowDescriptor({
              dayDate,
              dateKey,
              startMin: runStart,
              endMin: runEnd,
              minDuration,
              freeMembers: selectedMembers,
              selectedMembers,
              now,
            }),
          )
        }
        runStart = null
        runEnd = null
      }
    }
    if (runStart !== null && runEnd - runStart >= minDuration) {
      exactWindows.push(
        buildWindowDescriptor({
          dayDate,
          dateKey,
          startMin: runStart,
          endMin: runEnd,
          minDuration,
          freeMembers: selectedMembers,
          selectedMembers,
          now,
        }),
      )
    }

    // 2. Collect maximal continuous partial overlaps (same subset of members continuously free).
    if (selectedMembers.length >= 2) {
      const maximalByKey = []
      for (let i = 0; i < slices.length; i += 1) {
        let common = slices[i].freeMembers
        if (common.length === 0) continue
        for (let j = i; j < slices.length; j += 1) {
          if (j > i) {
            const nextIds = new Set(slices[j].freeMembers.map((m) => m.userId))
            common = common.filter((m) => nextIds.has(m.userId))
          }
          if (common.length === 0) break
          if (common.length < selectedMembers.length) {
            const span = slices[j].end - slices[i].start
            if (span >= minDuration) {
              maximalByKey.push({
                startMin: slices[i].start,
                endMin: slices[j].end,
                freeMembers: common,
                key: common.map((m) => m.userId).join(','),
              })
            }
          }
        }
      }

      // Prune intervals strictly contained inside a wider interval with the same or larger free set.
      const pruned = maximalByKey.filter(
        (cand, idx) =>
          !maximalByKey.some(
            (other, oIdx) =>
              oIdx !== idx &&
              other.freeMembers.length >= cand.freeMembers.length &&
              other.startMin <= cand.startMin &&
              other.endMin >= cand.endMin &&
              (other.startMin < cand.startMin ||
                other.endMin > cand.endMin ||
                other.freeMembers.length > cand.freeMembers.length ||
                oIdx < idx),
          ),
      )

      for (const item of pruned) {
        rawPartialCandidates.push(
          buildWindowDescriptor({
            dayDate,
            dateKey,
            startMin: item.startMin,
            endMin: item.endMin,
            minDuration,
            freeMembers: item.freeMembers,
            selectedMembers,
            now,
          }),
        )
      }
    }
  }

  let partialWindows = []
  if (exactWindows.length === 0 && rawPartialCandidates.length > 0) {
    const bestCount = Math.max(...rawPartialCandidates.map((w) => w.freeCount))
    partialWindows = rawPartialCandidates
      .filter((w) => w.freeCount === bestCount)
      .sort(
        (a, b) =>
          a.dateKey.localeCompare(b.dateKey) ||
          a.startMinutes - b.startMinutes ||
          b.durationMinutes - a.durationMinutes,
      )
      .slice(0, 12)
  }

  return {
    windows: exactWindows,
    partialWindows,
    isPartialFallback: exactWindows.length === 0 && partialWindows.length > 0,
    selectedMembers,
    minDurationMinutes: minDuration,
    daysCount: cleanDays,
  }
}

/** Groups a flat list of free windows by `dateKey` for clean day-by-day UI rendering. */
export function groupWindowsByDay(windows = []) {
  const map = new Map()
  for (const win of windows) {
    if (!map.has(win.dateKey)) {
      map.set(win.dateKey, {
        dateKey: win.dateKey,
        date: win.date,
        dayLabel: win.dayLabel,
        items: [],
      })
    }
    map.get(win.dateKey).items.push(win)
  }
  return Array.from(map.values())
}
