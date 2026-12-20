import { useId, useMemo, useRef, useState } from 'react'
import ShareVisibilitySheet, { ShareVisibilityPill } from './ShareVisibilitySheet'
import TimeInput from './TimeInput'
import { useBackToClose, useOverlayBehavior } from '../hooks/useBackToClose'
import {
  getTaskCategoryMeta,
  learnCategoryCorrection,
  normalizeTaskCategory,
  TASK_CATEGORIES,
} from '../utils/categoryMemory'
import {
  clockToMinutes,
  combineDateAndTime,
  DAY_NAMES,
  formatDue,
  normalizeClockTime,
  WEEK_ORDER,
} from '../utils/dates'
import { describeShare, normalizeShare } from '../utils/spaceModel'
import {
  COMMITMENT_CATEGORIES,
  DEFAULT_COURSE,
  DEFAULT_ESTIMATE_MINUTES,
  ENDOWED_STEP_TITLE,
} from '../utils/taskModel'

const DURATION_OPTIONS = [15, 25, 30, 45, 60, 90, 120]

const SOURCE_TYPE_LABELS = {
  table: 'Table / list',
  grid_calendar: 'Visual calendar grid',
  poster_flyer: 'Poster / flyer',
  chat_screenshot: 'Chat screenshot',
  handwritten_note: 'Handwritten note',
  mixed: 'Mixed schedule & tasks',
  text: 'Pasted text',
}

function normalizeMatchToken(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '')
}

function titlesLookSimilar(a, b) {
  const codeA = normalizeMatchToken(a.courseCode)
  const codeB = normalizeMatchToken(b.courseCode ?? b.course_code)
  if (codeA && codeB && (codeA === codeB || codeA.includes(codeB) || codeB.includes(codeA))) {
    return true
  }
  const titleA = normalizeMatchToken(a.title)
  const titleB = normalizeMatchToken(b.title)
  if (titleA && titleB && (titleA === titleB || titleA.includes(titleB) || titleB.includes(titleA))) {
    return true
  }
  return false
}

function hasValidTimeRange(row) {
  const start = normalizeClockTime(row.startTime, '')
  const end = normalizeClockTime(row.endTime, '')
  if (!start || !end) return false
  return clockToMinutes(end, -1) > clockToMinutes(start, 9999)
}

function analyzeRecurringConflicts(recurringClasses, existingCommitments = []) {
  const byId = new Map()
  const activeExisting = Array.isArray(existingCommitments)
    ? existingCommitments.filter((c) => c && c.isActive !== false && c.is_active !== false)
    : []

  const includedRows = recurringClasses.filter((row) => row.included)

  for (const row of includedRows) {
    const startMin = clockToMinutes(row.startTime, 0)
    const endMin = clockToMinutes(row.endTime, 0)
    const rowWarnings = []

    if (!hasValidTimeRange(row)) {
      rowWarnings.push('End time should be after start time.')
    } else {
      const dupMatch = activeExisting.find((ex) => {
        const exDay = Number(ex.dayOfWeek ?? ex.day_of_week)
        if (exDay !== Number(row.dayOfWeek)) return false
        const exStart = normalizeClockTime(ex.startTime ?? ex.start_time, '')
        return exStart === normalizeClockTime(row.startTime, '') && titlesLookSimilar(row, ex)
      })
      if (dupMatch) {
        rowWarnings.push(`Looks like an existing entry (“${dupMatch.title}”).`)
      }

      const overlapRow = includedRows.find((other) => {
        if (other.id === row.id) return false
        if (Number(other.dayOfWeek) !== Number(row.dayOfWeek)) return false
        if (!hasValidTimeRange(other)) return false
        const oStart = clockToMinutes(other.startTime, 0)
        const oEnd = clockToMinutes(other.endTime, 0)
        return startMin < oEnd && endMin > oStart
      })
      if (overlapRow) {
        rowWarnings.push(
          `Overlaps with “${overlapRow.courseCode || overlapRow.title}” on ${DAY_NAMES[Number(row.dayOfWeek)]}.`,
        )
      }
    }

    if (rowWarnings.length > 0) {
      byId.set(row.id, rowWarnings)
    }
  }

  return byId
}

/**
 * Multi-cue Trustworthy Automation badge (PROMPTS.md §2 & AGENTS.md §3).
 * Uses icon + explicit text label + distinct border/surface style (never color alone).
 */
function TrustBadge({ kind }) {
  if (kind === 'fact') {
    return (
      <span className="badge badge-fact">
        <span aria-hidden="true">📌</span> Fact
      </span>
    )
  }
  if (kind === 'edited') {
    return (
      <span className="badge badge-edited">
        <span aria-hidden="true">✎</span> Edited
      </span>
    )
  }
  if (kind === 'missing-date') {
    return (
      <span className="badge badge-maybe">
        <span aria-hidden="true">❔</span> No date stated
      </span>
    )
  }
  return (
    <span className="badge badge-ai-estimate">
      <span aria-hidden="true">✨</span> AI Estimate
    </span>
  )
}

function clampEstimatedMinutes(value, fallback = DEFAULT_ESTIMATE_MINUTES) {
  const num = Math.round(Number(value))
  if (!Number.isFinite(num) || num <= 0) return fallback
  return Math.min(480, Math.max(5, num))
}

function validateShareAgainstSpaces(rawShare, spaces) {
  const normalized = normalizeShare(rawShare)
  if (normalized.visibility === 'private' || !normalized.sharedSpaceId) {
    return { visibility: 'private', sharedSpaceId: null }
  }
  const spaceExists = spaces.some((space) => space.id === normalized.sharedSpaceId)
  return spaceExists ? normalized : { visibility: 'private', sharedSpaceId: null }
}

/**
 * Editable AI Review Preview bottom sheet (WBS 2.2.3).
 * - Hooked into browser history (`popstate`) via `useBackToClose` for Android Back gesture.
 * - Clearly labels extracted facts (`📌 Fact`) separately from AI estimates (`✨ AI Estimate`).
 * - Defaults visibility to `🔒 Private`, with optional batch or per-item Push-to-Share to a Shared Space.
 * - Preserves Endowed Progress by showing Step 1 ("Plan captured") pre-checked whenever subtasks exist.
 * - Persists every edit into `aiParseQueue` (`localStorage`) so accidental closes/refreshes never lose edits.
 */
export default function AiReviewPreviewSheet({
  draft,
  spaces = [],
  existingCommitments = [],
  defaultMinutes = DEFAULT_ESTIMATE_MINUTES,
  onUpdateDraft,
  onApproveSave,
  onDiscardDraft,
  onOpenSpacesSettings,
  onClose,
}) {
  const [stepDrafts, setStepDrafts] = useState({})
  const [sharePicker, setSharePicker] = useState(null) // null | { scope: 'all' } | { scope: 'item', itemId: string }
  const [openCategoryItemId, setOpenCategoryItemId] = useState(null)

  const titleId = useId()
  const closeBtnRef = useRef(null)

  const overlayKey = 'ai-review-preview'
  const requestClose = useBackToClose(true, onClose, overlayKey)
  useOverlayBehavior(requestClose, closeBtnRef, overlayKey)

  const items = useMemo(() => (Array.isArray(draft?.items) ? draft.items : []), [draft])
  const recurringClasses = useMemo(
    () => (Array.isArray(draft?.recurringClasses) ? draft.recurringClasses : []),
    [draft],
  )
  const warnings = useMemo(
    () => (Array.isArray(draft?.warnings) ? draft.warnings : []),
    [draft],
  )

  const effectiveDefaultShare = useMemo(
    () => validateShareAgainstSpaces(draft?.share, spaces),
    [draft, spaces],
  )

  const includedItems = useMemo(() => items.filter((item) => item.included), [items])
  const validIncludedItems = useMemo(
    () => includedItems.filter((item) => item.title.trim().length > 0),
    [includedItems],
  )
  const hasBlankIncludedTitle = includedItems.length > validIncludedItems.length

  const includedClasses = useMemo(
    () => recurringClasses.filter((row) => row.included),
    [recurringClasses],
  )
  const validIncludedClasses = useMemo(
    () =>
      includedClasses.filter(
        (row) => (row.title.trim() || row.courseCode.trim()).length > 0 && hasValidTimeRange(row),
      ),
    [includedClasses],
  )
  const hasInvalidIncludedClass = includedClasses.length > validIncludedClasses.length
  const recurringConflicts = useMemo(
    () => analyzeRecurringConflicts(recurringClasses, existingCommitments),
    [recurringClasses, existingCommitments],
  )
  const totalValidToSave = validIncludedItems.length + validIncludedClasses.length
  const totalSelectedCount = includedItems.length + includedClasses.length
  const totalDetectedCount = items.length + recurringClasses.length

  if (!draft) {
    return (
      <div className="sheet-root">
        <div className="sheet-backdrop" onClick={requestClose} aria-hidden="true" />
        <section className="sheet" role="dialog" aria-modal="true" aria-labelledby={titleId}>
          <div className="sheet-handle" aria-hidden="true" />
          <header className="sheet-header">
            <h2 id={titleId} className="sheet-title">
              Review extracted plan
            </h2>
            <button
              ref={closeBtnRef}
              type="button"
              className="icon-btn"
              onClick={requestClose}
              aria-label="Close review preview"
            >
              <span aria-hidden="true">✕</span>
            </button>
          </header>
          <div className="empty-state" style={{ padding: 'var(--space-5) var(--space-3)' }}>
            <span className="empty-illustration" aria-hidden="true">
              🌿
            </span>
            <p className="empty-title">No draft waiting right now</p>
            <p className="empty-body">
              This draft was already saved or cleared. Paste a new message anytime from + Add.
            </p>
            <button type="button" className="btn btn-primary" onClick={requestClose}>
              Done
            </button>
          </div>
        </section>
      </div>
    )
  }

  const updateItem = (itemId, patchOrFn) => {
    onUpdateDraft?.(draft.id, (current) => ({
      items: current.items.map((entry) => {
        if (entry.id !== itemId) return entry
        const patch = typeof patchOrFn === 'function' ? patchOrFn(entry) : patchOrFn
        return { ...entry, ...patch }
      }),
    }))
  }

  const updateRecurringClass = (classId, patchOrFn) => {
    onUpdateDraft?.(draft.id, (current) => ({
      recurringClasses: (current.recurringClasses || []).map((entry) => {
        if (entry.id !== classId) return entry
        const patch = typeof patchOrFn === 'function' ? patchOrFn(entry) : patchOrFn
        return { ...entry, ...patch }
      }),
    }))
  }

  const handleToggleAllClasses = () => {
    const allChecked =
      recurringClasses.length > 0 && recurringClasses.every((row) => row.included)
    const nextFlag = !allChecked
    onUpdateDraft?.(draft.id, (current) => ({
      recurringClasses: (current.recurringClasses || []).map((entry) => ({
        ...entry,
        included: nextFlag,
      })),
    }))
  }

  const handleToggleAll = () => {
    const allIncluded = items.length > 0 && items.every((item) => item.included)
    const nextFlag = !allIncluded
    onUpdateDraft?.(draft.id, (current) => ({
      items: current.items.map((entry) => ({ ...entry, included: nextFlag })),
    }))
  }

  const resolveItemShare = (item) =>
    item.shareOverride
      ? validateShareAgainstSpaces(item.shareOverride, spaces)
      : effectiveDefaultShare

  const handleApplyShareChoice = (choice) => {
    const normalized = validateShareAgainstSpaces(choice, spaces)
    if (sharePicker?.scope === 'item' && sharePicker.itemId) {
      updateItem(sharePicker.itemId, { shareOverride: normalized })
      return
    }
    onUpdateDraft?.(draft.id, (current) => ({
      share: normalized,
      items: current.items.map((entry) => ({ ...entry, shareOverride: null })),
    }))
  }

  const handleSubtaskTextChange = (itemId, stepIndex, nextText) => {
    updateItem(itemId, (entry) => {
      const nextSubtasks = [...entry.subtasks]
      nextSubtasks[stepIndex] = nextText
      return { subtasks: nextSubtasks, subtasksEdited: true }
    })
  }

  const handleRemoveSubtask = (itemId, stepIndex) => {
    updateItem(itemId, (entry) => ({
      subtasks: entry.subtasks.filter((_, idx) => idx !== stepIndex),
      subtasksEdited: true,
    }))
  }

  const handleAddSubtask = (itemId) => {
    const rawStep = String(stepDrafts[itemId] || '').trim()
    if (!rawStep) return
    if (rawStep.toLowerCase() === ENDOWED_STEP_TITLE.toLowerCase()) {
      setStepDrafts((prev) => ({ ...prev, [itemId]: '' }))
      return
    }
    updateItem(itemId, (entry) => {
      if (entry.subtasks.length >= 8) return {}
      return {
        subtasks: [...entry.subtasks, rawStep],
        subtasksEdited: true,
      }
    })
    setStepDrafts((prev) => ({ ...prev, [itemId]: '' }))
  }

  const handleSaveApproved = (event) => {
    event.preventDefault()
    if (totalValidToSave === 0 || hasBlankIncludedTitle || hasInvalidIncludedClass) return

    const approvedPayloads = validIncludedItems.map((item) => {
      const cleanTitle = item.title.trim()
      const finalCategory = normalizeTaskCategory(item.category)
      const initialCategory = normalizeTaskCategory(item.initialCategory ?? finalCategory)
      if (item.categoryEdited && finalCategory !== initialCategory) {
        learnCategoryCorrection(cleanTitle, finalCategory)
      }

      const { dueAt, hasTime } = combineDateAndTime(item.dateValue, item.timeValue)
      const cleanCourse = item.course.trim()
      const share = resolveItemShare(item)
      const cleanSubtasks = item.subtasks
        .map((step) => String(step || '').trim())
        .filter(
          (step) =>
            step.length > 0 && step.toLowerCase() !== ENDOWED_STEP_TITLE.toLowerCase(),
        )

      return {
        title: cleanTitle,
        category: finalCategory,
        course:
          cleanCourse && cleanCourse.toLowerCase() !== DEFAULT_COURSE.toLowerCase()
            ? cleanCourse
            : null,
        dueAt,
        hasTime,
        estimatedMinutes: clampEstimatedMinutes(item.estimatedMinutes, defaultMinutes),
        certainty: item.certainty === 'maybe' ? 'maybe' : 'confirmed',
        starterStepText: item.starterStepText.trim(),
        subtasks: cleanSubtasks,
        notes: item.notes.trim(),
        visibility: share.visibility,
        sharedSpaceId: share.sharedSpaceId,
      }
    })

    const approvedCommitments = validIncludedClasses.map((row) => ({
      title: row.title.trim() || row.courseCode.trim(),
      courseCode: row.courseCode.trim() || null,
      category: COMMITMENT_CATEGORIES.some((c) => c.id === row.category) ? row.category : 'class',
      dayOfWeek: Math.min(6, Math.max(0, Number(row.dayOfWeek) || 0)),
      startTime: normalizeClockTime(row.startTime, '09:00'),
      endTime: normalizeClockTime(row.endTime, '10:30'),
      location: row.location.trim() || null,
      isActive: true,
      visibility: 'busy_only',
    }))

    onApproveSave?.(draft, approvedPayloads, approvedCommitments)
    requestClose()
  }

  const handleDiscard = () => {
    onDiscardDraft?.(draft.id)
    requestClose()
  }

  const defaultShareDescription = describeShare(effectiveDefaultShare, spaces)
  const activeShareTargetItem =
    sharePicker?.scope === 'item'
      ? items.find((entry) => entry.id === sharePicker.itemId) ?? null
      : null
  const activeShareState = activeShareTargetItem
    ? resolveItemShare(activeShareTargetItem)
    : effectiveDefaultShare

  const allSelected = items.length > 0 && items.every((item) => item.included)

  return (
    <div className="sheet-root">
      <div className="sheet-backdrop" onClick={requestClose} aria-hidden="true" />
      <section className="sheet" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <div className="sheet-handle" aria-hidden="true" />
        <header className="sheet-header">
          <div>
            <h2 id={titleId} className="sheet-title">
              Review extracted plan
            </h2>
            <p className="sheet-subtitle">
              {totalSelectedCount} of {totalDetectedCount} selected · Edit anything before saving
            </p>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            className="icon-btn"
            onClick={requestClose}
            aria-label="Close review preview"
          >
            <span aria-hidden="true">✕</span>
          </button>
        </header>

        <form className="sheet-stack" onSubmit={handleSaveApproved} noValidate>
          {/* Trustworthy Automation Legend (Fact vs AI Estimate) */}
          <div className="ai-trust-legend" role="note" aria-label="Fact vs AI estimate legend">
            <div className="ai-trust-legend-badges">
              <TrustBadge kind="fact" />
              <span className="ai-trust-legend-text">Stated verbatim</span>
            </div>
            <div className="ai-trust-legend-badges">
              <TrustBadge kind="estimate" />
              <span className="ai-trust-legend-text">Inferred / editable</span>
            </div>
            {draft.sourceType && SOURCE_TYPE_LABELS[draft.sourceType] && (
              <span className="badge ai-source-badge">
                {SOURCE_TYPE_LABELS[draft.sourceType]}
              </span>
            )}
          </div>

          {/* Warnings from /api/parse (clipped edges, assumed times, missing dates, low contrast) */}
          {warnings.length > 0 && (
            <div className="ai-warnings-box" role="note">
              <p className="ai-warnings-title">
                <span aria-hidden="true">ℹ</span> Worth double-checking ({warnings.length})
              </p>
              <ul className="ai-warnings-list">
                {warnings.map((warning, idx) => (
                  <li key={`${idx}-${warning.slice(0, 24)}`}>{warning}</li>
                ))}
              </ul>
            </div>
          )}

          {/* Recurring Weekly Schedule Section (saves into recurring_commitments) */}
          {recurringClasses.length > 0 && (
            <section className="ai-recurring-section" aria-label="Recurring weekly schedule">
              <div className="section-head">
                <div>
                  <h3 className="section-title">
                    <span aria-hidden="true">🔁 </span>Recurring Weekly Schedule ({recurringClasses.length})
                  </h3>
                  <p className="qa-hint" style={{ marginTop: 2 }}>
                    Saves as weekly commitments (Busy Only by default for Hub sync)
                  </p>
                </div>
                {recurringClasses.length > 1 && (
                  <button
                    type="button"
                    className="btn btn-quiet btn-sm"
                    onClick={handleToggleAllClasses}
                  >
                    {recurringClasses.every((r) => r.included) ? 'Uncheck all' : 'Select all'}
                  </button>
                )}
              </div>

              {recurringConflicts.size > 0 && (
                <div className="ai-warnings-box" role="status">
                  <p className="ai-warnings-title">
                    <span aria-hidden="true">⚖️</span> Overlap or duplicate check ({recurringConflicts.size})
                  </p>
                  <p style={{ marginTop: 4 }}>
                    Some selected rows overlap each other or match an existing weekly commitment. You can uncheck or adjust them below.
                  </p>
                </div>
              )}

              <div className="ai-review-list">
                {recurringClasses.map((row, idx) => {
                  const rowIdPrefix = `${titleId}-cls-${row.id}`
                  const rowWarnings = recurringConflicts.get(row.id) || []
                  const badgeKind = row.edited
                    ? 'edited'
                    : row.timeIsEstimate
                      ? 'estimate'
                      : 'fact'
                  const hasHalfHourBorder =
                    draft.sourceType === 'grid_calendar' &&
                    row.timeIsEstimate &&
                    !row.edited &&
                    (String(row.startTime || '').endsWith(':30') ||
                      String(row.endTime || '').endsWith(':30'))

                  return (
                    <article
                      key={row.id}
                      className={`card ai-review-card ai-recurring-card${row.included ? '' : ' is-excluded'}`}
                      aria-label={`Weekly item ${idx + 1}: ${row.title}`}
                    >
                      <div className="ai-card-topbar">
                        <button
                          type="button"
                          className={`ai-include-btn${row.included ? ' is-included' : ''}`}
                          aria-pressed={row.included}
                          onClick={() => updateRecurringClass(row.id, { included: !row.included })}
                        >
                          <span className="subtask-check" aria-hidden="true">
                            {row.included ? '✓' : ''}
                          </span>
                          <span>{row.included ? 'Included' : 'Skipped'}</span>
                        </button>

                        <div className="badge-row">
                          <span className="badge badge-started">
                            <span aria-hidden="true">🔁</span> Weekly
                          </span>
                          <TrustBadge kind={badgeKind} />
                          {hasHalfHourBorder && row.included && (
                            <span className="badge badge-maybe">
                              <span aria-hidden="true">🕒</span> Check border time
                            </span>
                          )}
                        </div>
                      </div>

                      {!row.included ? (
                        <p className="ai-excluded-summary">
                          <span className="ai-excluded-title">
                            {row.courseCode ? `${row.courseCode} · ` : ''}
                            {row.title}
                          </span>{' '}
                          · {DAY_NAMES[row.dayOfWeek]} {row.startTime}–{row.endTime} — skipped
                        </p>
                      ) : (
                        <div className="ai-card-fields">
                          {rowWarnings.length > 0 && (
                            <div className="ai-row-warn-list" role="alert">
                              {rowWarnings.map((msg, wIdx) => (
                                <p key={`${row.id}-warn-${wIdx}`} className="badge badge-maybe ai-row-warn-badge">
                                  <span aria-hidden="true">⚠</span> {msg}
                                </p>
                              ))}
                            </div>
                          )}

                          <div className="two-col">
                            <div>
                              <label className="field-label" htmlFor={`${rowIdPrefix}-code`}>
                                Code
                              </label>
                              <input
                                id={`${rowIdPrefix}-code`}
                                className="text-input"
                                type="text"
                                value={row.courseCode}
                                onChange={(event) =>
                                  updateRecurringClass(row.id, {
                                    courseCode: event.target.value,
                                    edited: true,
                                  })
                                }
                                placeholder="e.g. CSIT321"
                                maxLength={40}
                              />
                            </div>
                            <div>
                              <label className="field-label" htmlFor={`${rowIdPrefix}-cat`}>
                                Category
                              </label>
                              <select
                                id={`${rowIdPrefix}-cat`}
                                className="text-input"
                                value={row.category}
                                onChange={(event) =>
                                  updateRecurringClass(row.id, {
                                    category: event.target.value,
                                    edited: true,
                                  })
                                }
                              >
                                {COMMITMENT_CATEGORIES.map((cat) => (
                                  <option key={cat.id} value={cat.id}>
                                    {cat.icon} {cat.label}
                                  </option>
                                ))}
                              </select>
                            </div>
                          </div>

                          <div>
                            <label className="field-label" htmlFor={`${rowIdPrefix}-title`}>
                              Title
                            </label>
                            <input
                              id={`${rowIdPrefix}-title`}
                              className="text-input"
                              type="text"
                              value={row.title}
                              onChange={(event) =>
                                updateRecurringClass(row.id, {
                                  title: event.target.value,
                                  edited: true,
                                })
                              }
                              placeholder="Class, shift, org meeting, or routine"
                              maxLength={120}
                            />
                          </div>

                          <div>
                            <label className="field-label" htmlFor={`${rowIdPrefix}-day`}>
                              Day
                            </label>
                            <select
                              id={`${rowIdPrefix}-day`}
                              className="text-input"
                              value={row.dayOfWeek}
                              onChange={(event) =>
                                updateRecurringClass(row.id, {
                                  dayOfWeek: Number(event.target.value),
                                  edited: true,
                                })
                              }
                            >
                              {WEEK_ORDER.map((dow) => (
                                <option key={dow} value={dow}>
                                  {DAY_NAMES[dow]}
                                </option>
                              ))}
                            </select>
                          </div>

                          <div className="ai-recurring-grid">
                            <div>
                              <label className="field-label" htmlFor={`${rowIdPrefix}-start`}>
                                Start
                              </label>
                              <TimeInput
                                id={`${rowIdPrefix}-start`}
                                value={row.startTime}
                                onChange={(nextStart) =>
                                  updateRecurringClass(row.id, {
                                    startTime: nextStart,
                                    edited: true,
                                  })
                                }
                                ariaLabel={`Start time for ${row.title || row.courseCode || 'commitment'}`}
                              />
                            </div>
                            <div>
                              <label className="field-label" htmlFor={`${rowIdPrefix}-end`}>
                                End
                              </label>
                              <TimeInput
                                id={`${rowIdPrefix}-end`}
                                value={row.endTime}
                                onChange={(nextEnd) =>
                                  updateRecurringClass(row.id, {
                                    endTime: nextEnd,
                                    edited: true,
                                  })
                                }
                                ariaLabel={`End time for ${row.title || row.courseCode || 'commitment'}`}
                              />
                            </div>
                          </div>

                          <div>
                            <label className="field-label" htmlFor={`${rowIdPrefix}-loc`}>
                              Location / mode
                            </label>
                            <input
                              id={`${rowIdPrefix}-loc`}
                              className="text-input"
                              type="text"
                              value={row.location}
                              onChange={(event) =>
                                updateRecurringClass(row.id, {
                                  location: event.target.value,
                                  edited: true,
                                })
                              }
                              placeholder="Room, ONLINE, or venue"
                              maxLength={100}
                            />
                          </div>
                        </div>
                      )}
                    </article>
                  )
                })}
              </div>
            </section>
          )}

          {/* Default Visibility = Private + Optional Single-Record Push to Share (for one-time tasks) */}
          {items.length > 0 && (
          <div className="detail-share-bar" style={{ marginTop: 0 }}>
            <div>
              <p className="field-label" style={{ marginBottom: 2 }}>
                Visibility for selected items
              </p>
              <p className="qa-hint" style={{ marginTop: 0 }}>
                {defaultShareDescription.full}
              </p>
            </div>
            <ShareVisibilityPill
              visibility={effectiveDefaultShare.visibility}
              sharedSpaceId={effectiveDefaultShare.sharedSpaceId}
              spaces={spaces}
              onClick={() => setSharePicker({ scope: 'all' })}
              showCaret
            />
          </div>
          )}

          {/* Bulk select toggle when multiple items were extracted */}
          {items.length > 1 && (
            <div className="section-head">
              <span className="section-title">Extracted items ({items.length})</span>
              <button
                type="button"
                className="btn btn-quiet btn-sm"
                onClick={handleToggleAll}
              >
                {allSelected ? 'Uncheck all' : 'Select all'}
              </button>
            </div>
          )}

          {/* Editable Item Cards */}
          <div className="ai-review-list">
            {items.map((item, index) => {
              const itemIdPrefix = `${titleId}-item-${item.id}`
              const itemShare = resolveItemShare(item)
              const { dueAt, hasTime } = combineDateAndTime(item.dateValue, item.timeValue)
              const formattedDuePreview = dueAt ? formatDue(dueAt, hasTime) : null
              const dueBadgeKind = item.dueEdited
                ? 'edited'
                : item.dateValue
                  ? item.dueIsFact
                    ? 'fact'
                    : 'estimate'
                  : 'missing-date'
              const durationBadgeKind = item.durationEdited
                ? 'edited'
                : item.durationIsEstimate
                  ? 'estimate'
                  : 'fact'
              const activeSubtaskCount = item.subtasks.filter((s) => s.trim().length > 0).length
              const categoryMeta = getTaskCategoryMeta(item.category)
              const isCategoryPickerOpen = openCategoryItemId === item.id

              return (
                <article
                  key={item.id}
                  className={`card ai-review-card${item.included ? '' : ' is-excluded'}`}
                  aria-label={`Extracted item ${index + 1}: ${item.title || 'Untitled'}`}
                >
                  {/* Card Top Bar: Include/Exclude Toggle + Per-Item Share Pill */}
                  <div className="ai-card-topbar">
                    <button
                      type="button"
                      className={`ai-include-btn${item.included ? ' is-included' : ''}`}
                      aria-pressed={item.included}
                      onClick={() => updateItem(item.id, { included: !item.included })}
                    >
                      <span className="subtask-check" aria-hidden="true">
                        {item.included ? '✓' : ''}
                      </span>
                      <span>
                        {item.included ? `Item ${index + 1} · Included` : `Item ${index + 1} · Excluded`}
                      </span>
                    </button>

                    {item.included && (
                      <ShareVisibilityPill
                        visibility={itemShare.visibility}
                        sharedSpaceId={itemShare.sharedSpaceId}
                        spaces={spaces}
                        onClick={() => setSharePicker({ scope: 'item', itemId: item.id })}
                        showCaret
                      />
                    )}
                  </div>

                  {!item.included ? (
                    <p className="ai-excluded-summary">
                      <span aria-hidden="true">{categoryMeta.icon} </span>
                      <span>{categoryMeta.label} · </span>
                      <span className="ai-excluded-title">{item.title || 'Untitled task'}</span>
                      {formattedDuePreview ? ` · ${formattedDuePreview}` : ''} — skipped on save
                    </p>
                  ) : (
                    <div className="ai-card-fields">
                      {/* 0. Tappable Multi-Cue Activity Category Pill + Local Learning Picker */}
                      <div className="ai-category-section">
                        <div className="ai-category-row">
                          <button
                            type="button"
                            className="ai-category-pill"
                            style={{
                              '--cat-pill-bg': `var(${categoryMeta.cssVar}-bg)`,
                              '--cat-pill-fg': `var(${categoryMeta.cssVar}-fg)`,
                            }}
                            aria-expanded={isCategoryPickerOpen}
                            aria-label={`Activity category: ${categoryMeta.label}. Tap to change`}
                            onClick={() =>
                              setOpenCategoryItemId((prev) => (prev === item.id ? null : item.id))
                            }
                          >
                            <span aria-hidden="true">{categoryMeta.icon}</span>
                            <span>{categoryMeta.label}</span>
                            <span className="ai-category-caret" aria-hidden="true">
                              {isCategoryPickerOpen ? '▴' : '▾'}
                            </span>
                          </button>
                          <TrustBadge kind={item.categoryEdited ? 'edited' : 'estimate'} />
                        </div>

                        {isCategoryPickerOpen && (
                          <div
                            className="ai-category-picker"
                            role="group"
                            aria-label={`Choose activity category for ${item.title || `item ${index + 1}`}`}
                          >
                            {TASK_CATEGORIES.map((option) => {
                              const isSelected = option.id === categoryMeta.id
                              return (
                                <button
                                  key={option.id}
                                  type="button"
                                  className={`ai-category-option${isSelected ? ' is-selected' : ''}`}
                                  style={{
                                    '--cat-pill-bg': `var(${option.cssVar}-bg)`,
                                    '--cat-pill-fg': `var(${option.cssVar}-fg)`,
                                  }}
                                  aria-pressed={isSelected}
                                  onClick={() => {
                                    const baseCat = normalizeTaskCategory(
                                      item.initialCategory ?? item.category,
                                    )
                                    updateItem(item.id, {
                                      category: option.id,
                                      categoryEdited: option.id !== baseCat,
                                    })
                                    setOpenCategoryItemId(null)
                                  }}
                                >
                                  <span aria-hidden="true">{option.icon}</span>
                                  <span>{option.label}</span>
                                  {isSelected && (
                                    <span className="ai-category-check" aria-hidden="true">
                                      ✓
                                    </span>
                                  )}
                                </button>
                              )
                            })}
                          </div>
                        )}
                      </div>

                      {/* 1. Title */}
                      <div>
                        <div className="ai-field-head">
                          <label className="field-label" htmlFor={`${itemIdPrefix}-title`}>
                            Title
                          </label>
                          <TrustBadge kind={item.titleEdited ? 'edited' : 'fact'} />
                        </div>
                        <input
                          id={`${itemIdPrefix}-title`}
                          className="text-input"
                          type="text"
                          value={item.title}
                          onChange={(event) =>
                            updateItem(item.id, {
                              title: event.target.value,
                              titleEdited: true,
                            })
                          }
                          placeholder="Actionable task title"
                          maxLength={200}
                          required
                        />
                        {!item.title.trim() && (
                          <p className="qa-hint smart-paste-over" role="alert">
                            Add a short title (or exclude this item) before saving.
                          </p>
                        )}
                      </div>

                      {/* 2. Course or Subject */}
                      <div>
                        <div className="ai-field-head">
                          <label className="field-label" htmlFor={`${itemIdPrefix}-course`}>
                            Course or subject (blank = {DEFAULT_COURSE})
                          </label>
                          {item.courseEdited ? (
                            <TrustBadge kind="edited" />
                          ) : item.courseIsFact ? (
                            <TrustBadge kind="fact" />
                          ) : null}
                        </div>
                        <input
                          id={`${itemIdPrefix}-course`}
                          className="text-input"
                          type="text"
                          value={item.course}
                          onChange={(event) =>
                            updateItem(item.id, {
                              course: event.target.value,
                              courseEdited: true,
                            })
                          }
                          placeholder="e.g. CS 180 or GE Ethics"
                          maxLength={60}
                        />
                      </div>

                      {/* 3. Due Date & Time */}
                      <div>
                        <div className="ai-field-head">
                          <span className="field-label">Target date & time</span>
                          <TrustBadge kind={dueBadgeKind} />
                        </div>
                        <div className="two-col">
                          <div>
                            <label className="visually-hidden" htmlFor={`${itemIdPrefix}-date`}>
                              Target date for {item.title || `item ${index + 1}`}
                            </label>
                            <input
                              id={`${itemIdPrefix}-date`}
                              className="text-input"
                              type="date"
                              value={item.dateValue}
                              onChange={(event) => {
                                const nextDate = event.target.value
                                updateItem(item.id, {
                                  dateValue: nextDate,
                                  timeValue: nextDate ? item.timeValue : '',
                                  dueEdited: true,
                                })
                              }}
                            />
                          </div>
                          <div>
                            <label className="visually-hidden" htmlFor={`${itemIdPrefix}-time`}>
                              Target time for {item.title || `item ${index + 1}`}
                            </label>
                            <input
                              id={`${itemIdPrefix}-time`}
                              className="text-input"
                              type="time"
                              value={item.timeValue}
                              disabled={!item.dateValue}
                              onChange={(event) =>
                                updateItem(item.id, {
                                  timeValue: event.target.value,
                                  dueEdited: true,
                                })
                              }
                            />
                          </div>
                        </div>
                        {(formattedDuePreview || item.dateValue) && (
                          <div className="ai-date-subrow">
                            {formattedDuePreview && (
                              <span className="qa-hint" style={{ marginTop: 0 }}>
                                📅 {formattedDuePreview}
                              </span>
                            )}
                            <div className="ai-date-clear-btns">
                              {item.timeValue && (
                                <button
                                  type="button"
                                  className="btn btn-quiet btn-sm"
                                  onClick={() =>
                                    updateItem(item.id, { timeValue: '', dueEdited: true })
                                  }
                                >
                                  Clear time
                                </button>
                              )}
                              <button
                                type="button"
                                className="btn btn-quiet btn-sm"
                                onClick={() =>
                                  updateItem(item.id, {
                                    dateValue: '',
                                    timeValue: '',
                                    dueEdited: true,
                                  })
                                }
                              >
                                Clear date
                              </button>
                            </div>
                          </div>
                        )}
                      </div>

                      {/* 4. Estimated Duration */}
                      <fieldset className="option-group">
                        <div className="ai-field-head">
                          <legend style={{ marginBottom: 0 }}>Estimated focus</legend>
                          <TrustBadge kind={durationBadgeKind} />
                        </div>
                        <div className="option-list" style={{ marginTop: 6 }}>
                          {DURATION_OPTIONS.map((mins) => (
                            <button
                              key={mins}
                              type="button"
                              className="option-btn"
                              aria-pressed={Number(item.estimatedMinutes) === mins}
                              onClick={() =>
                                updateItem(item.id, {
                                  estimatedMinutes: mins,
                                  durationEdited: true,
                                })
                              }
                            >
                              {mins}m
                            </button>
                          ))}
                        </div>
                        <div className="ai-custom-minutes-row">
                          <label
                            className="qa-hint"
                            htmlFor={`${itemIdPrefix}-minutes`}
                            style={{ marginTop: 0 }}
                          >
                            Exact minutes (5–480):
                          </label>
                          <input
                            id={`${itemIdPrefix}-minutes`}
                            className="text-input ai-minutes-input"
                            type="number"
                            min={5}
                            max={480}
                            step={5}
                            value={item.estimatedMinutes}
                            onChange={(event) => {
                              const rawVal = event.target.value
                              updateItem(item.id, {
                                estimatedMinutes:
                                  rawVal === ''
                                    ? ''
                                    : Math.min(480, Math.max(1, Number(rawVal) || 0)),
                                durationEdited: true,
                              })
                            }}
                            onBlur={() =>
                              updateItem(item.id, {
                                estimatedMinutes: clampEstimatedMinutes(
                                  item.estimatedMinutes,
                                  defaultMinutes,
                                ),
                              })
                            }
                          />
                        </div>
                      </fieldset>

                      {/* 5. Certainty (Confirmed / Maybe) */}
                      <fieldset className="option-group">
                        <div className="ai-field-head">
                          <legend style={{ marginBottom: 0 }}>Certainty</legend>
                          <TrustBadge kind={item.certaintyEdited ? 'edited' : 'fact'} />
                        </div>
                        <div className="option-list" style={{ marginTop: 6 }}>
                          <button
                            type="button"
                            className="option-btn"
                            aria-pressed={item.certainty === 'confirmed'}
                            onClick={() =>
                              updateItem(item.id, {
                                certainty: 'confirmed',
                                certaintyEdited: true,
                              })
                            }
                          >
                            <span aria-hidden="true">✓ </span>Confirmed
                          </button>
                          <button
                            type="button"
                            className="option-btn"
                            aria-pressed={item.certainty === 'maybe'}
                            onClick={() =>
                              updateItem(item.id, {
                                certainty: 'maybe',
                                certaintyEdited: true,
                              })
                            }
                          >
                            <span aria-hidden="true">? </span>Maybe
                          </button>
                        </div>
                      </fieldset>

                      {/* 6. 15-Minute Starter Step */}
                      <div>
                        <div className="ai-field-head">
                          <label className="field-label" htmlFor={`${itemIdPrefix}-starter`}>
                            15-minute starter step
                          </label>
                          <TrustBadge kind={item.starterEdited ? 'edited' : 'estimate'} />
                        </div>
                        <input
                          id={`${itemIdPrefix}-starter`}
                          className="text-input"
                          type="text"
                          value={item.starterStepText}
                          onChange={(event) =>
                            updateItem(item.id, {
                              starterStepText: event.target.value,
                              starterEdited: true,
                            })
                          }
                          placeholder="Smallest 10–20m first step to get moving…"
                          maxLength={200}
                        />
                      </div>

                      {/* 7. Subtasks Breakdown (with Endowed Progress Step 1 pre-checked) */}
                      <div className="subtask-box" style={{ marginTop: 0 }}>
                        <div className="ai-field-head">
                          <span className="switch-title" style={{ fontSize: 'var(--font-size-sm)' }}>
                            Subtasks breakdown
                          </span>
                          <TrustBadge kind={item.subtasksEdited ? 'edited' : 'estimate'} />
                        </div>

                        {activeSubtaskCount > 0 ? (
                          <p className="qa-hint">
                            Step 1 (“{ENDOWED_STEP_TITLE}”) is pre-checked automatically — starting you at 1 of{' '}
                            {activeSubtaskCount + 1} steps done!
                          </p>
                        ) : (
                          <p className="qa-hint">
                            Simple 1-step task. Add a step below if you want a checklist with Step 1 (“{ENDOWED_STEP_TITLE}”) pre-checked.
                          </p>
                        )}

                        {item.subtasks.length > 0 && (
                          <ul className="subtask-checklist">
                            {/* Endowed Progress Step 1 (locked pre-checked preview) */}
                            <li className="subtask-item is-done ai-endowed-row">
                              <div className="ai-endowed-static">
                                <span className="subtask-check" aria-hidden="true">
                                  ✓
                                </span>
                                <span className="subtask-text">
                                  {ENDOWED_STEP_TITLE}
                                  <span className="subtask-origin"> · Starter (pre-checked)</span>
                                </span>
                              </div>
                            </li>

                            {item.subtasks.map((stepText, stepIdx) => (
                              <li key={`${item.id}-step-${stepIdx}`} className="ai-subtask-edit-row">
                                <label
                                  className="visually-hidden"
                                  htmlFor={`${itemIdPrefix}-step-${stepIdx}`}
                                >
                                  Step {stepIdx + 2}
                                </label>
                                <input
                                  id={`${itemIdPrefix}-step-${stepIdx}`}
                                  className="text-input"
                                  type="text"
                                  value={stepText}
                                  onChange={(event) =>
                                    handleSubtaskTextChange(item.id, stepIdx, event.target.value)
                                  }
                                  placeholder={`Step ${stepIdx + 2}`}
                                  maxLength={160}
                                />
                                <button
                                  type="button"
                                  className="icon-btn"
                                  onClick={() => handleRemoveSubtask(item.id, stepIdx)}
                                  aria-label={`Remove step ${stepText || stepIdx + 2}`}
                                >
                                  <span aria-hidden="true">✕</span>
                                </button>
                              </li>
                            ))}
                          </ul>
                        )}

                        {item.subtasks.length < 8 && (
                          <div className="subtask-add-row">
                            <label
                              className="visually-hidden"
                              htmlFor={`${itemIdPrefix}-new-step`}
                            >
                              Add a subtask step
                            </label>
                            <input
                              id={`${itemIdPrefix}-new-step`}
                              className="text-input"
                              type="text"
                              value={stepDrafts[item.id] || ''}
                              onChange={(event) =>
                                setStepDrafts((prev) => ({
                                  ...prev,
                                  [item.id]: event.target.value,
                                }))
                              }
                              onKeyDown={(event) => {
                                if (event.key === 'Enter') {
                                  event.preventDefault()
                                  handleAddSubtask(item.id)
                                }
                              }}
                              placeholder="Add a small step…"
                              maxLength={160}
                            />
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              onClick={() => handleAddSubtask(item.id)}
                            >
                              + Step
                            </button>
                          </div>
                        )}
                      </div>

                      {/* 8. Private Notes */}
                      <div>
                        <label className="field-label" htmlFor={`${itemIdPrefix}-notes`}>
                          Context notes (always private to you)
                        </label>
                        <input
                          id={`${itemIdPrefix}-notes`}
                          className="text-input"
                          type="text"
                          value={item.notes}
                          onChange={(event) =>
                            updateItem(item.id, { notes: event.target.value })
                          }
                          placeholder="Room, submission link, or groupmates…"
                          maxLength={500}
                        />
                      </div>
                    </div>
                  )}
                </article>
              )
            })}
          </div>

          {/* Primary Save Action + Visually Separated Discard Action */}
          <div className="ai-review-footer">
            {totalSelectedCount === 0 && (
              <p className="qa-hint" style={{ textAlign: 'center', marginBottom: 'var(--space-2)' }}>
                Include at least one item above to save to your planner, or discard this draft below.
              </p>
            )}
            <button
              type="submit"
              className="btn btn-primary btn-block"
              disabled={totalValidToSave === 0 || hasBlankIncludedTitle || hasInvalidIncludedClass}
            >
              <span aria-hidden="true">✓</span> Approve & Save{' '}
              {[
                validIncludedClasses.length > 0
                  ? `${validIncludedClasses.length} weekly`
                  : null,
                validIncludedItems.length > 0
                  ? `${validIncludedItems.length} ${validIncludedItems.length === 1 ? 'task' : 'tasks'}`
                  : null,
              ]
                .filter(Boolean)
                .join(' + ')}
            </button>

            <div className="task-secondary">
              <button type="button" className="btn btn-quiet" onClick={requestClose}>
                Keep draft for later
              </button>
              <button
                type="button"
                className="btn btn-danger-outline btn-sm"
                onClick={handleDiscard}
              >
                Discard draft
              </button>
            </div>
          </div>
        </form>
      </section>

      {sharePicker && (
        <ShareVisibilitySheet
          taskTitle={
            activeShareTargetItem
              ? activeShareTargetItem.title.trim() || 'Extracted task'
              : `${includedItems.length} selected ${includedItems.length === 1 ? 'task' : 'tasks'}`
          }
          visibility={activeShareState.visibility}
          sharedSpaceId={activeShareState.sharedSpaceId}
          spaces={spaces}
          onClose={() => setSharePicker(null)}
          onSelect={handleApplyShareChoice}
          onOpenSpacesSettings={() => {
            onClose?.()
            onOpenSpacesSettings?.()
          }}
        />
      )}
    </div>
  )
}
