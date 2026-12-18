import { useMemo, useState } from 'react'
import {
  addDays,
  buildMonthGrid,
  buildWeekDays,
  formatMonthYearLabel,
  formatWeekRangeLabel,
  isSameDay,
  SHORT_DAY_NAMES,
  startOfDay,
  toDateKey,
  WEEK_ORDER,
} from '../utils/dates'

const MONDAY_FIRST_SHORT = WEEK_ORDER.map((dow) => SHORT_DAY_NAMES[dow])

function buildSpokenDayLabel(date, summary, isToday) {
  const datePart = new Intl.DateTimeFormat(undefined, {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  }).format(date)
  const parts = [datePart]
  if (isToday) parts.push('Today')
  const total = summary?.totalCount ?? 0
  if (total > 0) parts.push(`${total} ${total === 1 ? 'item' : 'items'}`)
  if (summary?.hasPinned) parts.push('Pinned group event')
  return parts.join(', ')
}

/**
 * Reusable 390px-first Mobile Calendar View (`[ Week | Month ]`).
 * - Top segmented toggle (`Week` / `Month`) + Prev/Next period navigation + `Today` quick-jump pill.
 * - Week mode: 7-day horizontal strip with weekday labels, date numbers, multi-cue event/busy dots,
 *   pinned accent ring, and highlighted selected day.
 * - Month mode: Compact 7-column grid with density dots (1 = light, 2+ = busy) + pinned accent ring;
 *   tapping any date selects it and updates the agenda directly below.
 * - Strictly >= 44–48px touch targets, WCAG 4.5:1 contrast, and 150–250ms transform/opacity transitions.
 */
export default function MobileCalendarView({
  selectedDate,
  onSelectDate,
  defaultMode = 'week',
  mode: controlledMode,
  onModeChange,
  getDaySummary,
  accentColor = null,
}) {
  const [internalMode, setInternalMode] = useState(
    defaultMode === 'month' ? 'month' : 'week',
  )
  const mode = controlledMode ?? internalMode

  // Tracks visible month when browsing in Month mode without losing smooth month-by-month stepping.
  const [monthCursor, setMonthCursor] = useState(() => ({
    year: selectedDate.getFullYear(),
    month: selectedDate.getMonth(),
  }))

  const today = useMemo(() => startOfDay(new Date()), [])

  const switchMode = (nextMode) => {
    if (nextMode === 'month') {
      setMonthCursor({
        year: selectedDate.getFullYear(),
        month: selectedDate.getMonth(),
      })
    }
    if (controlledMode === undefined) setInternalMode(nextMode)
    onModeChange?.(nextMode)
  }

  const handlePrev = () => {
    if (mode === 'week') {
      const prevDay = addDays(selectedDate, -7)
      setMonthCursor({ year: prevDay.getFullYear(), month: prevDay.getMonth() })
      onSelectDate(prevDay)
      return
    }
    const prevMonthDate = new Date(monthCursor.year, monthCursor.month - 1, 1, 0, 0, 0, 0)
    setMonthCursor({ year: prevMonthDate.getFullYear(), month: prevMonthDate.getMonth() })
    const jumpToToday =
      prevMonthDate.getFullYear() === today.getFullYear() &&
      prevMonthDate.getMonth() === today.getMonth()
    onSelectDate(jumpToToday ? today : prevMonthDate)
  }

  const handleNext = () => {
    if (mode === 'week') {
      const nextDay = addDays(selectedDate, 7)
      setMonthCursor({ year: nextDay.getFullYear(), month: nextDay.getMonth() })
      onSelectDate(nextDay)
      return
    }
    const nextMonthDate = new Date(monthCursor.year, monthCursor.month + 1, 1, 0, 0, 0, 0)
    setMonthCursor({ year: nextMonthDate.getFullYear(), month: nextMonthDate.getMonth() })
    const jumpToToday =
      nextMonthDate.getFullYear() === today.getFullYear() &&
      nextMonthDate.getMonth() === today.getMonth()
    onSelectDate(jumpToToday ? today : nextMonthDate)
  }

  const handleJumpToday = () => {
    const freshToday = startOfDay(new Date())
    setMonthCursor({ year: freshToday.getFullYear(), month: freshToday.getMonth() })
    onSelectDate(freshToday)
  }

  const handlePickCell = (cellDate) => {
    setMonthCursor({ year: cellDate.getFullYear(), month: cellDate.getMonth() })
    onSelectDate(startOfDay(cellDate))
  }

  const weekDays = useMemo(() => buildWeekDays(selectedDate), [selectedDate])
  const monthCells = useMemo(
    () => buildMonthGrid(monthCursor.year, monthCursor.month),
    [monthCursor.year, monthCursor.month],
  )

  const periodLabel =
    mode === 'week'
      ? formatWeekRangeLabel(selectedDate)
      : formatMonthYearLabel(new Date(monthCursor.year, monthCursor.month, 1))

  const isSelectedToday = isSameDay(selectedDate, today) &&
    (mode === 'week' ||
      (monthCursor.year === today.getFullYear() && monthCursor.month === today.getMonth()))

  const customStyle = accentColor ? { '--cal-accent': accentColor } : undefined

  return (
    <section className="card calendar-card" style={customStyle} aria-label="Calendar navigation">
      {/* Row 1: [ Week | Month ] segmented toggle + Today quick-jump pill */}
      <div className="cal-toolbar">
        <div className="segmented cal-mode-toggle" role="tablist" aria-label="Calendar range">
          <button
            type="button"
            role="tab"
            className="segmented-btn"
            aria-selected={mode === 'week'}
            onClick={() => switchMode('week')}
          >
            Week
          </button>
          <button
            type="button"
            role="tab"
            className="segmented-btn"
            aria-selected={mode === 'month'}
            onClick={() => switchMode('month')}
          >
            Month
          </button>
        </div>

        <button
          type="button"
          className={`cal-today-pill${isSelectedToday ? ' is-current' : ''}`}
          onClick={handleJumpToday}
          aria-label="Jump to today"
        >
          Today
        </button>
      </div>

      {/* Row 2: Prev / Period Heading / Next */}
      <div className="cal-period-bar">
        <button
          type="button"
          className="icon-btn cal-nav-btn"
          onClick={handlePrev}
          aria-label={mode === 'week' ? 'Previous week' : 'Previous month'}
        >
          <span aria-hidden="true">←</span>
        </button>
        <p className="cal-period-label" aria-live="polite">
          {periodLabel}
        </p>
        <button
          type="button"
          className="icon-btn cal-nav-btn"
          onClick={handleNext}
          aria-label={mode === 'week' ? 'Next week' : 'Next month'}
        >
          <span aria-hidden="true">→</span>
        </button>
      </div>

      {/* Mode 1: Week 7-Day Horizontal Strip */}
      {mode === 'week' ? (
        <div className="cal-week-strip" role="grid" aria-label="Week days">
          {weekDays.map((day, index) => {
            const key = toDateKey(day)
            const summary = getDaySummary?.(day, key) ?? {
              totalCount: 0,
              detailCount: 0,
              busyCount: 0,
              hasPinned: false,
            }
            const selected = isSameDay(day, selectedDate)
            const isTodayCell = isSameDay(day, today)
            return (
              <button
                key={key}
                type="button"
                className={`cal-day-cell cal-week-cell${selected ? ' is-selected' : ''}${
                  isTodayCell ? ' is-today' : ''
                }${summary.hasPinned ? ' is-pinned' : ''}`}
                aria-pressed={selected}
                aria-label={buildSpokenDayLabel(day, summary, isTodayCell)}
                onClick={() => handlePickCell(day)}
              >
                <span className="cal-dow" aria-hidden="true">
                  {MONDAY_FIRST_SHORT[index]}
                </span>
                <span className="cal-day-num" aria-hidden="true">
                  {day.getDate()}
                </span>
                <DayDots summary={summary} />
              </button>
            )
          })}
        </div>
      ) : (
        /* Mode 2: Compact 7-Column Month Grid */
        <div className="cal-month-wrap">
          <div className="cal-dow-header" aria-hidden="true">
            {MONDAY_FIRST_SHORT.map((label) => (
              <span key={label} className="cal-dow-cell">
                {label}
              </span>
            ))}
          </div>
          <div className="cal-month-grid" role="grid" aria-label={periodLabel}>
            {monthCells.map((cell) => {
              const summary = getDaySummary?.(cell.date, cell.dateKey) ?? {
                totalCount: 0,
                detailCount: 0,
                busyCount: 0,
                hasPinned: false,
              }
              const selected = isSameDay(cell.date, selectedDate)
              const isTodayCell = isSameDay(cell.date, today)
              return (
                <button
                  key={cell.dateKey}
                  type="button"
                  className={`cal-day-cell cal-month-cell${selected ? ' is-selected' : ''}${
                    isTodayCell ? ' is-today' : ''
                  }${cell.inMonth ? '' : ' is-outside'}${summary.hasPinned ? ' is-pinned' : ''}`}
                  aria-pressed={selected}
                  aria-label={buildSpokenDayLabel(cell.date, summary, isTodayCell)}
                  onClick={() => handlePickCell(cell.date)}
                >
                  <span className="cal-day-num" aria-hidden="true">
                    {cell.date.getDate()}
                  </span>
                  <DayDots summary={summary} />
                </button>
              )
            })}
          </div>
        </div>
      )}

      {/* Subtle multi-cue legend */}
      <div className="cal-legend" aria-hidden="true">
        <span className="cal-legend-item">
          <span className="cal-dot cal-dot-event" /> Shared / Task
        </span>
        <span className="cal-legend-item">
          <span className="cal-dot cal-dot-busy" /> Busy / Class
        </span>
        <span className="cal-legend-item">
          <span className="cal-pin-ring-sample" /> Pinned
        </span>
      </div>
    </section>
  )
}

function DayDots({ summary }) {
  const detailCount = Number(summary?.detailCount || 0)
  const busyCount = Number(summary?.busyCount || 0)
  const total = Number(summary?.totalCount || detailCount + busyCount)
  if (total <= 0) {
    return <span className="cal-dots" aria-hidden="true" />
  }

  // Render up to 3 multi-cue markers (round filled = task/event, square muted = busy/class).
  const markers = []
  if (detailCount > 0 && busyCount > 0) {
    markers.push('event', 'busy')
    if (total >= 3) markers.push(detailCount >= busyCount ? 'event' : 'busy')
  } else if (detailCount > 0) {
    const count = Math.min(3, detailCount)
    for (let i = 0; i < count; i += 1) markers.push('event')
  } else {
    const count = Math.min(3, busyCount)
    for (let i = 0; i < count; i += 1) markers.push('busy')
  }

  return (
    <span className="cal-dots" aria-hidden="true">
      {markers.map((kind, idx) => (
        <span key={idx} className={`cal-dot cal-dot-${kind}`} />
      ))}
    </span>
  )
}
