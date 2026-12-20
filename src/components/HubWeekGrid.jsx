/**
 * Clean, zero-decoration side-by-side capsule-block weekly timetable grid for Hub Planner.
 * - 7-day grid (`Sun`–`Sat`), sticky pinned left time axis (`7:00 AM`–`9:00 PM`, 30-min guides).
 * - Narrow vertical sub-lanes per visible member inside each day column so overlapping blocks
 *   never collide or hide each other.
 * - Strict privacy (SECURITY.md §1): masked `busy_only` and Auto-Busy class blocks display
 *   only compact type codes (`BUSY`, `LEC`, `LAB`, `ON`) — never private titles or locations.
 */

import { useMemo } from 'react'
import {
  addDays,
  clockToMinutes,
  formatClockTime,
  isSameDay,
  minutesToClock,
  SHORT_DAY_NAMES,
  startOfDay,
  toDateKey,
} from '../utils/dates'
import {
  buildSundayWeekDays,
  formatSundayWeekRange,
  getMemberLane,
} from '../utils/hubGridHelpers'

const GRID_START_HOUR = 7 // 7:00 AM
const GRID_END_HOUR = 21 // 9:00 PM
const GRID_START_MIN = GRID_START_HOUR * 60
const GRID_END_MIN = GRID_END_HOUR * 60
const GRID_SPAN_MIN = GRID_END_MIN - GRID_START_MIN
const PX_PER_HOUR = 52
const GRID_TOTAL_HEIGHT = (GRID_END_HOUR - GRID_START_HOUR) * PX_PER_HOUR

function minutesToPx(min) {
  const clamped = Math.max(GRID_START_MIN, Math.min(GRID_END_MIN, min))
  return ((clamped - GRID_START_MIN) / 60) * PX_PER_HOUR
}

function deriveTypeBadge(item) {
  if (item.kind === 'busy_class') {
    const loc = item.isMine ? String(item.ownLocation || '').toUpperCase() : ''
    const title = item.isMine ? String(item.ownTitle || '').toUpperCase() : ''
    if (loc.includes('ONLINE') || title.includes('ONLINE')) return 'ON'
    if (title.includes('LAB')) return 'LAB'
    if (item.isMine && item.ownTitle) return 'LEC'
    return 'BUSY'
  }
  if (item.visibility === 'busy_only' && !item.isMine) return 'BUSY'
  const course = String(item.course || '').toUpperCase()
  const title = String(item.displayTitle || '').toUpperCase()
  if (title.includes('ONLINE')) return 'ON'
  if (title.includes('LAB')) return 'LAB'
  if (course || item.visibility === 'details') return 'PLAN'
  return 'BUSY'
}

function deriveShortCode(item) {
  // Strictly mask non-owned busy_only / Auto-Busy class titles & codes (SECURITY.md §1).
  if (item.kind === 'busy_class') {
    if (!item.isMine) return ''
    return String(item.ownCourseCode || item.ownTitle || '')
      .replace(/\s+/g, '')
      .slice(0, 8)
      .toUpperCase()
  }
  if (item.visibility === 'busy_only' && !item.isMine) return ''
  if (item.course) {
    return String(item.course).replace(/\s+/g, '').slice(0, 8).toUpperCase()
  }
  return String(item.displayTitle || '')
    .trim()
    .split(/\s+/)[0]
    ?.slice(0, 8) || ''
}

function extractDayBlockBounds(item, dayDate) {
  if (item.kind === 'busy_class') {
    if (Number(item.dayOfWeek) !== dayDate.getDay()) return null
    const startMin = clockToMinutes(item.startTime, 9 * 60)
    const endMin = clockToMinutes(item.endTime, startMin + 60)
    if (endMin <= startMin) return null
    return { startMin, endMin }
  }

  const dayStart = startOfDay(dayDate)
  const dayStartMs = dayStart.getTime()
  const dayEndMs = addDays(dayStart, 1).getTime()

  if (item.scheduledStart) {
    const start = new Date(item.scheduledStart)
    if (!Number.isNaN(start.getTime())) {
      const parsedEnd = item.scheduledEnd ? new Date(item.scheduledEnd) : null
      const est = Math.max(15, Number(item.estimatedMinutes) || 30)
      const end =
        parsedEnd && !Number.isNaN(parsedEnd.getTime()) && parsedEnd > start
          ? parsedEnd
          : new Date(start.getTime() + est * 60_000)
      const ovStart = Math.max(dayStartMs, start.getTime())
      const ovEnd = Math.min(dayEndMs, end.getTime())
      if (ovEnd <= ovStart) return null
      return {
        startMin: Math.floor((ovStart - dayStartMs) / 60_000),
        endMin: Math.ceil((ovEnd - dayStartMs) / 60_000),
      }
    }
  }

  if (item.dueAt && item.hasTime) {
    const start = new Date(item.dueAt)
    if (!Number.isNaN(start.getTime())) {
      const est = Math.max(20, Number(item.estimatedMinutes) || 30)
      const end = new Date(start.getTime() + est * 60_000)
      const ovStart = Math.max(dayStartMs, start.getTime())
      const ovEnd = Math.min(dayEndMs, end.getTime())
      if (ovEnd <= ovStart) return null
      return {
        startMin: Math.floor((ovStart - dayStartMs) / 60_000),
        endMin: Math.ceil((ovEnd - dayStartMs) / 60_000),
      }
    }
  }

  return null
}

function buildHourTicks() {
  const ticks = []
  for (let hour = GRID_START_HOUR; hour <= GRID_END_HOUR; hour += 1) {
    const label = formatClockTime(minutesToClock(hour * 60))
      .replace(':00 ', ' ')
      .replace(':00', '')
    ticks.push({
      hour,
      topPx: (hour - GRID_START_HOUR) * PX_PER_HOUR,
      label,
    })
  }
  return ticks
}

const HOUR_TICKS = buildHourTicks()

export default function HubWeekGrid({
  anchorDate,
  visibleRoster = [],
  laneMap,
  hubTasks = [],
  busyClasses = [],
  selectedDate,
  showCommonFree = false,
  commonWindows = [],
  onSelectDate,
  onPrevWeek,
  onNextWeek,
  onJumpToday,
  onSelectBlock,
  onScheduleWindow,
}) {
  const now = useMemo(() => new Date(), [])
  const weekDays = useMemo(() => buildSundayWeekDays(anchorDate), [anchorDate])
  const laneCount = Math.max(1, visibleRoster.length)
  const laneIndexByMember = useMemo(
    () => new Map(visibleRoster.map((m, idx) => [String(m.userId), idx])),
    [visibleRoster],
  )

  // Scale day column width so sub-lanes stay crisp & tappable on a 390px viewport.
  const dayColMinWidth = Math.max(66, Math.min(118, laneCount * 36 + 10))
  const totalColsMinWidth = dayColMinWidth * 7

  const commonByDateKey = useMemo(() => {
    const map = new Map()
    if (!showCommonFree) return map
    for (const win of commonWindows) {
      if (!win?.dateKey) continue
      if (!map.has(win.dateKey)) map.set(win.dateKey, [])
      map.get(win.dateKey).push(win)
    }
    return map
  }, [showCommonFree, commonWindows])

  const blocksByDateKey = useMemo(() => {
    const allItems = [...hubTasks, ...busyClasses]
    const map = new Map()

    for (const day of weekDays) {
      const key = toDateKey(day)
      const list = []
      for (const item of allItems) {
        if (!laneIndexByMember.has(String(item.ownerId))) continue
        const bounds = extractDayBlockBounds(item, day)
        if (!bounds) continue
        if (bounds.endMin <= GRID_START_MIN || bounds.startMin >= GRID_END_MIN) continue
        const clampedStart = Math.max(GRID_START_MIN, bounds.startMin)
        const clampedEnd = Math.min(GRID_END_MIN, bounds.endMin)
        if (clampedEnd - clampedStart < 5) continue

        const topPx = minutesToPx(clampedStart)
        const heightPx = Math.max(22, ((clampedEnd - clampedStart) / 60) * PX_PER_HOUR - 2)
        list.push({
          key: `${key}:${item.id}`,
          dayDate: day,
          dateKey: key,
          item,
          laneIdx: laneIndexByMember.get(String(item.ownerId)) ?? 0,
          lane: getMemberLane(laneMap, item.ownerId),
          startMin: bounds.startMin,
          endMin: bounds.endMin,
          topPx,
          heightPx,
          typeCode: deriveTypeBadge(item),
          shortCode: deriveShortCode(item),
        })
      }
      map.set(key, list)
    }
    return map
  }, [weekDays, hubTasks, busyClasses, laneIndexByMember, laneMap])

  const weekLabel = formatSundayWeekRange(anchorDate)
  const containsToday = weekDays.some((d) => isSameDay(d, now))

  return (
    <section className="card hub-week-card" aria-label="Weekly side-by-side timetable">
      {/* Compact Week Navigation Bar */}
      <div className="hub-week-toolbar">
        <button
          type="button"
          className="icon-btn"
          onClick={onPrevWeek}
          aria-label="Previous week"
        >
          <span aria-hidden="true">‹</span>
        </button>

        <div className="hub-week-toolbar-center">
          <span className="hub-week-range">{weekLabel}</span>
          {!containsToday && (
            <button
              type="button"
              className="btn btn-quiet btn-sm hub-week-today-btn"
              onClick={onJumpToday}
            >
              Today
            </button>
          )}
        </div>

        <button
          type="button"
          className="icon-btn"
          onClick={onNextWeek}
          aria-label="Next week"
        >
          <span aria-hidden="true">›</span>
        </button>
      </div>

      {/* Scrollable 7-Day Timetable with Sticky Left Time Axis */}
      <div className="hub-grid-scroll">
        <div
          className="hub-grid-canvas"
          style={{ minWidth: `${50 + totalColsMinWidth}px` }}
        >
          {/* Sticky Day Header Row */}
          <div className="hub-grid-head-row">
            <div className="hub-grid-axis-head" aria-hidden="true">
              Time
            </div>
            <div
              className="hub-grid-day-headers"
              style={{ gridTemplateColumns: `repeat(7, minmax(${dayColMinWidth}px, 1fr))` }}
            >
              {weekDays.map((day) => {
                const key = toDateKey(day)
                const isToday = isSameDay(day, now)
                const isSelected = selectedDate && isSameDay(day, selectedDate)
                return (
                  <button
                    key={key}
                    type="button"
                    className={`hub-grid-day-head${isToday ? ' is-today' : ''}${isSelected ? ' is-selected' : ''}`}
                    aria-pressed={isSelected}
                    onClick={() => onSelectDate?.(day)}
                  >
                    <span className="hub-grid-dow">{SHORT_DAY_NAMES[day.getDay()]}</span>
                    <span className="hub-grid-date-num">{day.getDate()}</span>
                  </button>
                )
              })}
            </div>
          </div>

          {/* Timetable Body */}
          <div
            className="hub-grid-body"
            style={{ height: `${GRID_TOTAL_HEIGHT}px` }}
          >
            {/* Pinned Left Time Axis */}
            <div className="hub-grid-axis" aria-hidden="true">
              {HOUR_TICKS.slice(0, -1).map((tick) => (
                <div
                  key={tick.hour}
                  className="hub-grid-axis-tick"
                  style={{ top: `${tick.topPx}px`, height: `${PX_PER_HOUR}px` }}
                >
                  <span>{tick.label}</span>
                </div>
              ))}
            </div>

            {/* 7 Day Columns */}
            <div
              className="hub-grid-days"
              style={{ gridTemplateColumns: `repeat(7, minmax(${dayColMinWidth}px, 1fr))` }}
            >
              {weekDays.map((day) => {
                const key = toDateKey(day)
                const isSelected = selectedDate && isSameDay(day, selectedDate)
                const dayBlocks = blocksByDateKey.get(key) || []
                const freeGaps = commonByDateKey.get(key) || []

                return (
                  <div
                    key={key}
                    className={`hub-grid-day-col${isSelected ? ' is-selected' : ''}`}
                  >
                    {/* Crisp Hour & Half-Hour Gridlines */}
                    {HOUR_TICKS.slice(0, -1).map((tick) => (
                      <div
                        key={tick.hour}
                        className="hub-grid-hour-cell"
                        style={{ top: `${tick.topPx}px`, height: `${PX_PER_HOUR}px` }}
                        aria-hidden="true"
                      />
                    ))}

                    {/* Soft-Tinted Common Free Window Highlights */}
                    {freeGaps.map((win) => {
                      const sMin = Math.max(GRID_START_MIN, win.startMinutes)
                      const eMin = Math.min(GRID_END_MIN, win.endMinutes)
                      if (eMin - sMin < 15) return null
                      const topPx = minutesToPx(sMin)
                      const heightPx = Math.max(20, ((eMin - sMin) / 60) * PX_PER_HOUR)
                      return (
                        <button
                          key={win.id}
                          type="button"
                          className="hub-free-gap"
                          style={{ top: `${topPx}px`, height: `${heightPx}px` }}
                          onClick={() => onScheduleWindow?.(win)}
                          aria-label={`Common free time ${win.dayLabel} ${win.rangeLabel}. Tap to schedule`}
                        >
                          {heightPx >= 28 && <span>Free</span>}
                        </button>
                      )
                    })}

                    {/* Side-by-Side Member Sub-Lane Capsule Blocks */}
                    {dayBlocks.map((block) => {
                      const laneWidthPct = 100 / laneCount
                      const leftPct = block.laneIdx * laneWidthPct
                      const showCode = block.heightPx >= 36 && Boolean(block.shortCode)
                      const isMasked =
                        !block.item.isMine &&
                        (block.item.kind === 'busy_class' ||
                          block.item.visibility === 'busy_only')
                      const label = isMasked
                        ? `${block.item.ownerName} busy ${block.startMin >= 0 ? formatClockTime(minutesToClock(block.startMin)) : ''}`
                        : `${block.item.ownerName} ${block.shortCode || block.typeCode} ${formatClockTime(minutesToClock(block.startMin))}`

                      return (
                        <button
                          key={block.key}
                          type="button"
                          className={`hub-capsule-block${laneCount > 1 ? ' is-narrow' : ''}`}
                          style={{
                            top: `${block.topPx + 1}px`,
                            height: `${block.heightPx}px`,
                            left: `calc(${leftPct}% + 2px)`,
                            width: `calc(${laneWidthPct}% - 4px)`,
                            '--capsule-bg': `var(${block.lane.bgVar})`,
                            '--capsule-fg': `var(${block.lane.fgVar})`,
                            '--capsule-border': `var(${block.lane.dotVar})`,
                          }}
                          onClick={() => onSelectBlock?.(block)}
                          aria-label={label}
                        >
                          <span className="hub-capsule-type">{block.typeCode}</span>
                          {showCode && (
                            <span className="hub-capsule-code">{block.shortCode}</span>
                          )}
                        </button>
                      )
                    })}
                  </div>
                )
              })}
            </div>
          </div>
        </div>
      </div>

      {/* Subtle Bottom Range Caption */}
      <p className="hub-grid-footnote">
        {GRID_SPAN_MIN > 0 ? '7 AM – 9 PM' : ''} · Scroll sideways for all 7 days · Tap any pill for details
      </p>
    </section>
  )
}
