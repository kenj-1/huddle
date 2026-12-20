import { useId, useMemo, useRef, useState } from 'react'
import { useBackToClose, useOverlayBehavior } from '../hooks/useBackToClose'
import {
  buildAutoSchedule,
  collapseBlocksToTaskUpdates,
  evaluateDailyLoadWithSelection,
} from '../utils/autoScheduler'
import { getTaskCategoryMeta } from '../utils/categoryMemory'
import {
  clockToMinutes,
  formatClockTime,
  formatDue,
  formatMinutes,
  formatTimeRange,
  minutesToClock,
  parseDateKey,
  toDateKey,
} from '../utils/dates'

const RANGE_OPTIONS = [
  { days: 1, label: 'Today' },
  { days: 3, label: 'Next 3 Days' },
  { days: 7, label: 'Next 7 Days' },
]

function shortLabel(title, max = 26) {
  const clean = String(title || '').trim()
  if (clean.length <= max) return clean
  return `${clean.slice(0, max - 1)}…`
}

function applyClockOverride(block, rawClock) {
  if (!rawClock || !/^\d{1,2}:\d{2}$/.test(rawClock)) return block
  const startMin = clockToMinutes(rawClock, block.startMinutes)
  const endMin = Math.min(24 * 60 - 1, startMin + block.minutes)
  const dayDate = parseDateKey(block.dateKey)

  const startDate = new Date(dayDate)
  startDate.setHours(Math.floor(startMin / 60), startMin % 60, 0, 0)
  const endDate = new Date(startDate.getTime() + block.minutes * 60_000)

  const startClock = minutesToClock(startMin)
  const endClock = minutesToClock(endMin)

  return {
    ...block,
    startMinutes: startMin,
    endMinutes: endMin,
    startClock,
    endClock,
    rangeLabel: formatTimeRange(startClock, endClock),
    startIso: startDate.toISOString(),
    endIso: endDate.toISOString(),
    isEdited: startClock !== block.startClock,
  }
}

/**
 * Conflict-Free Auto-Scheduler & Gentle Workload / Overload Evaluator Sheet
 * (Phase 3, Step 4 — WBS 2.3.1 & WBS 2.3.2).
 *
 * - Hooked into browser history (`popstate`) via `useBackToClose` for Android Back gesture.
 * - 100% client-side: zero API calls, zero changes to `visibility` or `shared_space_id`.
 * - Labels every auto-placed block clearly as `✨ Suggested` (or `✎ Edited` if adjusted).
 * - Gentle, non-shaming overload warnings with 1-tap relief actions.
 */
export default function AutoScheduleSheet({
  tasks = [],
  commitments = [],
  profile = {},
  initialDaysCount = 3,
  startDate,
  onApplyPlan,
  onShiftTaskToTomorrow,
  onClose,
}) {
  const [now] = useState(() => new Date())
  const anchorDate = useMemo(
    () => (startDate instanceof Date ? startDate : startDate ? new Date(startDate) : now),
    [startDate, now],
  )
  const [daysCount, setDaysCount] = useState(() =>
    RANGE_OPTIONS.some((opt) => opt.days === initialDaysCount) ? initialDaysCount : 3,
  )
  const [excludedIds, setExcludedIds] = useState(() => new Set())
  const [timeEdits, setTimeEdits] = useState(() => ({}))
  const [editingBlockId, setEditingBlockId] = useState(null)

  const titleId = useId()
  const closeBtnRef = useRef(null)

  const overlayKey = 'auto-schedule'
  const requestClose = useBackToClose(true, onClose, overlayKey)
  useOverlayBehavior(requestClose, closeBtnRef, overlayKey)

  const schedule = useMemo(
    () =>
      buildAutoSchedule({
        activeTasks: tasks,
        recurringCommitments: commitments,
        profile,
        startDate: anchorDate,
        daysCount,
        now,
      }),
    [tasks, commitments, profile, anchorDate, daysCount, now],
  )

  const resolvedBlocks = useMemo(
    () =>
      schedule.proposedBlocks.map((block) => {
        const overrideClock = timeEdits[block.id]
        const withTime = overrideClock ? applyClockOverride(block, overrideClock) : block
        return {
          ...withTime,
          included: !excludedIds.has(block.id),
          isEdited: Boolean(withTime.isEdited),
        }
      }),
    [schedule.proposedBlocks, timeEdits, excludedIds],
  )

  const includedBlocks = useMemo(
    () => resolvedBlocks.filter((block) => block.included),
    [resolvedBlocks],
  )

  const liveDailyLoad = useMemo(
    () => evaluateDailyLoadWithSelection(schedule.dailyLoad, includedBlocks),
    [schedule.dailyLoad, includedBlocks],
  )

  const totalScheduledMinutes = useMemo(
    () => liveDailyLoad.reduce((sum, day) => sum + day.scheduledMinutes, 0),
    [liveDailyLoad],
  )
  const totalFreeMinutes = useMemo(
    () => liveDailyLoad.reduce((sum, day) => sum + day.freeMinutes, 0),
    [liveDailyLoad],
  )

  const overloadedDays = useMemo(
    () => liveDailyLoad.filter((day) => day.isOverloaded),
    [liveDailyLoad],
  )

  const includedMaybeBlocks = useMemo(
    () => includedBlocks.filter((block) => block.certainty === 'maybe'),
    [includedBlocks],
  )

  const todayKey = toDateKey(now)
  const shiftCandidateTask = useMemo(() => {
    // Prefer shifting a Maybe or Today-overloaded task so Today can breathe.
    const overloadedKeys = new Set(overloadedDays.map((d) => d.dateKey))
    const fromProposed = includedBlocks.find(
      (b) => (overloadedKeys.has(b.dateKey) || b.dateKey === todayKey) && b.certainty === 'maybe',
    ) ??
      includedBlocks.find((b) => overloadedKeys.has(b.dateKey) || b.dateKey === todayKey)
    if (fromProposed) {
      return tasks.find((t) => String(t.id) === String(fromProposed.taskId)) ?? null
    }
    const fromUnscheduled =
      schedule.unscheduledTasks.find((t) => t.certainty === 'maybe') ??
      schedule.unscheduledTasks[0] ??
      null
    if (fromUnscheduled) {
      return tasks.find((t) => String(t.id) === String(fromUnscheduled.id)) ?? null
    }
    return null
  }, [overloadedDays, includedBlocks, todayKey, tasks, schedule.unscheduledTasks])

  const blocksByDay = useMemo(() => {
    const groups = new Map()
    for (const block of resolvedBlocks) {
      if (!groups.has(block.dateKey)) {
        groups.set(block.dateKey, {
          dateKey: block.dateKey,
          dayLabel: block.dayLabel,
          items: [],
        })
      }
      groups.get(block.dateKey).items.push(block)
    }
    return Array.from(groups.values())
  }, [resolvedBlocks])

  const taskUpdates = useMemo(
    () =>
      collapseBlocksToTaskUpdates(
        includedBlocks,
        schedule.guardrails.breakBufferMinutes,
      ),
    [includedBlocks, schedule.guardrails.breakBufferMinutes],
  )

  const handleRangeChange = (nextDays) => {
    setDaysCount(nextDays)
    setExcludedIds(new Set())
    setTimeEdits({})
    setEditingBlockId(null)
  }

  const handleToggleBlock = (blockId) => {
    setExcludedIds((prev) => {
      const next = new Set(prev)
      if (next.has(blockId)) next.delete(blockId)
      else next.add(blockId)
      return next
    })
  }

  const handleToggleAll = () => {
    const allIncluded = resolvedBlocks.length > 0 && includedBlocks.length === resolvedBlocks.length
    if (allIncluded) {
      setExcludedIds(new Set(resolvedBlocks.map((b) => b.id)))
    } else {
      setExcludedIds(new Set())
    }
  }

  const handlePauseMaybeBlocks = () => {
    setExcludedIds((prev) => {
      const next = new Set(prev)
      for (const block of includedMaybeBlocks) {
        next.add(block.id)
      }
      return next
    })
  }

  const handleTimeInputChange = (blockId, nextClock) => {
    setTimeEdits((prev) => ({
      ...prev,
      [blockId]: nextClock,
    }))
  }

  const handleResetBlockTime = (blockId) => {
    setTimeEdits((prev) => {
      const next = { ...prev }
      delete next[blockId]
      return next
    })
    setEditingBlockId(null)
  }

  const handleApply = (event) => {
    event.preventDefault()
    if (taskUpdates.length === 0) return
    onApplyPlan?.(taskUpdates, includedBlocks.length)
    requestClose()
  }

  const hasOverloadNotice =
    overloadedDays.length > 0 || schedule.unscheduledTasks.length > 0
  const allSelected =
    resolvedBlocks.length > 0 && includedBlocks.length === resolvedBlocks.length

  return (
    <div className="sheet-root">
      <div className="sheet-backdrop" onClick={requestClose} aria-hidden="true" />
      <section className="sheet" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <div className="sheet-handle" aria-hidden="true" />
        <header className="sheet-header">
          <div>
            <h2 id={titleId} className="sheet-title">
              Auto-schedule free time
            </h2>
            <p className="sheet-subtitle">
              Conflict-free focus suggestions around classes & sleep
            </p>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            className="icon-btn"
            onClick={requestClose}
            aria-label="Close auto-scheduler"
          >
            <span aria-hidden="true">✕</span>
          </button>
        </header>

        <form className="sheet-stack" onSubmit={handleApply} noValidate>
          {/* 48px Range Selector: Today / Next 3 Days / Next 7 Days */}
          <div className="segmented segmented-3" role="tablist" aria-label="Planning range">
            {RANGE_OPTIONS.map((opt) => (
              <button
                key={opt.days}
                type="button"
                role="tab"
                className="segmented-btn"
                aria-selected={daysCount === opt.days}
                onClick={() => handleRangeChange(opt.days)}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {/* Workload & Overload Evaluator Summary (WBS 2.3.2) */}
          <section className="card auto-eval-card" aria-label="Workload evaluator">
            <div className="auto-eval-head">
              <div>
                <p className="eyebrow">
                  <span aria-hidden="true">⚖️</span> Workload & free time
                </p>
                <p className="auto-eval-totals">
                  <strong>{formatMinutes(totalScheduledMinutes)}</strong> planned ·{' '}
                  <span>{formatMinutes(totalFreeMinutes)} open awake time</span>
                </p>
              </div>
              <span
                className={`badge ${overloadedDays.length > 0 ? 'badge-maybe' : 'badge-confirmed'}`}
              >
                <span aria-hidden="true">{overloadedDays.length > 0 ? '⚖️' : '✓'}</span>{' '}
                {overloadedDays.length > 0
                  ? `${overloadedDays.length} heavy ${overloadedDays.length === 1 ? 'day' : 'days'}`
                  : 'Balanced'}
              </span>
            </div>

            <div className="auto-day-meters">
              {liveDailyLoad.map((day) => {
                const fillRatio = Math.min(1, day.utilizationRatio)
                const overBy = Math.max(0, day.scheduledMinutes - day.maxDailyMinutes)
                return (
                  <div key={day.dateKey} className="auto-day-meter-row">
                    <div className="auto-day-meter-labels">
                      <span className="auto-day-name">
                        {day.dayLabel}
                        {day.classMinutes > 0 ? ` · ${formatMinutes(day.classMinutes)} class` : ''}
                      </span>
                      <span className="auto-day-nums">
                        {formatMinutes(day.scheduledMinutes)} / ~{formatMinutes(day.maxDailyMinutes)}
                        {day.isOverloaded ? ` (+${formatMinutes(overBy)})` : ''}
                      </span>
                    </div>
                    <div
                      className={`capacity-track${day.isOverloaded ? ' is-full' : ''}`}
                      role="meter"
                      aria-label={`${day.dayLabel} focus load`}
                      aria-valuemin={0}
                      aria-valuemax={day.maxDailyMinutes}
                      aria-valuenow={Math.min(day.scheduledMinutes, day.maxDailyMinutes)}
                    >
                      <div
                        className="capacity-fill"
                        style={{ transform: `scaleX(${fillRatio})` }}
                      />
                    </div>
                  </div>
                )
              })}
            </div>

            <p className="qa-hint" style={{ marginTop: 0 }}>
              Guardrails: {schedule.guardrails.preferredSessionMinutes}m focus ·{' '}
              {schedule.guardrails.breakBufferMinutes}m breather · Sleep{' '}
              {formatClockTime(schedule.guardrails.sleepStart)}–
              {formatClockTime(schedule.guardrails.sleepEnd)}
            </p>
          </section>

          {/* Gentle, Non-Shaming Overload Warning Banner + 1-Tap Suggestions */}
          {hasOverloadNotice && (
            <div className="ai-warnings-box auto-overload-banner" role="status">
              <p className="ai-warnings-title">
                <span aria-hidden="true">🌱</span> Gentle pacing check
              </p>
              <p className="auto-overload-copy">
                {overloadedDays.length > 0
                  ? `${overloadedDays.map((d) => d.dayLabel).join(' & ')} ${overloadedDays.length === 1 ? 'goes' : 'go'} past your ~${formatMinutes(schedule.guardrails.maxDailyMinutes)} daily focus target.`
                  : ''}{' '}
                {schedule.unscheduledTasks.length > 0
                  ? `${schedule.unscheduledTasks.length} ${schedule.unscheduledTasks.length === 1 ? 'task didn’t' : 'tasks didn’t'} have an open slot in this range.`
                  : 'Trimming one tentative item keeps your pace sustainable.'}
              </p>

              {(includedMaybeBlocks.length > 0 ||
                (shiftCandidateTask && onShiftTaskToTomorrow) ||
                (daysCount < 7 && schedule.unscheduledTasks.length > 0)) && (
                <div className="auto-relief-actions">
                  {includedMaybeBlocks.length > 0 && (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={handlePauseMaybeBlocks}
                    >
                      <span aria-hidden="true">?</span> Skip Maybe blocks ({includedMaybeBlocks.length})
                    </button>
                  )}
                  {shiftCandidateTask && onShiftTaskToTomorrow && (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => onShiftTaskToTomorrow(shiftCandidateTask.id)}
                    >
                      <span aria-hidden="true">→</span> Shift “{shortLabel(shiftCandidateTask.title, 20)}” to tomorrow
                    </button>
                  )}
                  {daysCount < 7 && schedule.unscheduledTasks.length > 0 && (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => handleRangeChange(daysCount === 1 ? 3 : 7)}
                    >
                      <span aria-hidden="true">🗓️</span> Try Next {daysCount === 1 ? '3' : '7'} Days
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Proposed Focus Blocks List */}
          {resolvedBlocks.length === 0 ? (
            <div className="card empty-state">
              <span className="empty-illustration" aria-hidden="true">
                {schedule.unscheduledTasks.length > 0 ? '🌤️' : '✨'}
              </span>
              <h3 className="empty-title">
                {schedule.unscheduledTasks.length > 0
                  ? 'No open focus gaps in this window'
                  : schedule.alreadyScheduledCount > 0
                    ? 'Active tasks already have time slots'
                    : 'Nothing waiting to be scheduled'}
              </h3>
              <p className="empty-body">
                {schedule.unscheduledTasks.length > 0
                  ? 'Your classes or daily cap filled this window. Try expanding to Next 3 or 7 Days — rest is part of the plan.'
                  : 'Add an unscheduled task anytime, or check Today to start your next 15-minute step.'}
              </p>
              {daysCount < 7 && schedule.unscheduledTasks.length > 0 && (
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => handleRangeChange(daysCount === 1 ? 3 : 7)}
                >
                  Look across Next {daysCount === 1 ? '3' : '7'} Days
                </button>
              )}
            </div>
          ) : (
            <>
              <div className="section-head">
                <span className="section-title">
                  Suggested focus blocks ({includedBlocks.length} of {resolvedBlocks.length})
                </span>
                {resolvedBlocks.length > 1 && (
                  <button
                    type="button"
                    className="btn btn-quiet btn-sm"
                    onClick={handleToggleAll}
                  >
                    {allSelected ? 'Uncheck all' : 'Select all'}
                  </button>
                )}
              </div>

              <div className="auto-day-groups">
                {blocksByDay.map((group) => (
                  <section
                    key={group.dateKey}
                    className="auto-day-group"
                    aria-label={`${group.dayLabel} suggested blocks`}
                  >
                    <h3 className="auto-day-group-title">{group.dayLabel}</h3>
                    <div className="ai-review-list">
                      {group.items.map((block) => {
                        const catMeta = block.category
                          ? getTaskCategoryMeta(block.category)
                          : null
                        const dueLabel = block.dueAt
                          ? formatDue(block.dueAt, block.hasTime, now)
                          : null
                        const isEditingTime = editingBlockId === block.id

                        return (
                          <article
                            key={block.id}
                            className={`card ai-review-card auto-block-card${block.included ? '' : ' is-excluded'}`}
                          >
                            <div className="ai-card-topbar">
                              <button
                                type="button"
                                className={`ai-include-btn${block.included ? ' is-included' : ''}`}
                                aria-pressed={block.included}
                                onClick={() => handleToggleBlock(block.id)}
                              >
                                <span className="subtask-check" aria-hidden="true">
                                  {block.included ? '✓' : ''}
                                </span>
                                <span>{block.included ? 'Included' : 'Skipped'}</span>
                              </button>

                              <span
                                className={`badge ${block.isEdited ? 'badge-edited' : 'badge-ai-estimate'}`}
                              >
                                <span aria-hidden="true">{block.isEdited ? '✎' : '✨'}</span>{' '}
                                {block.isEdited ? 'Edited' : 'Suggested'}
                              </span>
                            </div>

                            <div className="auto-block-body">
                              <p
                                className={`task-title${block.included ? '' : ' ai-excluded-title'}`}
                              >
                                {block.title}
                              </p>

                              <div className="auto-slot-bar">
                                <span className="auto-slot-time">
                                  <span aria-hidden="true">🕒</span> {block.dayLabel} ·{' '}
                                  {block.rangeLabel} ({block.minutes}m)
                                </span>
                                {block.included && (
                                  <button
                                    type="button"
                                    className="btn btn-quiet btn-sm"
                                    onClick={() =>
                                      setEditingBlockId((prev) =>
                                        prev === block.id ? null : block.id,
                                      )
                                    }
                                  >
                                    {isEditingTime ? 'Done' : 'Adjust time'}
                                  </button>
                                )}
                              </div>

                              {block.included && isEditingTime && (
                                <div className="auto-time-editor">
                                  <label
                                    className="field-label"
                                    htmlFor={`${titleId}-time-${block.id}`}
                                    style={{ marginBottom: 0 }}
                                  >
                                    Start time ({block.minutes}m block)
                                  </label>
                                  <div className="auto-time-editor-controls">
                                    <input
                                      id={`${titleId}-time-${block.id}`}
                                      type="time"
                                      className="text-input"
                                      value={block.startClock}
                                      onChange={(event) =>
                                        handleTimeInputChange(block.id, event.target.value)
                                      }
                                    />
                                    {block.isEdited && (
                                      <button
                                        type="button"
                                        className="btn btn-secondary btn-sm"
                                        onClick={() => handleResetBlockTime(block.id)}
                                      >
                                        Reset
                                      </button>
                                    )}
                                  </div>
                                </div>
                              )}

                              <div className="badge-row">
                                {catMeta && (
                                  <span
                                    className="badge"
                                    style={{
                                      background: `var(${catMeta.cssVar}-bg)`,
                                      color: `var(${catMeta.cssVar}-fg)`,
                                      border: `1px solid var(${catMeta.cssVar}-fg)`,
                                    }}
                                  >
                                    <span aria-hidden="true">{catMeta.icon}</span> {catMeta.label}
                                  </span>
                                )}
                                {block.totalChunks > 1 && (
                                  <span className="badge">
                                    Part {block.chunkIndex} of {block.totalChunks}
                                  </span>
                                )}
                                {block.course && (
                                  <span className="badge">
                                    <span aria-hidden="true">#</span> {block.course}
                                  </span>
                                )}
                                {dueLabel && (
                                  <span className="badge">
                                    <span aria-hidden="true">📅</span> Due {dueLabel}
                                  </span>
                                )}
                                {block.certainty === 'maybe' && (
                                  <span className="badge badge-maybe">
                                    <span aria-hidden="true">?</span> Maybe
                                  </span>
                                )}
                              </div>
                            </div>
                          </article>
                        )
                      })}
                    </div>
                  </section>
                ))}
              </div>
            </>
          )}

          {/* Unscheduled Overflow Tasks List */}
          {schedule.unscheduledTasks.length > 0 && (
            <section className="card auto-unscheduled-card" aria-label="Tasks kept unscheduled">
              <p className="switch-title">
                🌿 Kept unscheduled for now ({schedule.unscheduledTasks.length})
              </p>
              <p className="switch-desc">
                Left untouched so Huddle never double-books your classes, sleep, or focus cap:
              </p>
              <ul className="auto-unscheduled-list">
                {schedule.unscheduledTasks.map((task) => (
                  <li key={task.id} className="auto-unscheduled-item">
                    <span>
                      <strong>{task.title}</strong> ({formatMinutes(task.estimatedMinutes)})
                    </span>
                    <span className="badge badge-maybe">
                      {task.reason === 'before_deadline'
                        ? 'Tight before due time'
                        : 'Saved for later day'}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {/* Primary Apply Plan + Cancel Footer */}
          <div className="ai-review-footer">
            <button
              type="submit"
              className="btn btn-primary btn-block"
              disabled={taskUpdates.length === 0}
            >
              <span aria-hidden="true">✓</span> Apply Plan
              {taskUpdates.length > 0
                ? ` (${taskUpdates.length} ${taskUpdates.length === 1 ? 'task' : 'tasks'})`
                : ''}
            </button>
            <div className="task-secondary" style={{ justifyContent: 'center' }}>
              <button type="button" className="btn btn-quiet" onClick={requestClose}>
                Close without changes
              </button>
            </div>
          </div>
        </form>
      </section>
    </div>
  )
}
