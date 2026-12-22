import { useId, useMemo, useRef, useState } from 'react'
import { CheckIcon, CloseIcon, UsersIcon } from './Icons'
import { useBackToClose, useOverlayBehavior } from '../hooks/useBackToClose'
import { findCommonFreeWindows, groupWindowsByDay } from '../utils/commonTimeFinder'

const DURATION_CHOICES = [
  { minutes: 30, label: '30m' },
  { minutes: 60, label: '1h' },
  { minutes: 90, label: '1.5h' },
  { minutes: 120, label: '2h' },
]

const RANGE_CHOICES = [
  { days: 3, label: 'Next 3 Days' },
  { days: 7, label: 'Next 7 Days' },
]

/**
 * "Find a Common Time" bottom sheet (WBS 2.1.4).
 * - Hooked into `popstate` via `useBackToClose` for Android Back gesture.
 * - Member filter chips (all active members selected by default; tap to toggle who needs to attend),
 *   Duration pills (`30m`, `1h`, `1.5h`, `2h`), and Range toggle (`Next 3 Days` / `Next 7 Days`).
 * - Ranked list of free windows grouped by day + graceful "Best Partial Overlap" fallback.
 * - 1-Tap Handoff: tapping `Schedule Here` closes the sheet and opens `QuickAddSheet` pre-filled
 *   with that date/start time, duration, `shared_space_id`, and `visibility: 'details'`.
 */
export default function CommonTimeSheet({
  space,
  roster = [],
  hubTasks = [],
  busyClasses = [],
  startDate,
  onClose,
  onScheduleSlot,
}) {
  const defaultMemberIds = useMemo(
    () => roster.map((m) => String(m.userId ?? m.user_id)),
    [roster],
  )

  const [selectedIds, setSelectedIds] = useState(() => defaultMemberIds)
  const [minDurationMinutes, setMinDurationMinutes] = useState(60)
  const [daysCount, setDaysCount] = useState(3)

  const titleId = useId()
  const closeBtnRef = useRef(null)

  const overlayKey = 'common-time-sheet'
  const requestClose = useBackToClose(true, onClose, overlayKey)
  useOverlayBehavior(requestClose, closeBtnRef, overlayKey)

  // Keep selection aligned with current roster while letting users toggle anyone off.
  const effectiveSelectedIds = useMemo(() => {
    const validSet = new Set(defaultMemberIds)
    const filtered = selectedIds.filter((id) => validSet.has(id))
    return filtered.length > 0 ? filtered : (selectedIds.length === 0 ? [] : defaultMemberIds)
  }, [defaultMemberIds, selectedIds])

  const toggleMember = (userId) => {
    const uid = String(userId)
    setSelectedIds((current) => {
      const base = current.length > 0 ? current : defaultMemberIds
      return base.includes(uid) ? base.filter((id) => id !== uid) : [...base, uid]
    })
  }

  const selectAllMembers = () => setSelectedIds(defaultMemberIds)

  const result = useMemo(
    () =>
      findCommonFreeWindows({
        roster,
        hubTasks,
        busyClasses,
        startDate: startDate || new Date(),
        daysCount,
        minDurationMinutes,
        selectedMemberIds: effectiveSelectedIds,
      }),
    [roster, hubTasks, busyClasses, startDate, daysCount, minDurationMinutes, effectiveSelectedIds],
  )

  const activeList = result.isPartialFallback ? result.partialWindows : result.windows
  const groupedDays = useMemo(() => groupWindowsByDay(activeList), [activeList])

  const handleScheduleHere = (slot) => {
    // Pop our history entry via onClose before opening QuickAddSheet cleanly.
    onClose?.()
    onScheduleSlot?.({
      dueAt: slot.suggestedStartIso,
      hasTime: true,
      scheduledStart: slot.suggestedStartIso,
      scheduledEnd: slot.suggestedEndIso,
      estimatedMinutes: minDurationMinutes,
      sharedSpaceId: space.id,
      visibility: 'details',
      spaceName: space.name,
      slotLabel: `${slot.dayLabel} · ${slot.suggestedRangeLabel}`,
    })
  }

  return (
    <div className="sheet-root">
      <div className="sheet-backdrop" onClick={requestClose} aria-hidden="true" />
      <section className="sheet" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <div className="sheet-handle" aria-hidden="true" />
        <header className="sheet-header">
          <div>
            <h2 id={titleId} className="sheet-title">
              Find a Common Time
            </h2>
            <p className="sheet-subtitle">
              {space.emoji ? `${space.emoji} ` : ''}
              {space.name} · Respects sleep hours, shared plans & Auto-Busy classes.
            </p>
          </div>
          <button
            type="button"
            ref={closeBtnRef}
            className="icon-btn"
            onClick={requestClose}
            aria-label="Close common time finder"
          >
            <CloseIcon />
          </button>
        </header>

        <div className="sheet-stack">
          {/* 1. Member Filter Chips */}
          {roster.length > 0 && (
            <fieldset className="option-group">
              <div className="section-head" style={{ marginBottom: 6 }}>
                <legend style={{ marginBottom: 0 }}>
                  Who needs to attend? ({effectiveSelectedIds.length}/{roster.length})
                </legend>
                {effectiveSelectedIds.length < roster.length && (
                  <button
                    type="button"
                    className="btn btn-quiet btn-sm"
                    onClick={selectAllMembers}
                  >
                    Select all
                  </button>
                )}
              </div>
              <div className="space-strip">
                {roster.map((member) => {
                  const uid = String(member.userId ?? member.user_id)
                  const active = effectiveSelectedIds.includes(uid)
                  return (
                    <button
                      key={uid}
                      type="button"
                      className={`option-btn member-pick-chip${active ? ' is-picked' : ''}`}
                      aria-pressed={active}
                      onClick={() => toggleMember(uid)}
                    >
                      <span aria-hidden="true">{active ? '✓' : '+'}</span>{' '}
                      {member.emoji && <span aria-hidden="true">{member.emoji} </span>}
                      <span>{member.displayName}</span>
                    </button>
                  )
                })}
              </div>
            </fieldset>
          )}

          {/* 2. Duration Pills & Range Toggle */}
          <fieldset className="option-group">
            <legend>Meeting length</legend>
            <div className="option-list">
              {DURATION_CHOICES.map((opt) => (
                <button
                  key={opt.minutes}
                  type="button"
                  className="option-btn"
                  aria-pressed={minDurationMinutes === opt.minutes}
                  onClick={() => setMinDurationMinutes(opt.minutes)}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </fieldset>

          <fieldset className="option-group">
            <legend>Look ahead</legend>
            <div className="segmented">
              {RANGE_CHOICES.map((choice) => (
                <button
                  key={choice.days}
                  type="button"
                  className="segmented-btn"
                  aria-pressed={daysCount === choice.days}
                  onClick={() => setDaysCount(choice.days)}
                >
                  {choice.label}
                </button>
              ))}
            </div>
          </fieldset>

          {/* 3. Results: Exact Overlap, Partial Fallback, or Empty */}
          {effectiveSelectedIds.length === 0 ? (
            <div className="subtask-box">
              <p className="switch-title">Select at least one member above</p>
              <p className="switch-desc">
                Tap any member chip to check their open windows.
              </p>
            </div>
          ) : groupedDays.length === 0 ? (
            <div className="subtask-box">
              <p className="switch-title">Packed stretch — no open {minDurationMinutes}m slots found</p>
              <p className="switch-desc">
                Try switching to a shorter block (like 30m), expanding to Next 7 Days, or toggling optional attendees above.
              </p>
            </div>
          ) : (
            <div className="common-results">
              {result.isPartialFallback ? (
                <div className="notice notice-offline" role="status">
                  <span className="notice-icon" aria-hidden="true">
                    <UsersIcon />
                  </span>
                  <div>
                    <p className="notice-title">Best Partial Overlap</p>
                    <p>
                      Everyone’s schedules don’t line up 100% in this window — showing the best slots where{' '}
                      <strong>
                        {result.partialWindows[0]?.freeCount} of{' '}
                        {result.partialWindows[0]?.totalCount}
                      </strong>{' '}
                      selected members are free.
                    </p>
                  </div>
                </div>
              ) : (
                <p className="qa-hint" style={{ marginTop: 0 }}>
                  <CheckIcon /> Found {result.windows.length} open{' '}
                  {result.windows.length === 1 ? 'window' : 'windows'} where all{' '}
                  {result.selectedMembers.length}{' '}
                  {result.selectedMembers.length === 1 ? 'person is' : 'members are'} free.
                </p>
              )}

              {groupedDays.map((group) => (
                <div key={group.dateKey} className="common-day-group">
                  <h3 className="section-title">{group.dayLabel}</h3>
                  <ul className="common-slot-list">
                    {group.items.map((slot) => (
                      <li key={slot.id} className="common-slot-card">
                        <div className="common-slot-main">
                          <div className="common-slot-head">
                            <p className="common-slot-time">{slot.rangeLabel}</p>
                            <span
                              className={`badge ${
                                slot.isFullMatch ? 'badge-confirmed' : 'badge-maybe'
                              }`}
                            >
                              {slot.isFullMatch ? <CheckIcon /> : <span aria-hidden="true">◐</span>}{' '}
                              {slot.isFullMatch
                                ? `All ${slot.totalCount} free · ${slot.durationLabel}`
                                : `${slot.freeCount} of ${slot.totalCount} free`}
                            </span>
                          </div>

                          {!slot.isFullMatch && slot.freeMembers.length > 0 && (
                            <p className="common-slot-members">
                              Free:{' '}
                              {slot.freeMembers
                                .map((m) => `${m.emoji} ${m.displayName}`)
                                .join(', ')}
                            </p>
                          )}

                          <p className="qa-hint" style={{ marginTop: 4 }}>
                            Suggested block: <strong>{slot.suggestedRangeLabel}</strong>
                          </p>
                        </div>

                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          onClick={() => handleScheduleHere(slot)}
                        >
                          <span aria-hidden="true">+</span> Schedule Here
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>
    </div>
  )
}
