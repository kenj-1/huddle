import { useEffect, useId, useMemo, useRef, useState } from 'react'
import ShareVisibilitySheet, { ShareVisibilityPill } from './ShareVisibilitySheet'
import { useBackToClose, useOverlayBehavior } from '../hooks/useBackToClose'
import { formatDue } from '../utils/dates'
import { getCalibrationSuggestion } from '../utils/durationCalibration'
import { parseQuickAddText } from '../utils/parseQuickAdd'
import { normalizeShare } from '../utils/spaceModel'
import { readJSON, removeKey, STORAGE_KEYS, writeJSON } from '../utils/storage'
import { DEFAULT_ESTIMATE_MINUTES } from '../utils/taskModel'
import { getTaskSuggestions } from '../utils/taskSuggestions'

const DURATION_OPTIONS = [15, 25, 30, 45, 60, 90, 120]

function buildEmptyDraft(defaultMinutes = DEFAULT_ESTIMATE_MINUTES) {
  return {
    text: '',
    course: '',
    estimatedMinutes: defaultMinutes,
    manualDuration: false,
    certainty: 'confirmed',
    visibility: 'private',
    sharedSpaceId: null,
    ignoredDates: [],
    detailsOpen: false,
  }
}

function loadDraft(defaultMinutes, prefill = null) {
  const base = buildEmptyDraft(defaultMinutes)
  if (prefill && typeof prefill === 'object') {
    const share = normalizeShare({
      visibility: prefill.visibility ?? 'private',
      sharedSpaceId: prefill.sharedSpaceId ?? null,
    })
    return {
      ...base,
      estimatedMinutes: Number(prefill.estimatedMinutes) || defaultMinutes,
      manualDuration: Boolean(prefill.estimatedMinutes),
      visibility: share.visibility,
      sharedSpaceId: share.sharedSpaceId,
    }
  }

  const saved = readJSON(STORAGE_KEYS.quickAddDraft, null)
  if (!saved || typeof saved !== 'object') return base
  const share = normalizeShare({
    visibility: saved.visibility,
    sharedSpaceId: saved.sharedSpaceId,
  })
  return {
    ...base,
    ...saved,
    text: typeof saved.text === 'string' ? saved.text : '',
    course: typeof saved.course === 'string' ? saved.course : '',
    manualDuration: Boolean(saved.manualDuration),
    visibility: share.visibility,
    sharedSpaceId: share.sharedSpaceId,
    ignoredDates: Array.isArray(saved.ignoredDates) ? saved.ignoredDates : [],
  }
}

function hasDraftContent(draft) {
  return Boolean(
    draft.text.trim() ||
      draft.course.trim() ||
      (draft.visibility !== 'private' && draft.sharedSpaceId),
  )
}

/**
 * Jakob's Law capture: one chat-like input, title is the ONLY required field.
 * - Defaults to `🔒 Private` with a compact 1-tap visibility pill right below the input bar (WBS 2.1.2).
 * - Supports optional `prefill` handoff from "Find a Common Time", Hub, or Calendar date selection.
 * - Live chrono-node date chip (dismissible; dismissed phrases are remembered in the draft).
 * - Draft auto-saved to localStorage on every change.
 * - Android Back gesture closes the sheet via history.pushState/popstate.
 */
export default function QuickAddSheet({
  defaultMinutes = DEFAULT_ESTIMATE_MINUTES,
  spaces = [],
  existingTasks = [],
  existingClasses = [],
  prefill = null,
  readyAiDraftCount = 0,
  onClose,
  onSave,
  onOpenSmartPaste,
  onOpenReadyReview,
  onOpenSpacesSettings,
}) {
  const [initialDraft] = useState(() => loadDraft(defaultMinutes, prefill))
  const [draft, setDraft] = useState(initialDraft)
  const [prefillSlot, setPrefillSlot] = useState(() =>
    prefill?.dueAt
      ? {
          dueAt: prefill.dueAt,
          hasTime: Boolean(prefill.hasTime),
          scheduledStart: prefill.scheduledStart ?? null,
          scheduledEnd: prefill.scheduledEnd ?? null,
          slotLabel:
            prefill.slotLabel || formatDue(prefill.dueAt, Boolean(prefill.hasTime)),
        }
      : null,
  )
  const [shareSheetOpen, setShareSheetOpen] = useState(false)
  const [dismissedSuggestions, setDismissedSuggestions] = useState(() => ({}))
  const [dismissedCalibration, setDismissedCalibration] = useState(false)

  const inputRef = useRef(null)
  const titleId = useId()
  const detailsId = useId()
  const hintId = useId()

  const overlayKey = 'quick-add'
  const requestClose = useBackToClose(true, onClose, overlayKey)
  useOverlayBehavior(requestClose, inputRef, overlayKey)

  const effectiveShare = useMemo(() => {
    if (draft.visibility === 'private' || !draft.sharedSpaceId) {
      return { visibility: 'private', sharedSpaceId: null }
    }
    const exists = spaces.some((s) => s.id === draft.sharedSpaceId)
    return exists
      ? normalizeShare({ visibility: draft.visibility, sharedSpaceId: draft.sharedSpaceId })
      : { visibility: 'private', sharedSpaceId: null }
  }, [draft.visibility, draft.sharedSpaceId, spaces])

  // Automatic draft preservation (only overwrite global draft when not an empty prefill).
  useEffect(() => {
    if (prefill && !draft.text.trim() && !draft.course.trim()) return
    if (hasDraftContent(draft)) writeJSON(STORAGE_KEYS.quickAddDraft, draft)
    else removeKey(STORAGE_KEYS.quickAddDraft)
  }, [draft, prefill])

  const parsed = useMemo(
    () => parseQuickAddText(draft.text, { ignoredText: draft.ignoredDates }),
    [draft.text, draft.ignoredDates],
  )
  const suggestions = useMemo(
    () =>
      getTaskSuggestions({
        rawTitle: parsed.cleanTitle || draft.text,
        existingTasks,
        existingClasses,
        courseOrSubject: draft.course,
      }),
    [parsed.cleanTitle, draft.text, existingTasks, existingClasses, draft.course],
  )
  const visibleTitleSuggestions = dismissedSuggestions.titles
    ? []
    : suggestions.titleSuggestions
  const showCourseChip =
    Boolean(suggestions.courseSuggestion) &&
    !dismissedSuggestions.course &&
    draft.course.trim().length === 0
  const hasAnySuggestion = visibleTitleSuggestions.length > 0 || showCourseChip
  const canSave = parsed.cleanTitle.length > 0
  const detectedMinutes = parsed.estimatedMinutes
  const effectiveEstimatedMinutes =
    !draft.manualDuration && detectedMinutes
      ? detectedMinutes
      : Number(draft.estimatedMinutes) || defaultMinutes

  const typedBaseDueLabel = parsed.parsedDate
    ? formatDue(parsed.parsedDate, parsed.hasTime)
    : null
  const typedDueLabel = typedBaseDueLabel
    ? detectedMinutes || draft.manualDuration
      ? `${typedBaseDueLabel} · ${effectiveEstimatedMinutes}m`
      : typedBaseDueLabel
    : null
  const activeDueLabel = typedDueLabel || prefillSlot?.slotLabel || null

  const update = (patch) => setDraft((current) => ({ ...current, ...patch }))

  const handleTextChange = (event) => {
    const text = event.target.value
    setDismissedSuggestions({})
    update(
      text.trim()
        ? { text }
        : { text, ignoredDates: [], manualDuration: false, estimatedMinutes: defaultMinutes },
    )
  }

  const handleApplyTitleSuggestion = (candidate) => {
    const nextText =
      parsed.matchedText && parsed.parsedDate
        ? `${candidate} ${parsed.matchedText}`
        : candidate
    update({ text: nextText })
    setDismissedSuggestions((prev) => ({ ...prev, titles: true }))
    inputRef.current?.focus()
  }

  const dismissDate = () => {
    if (parsed.matchedText) {
      update({ ignoredDates: [...draft.ignoredDates, parsed.matchedText.toLowerCase()] })
    } else if (prefillSlot) {
      setPrefillSlot(null)
    }
    inputRef.current?.focus()
  }

  const handleSubmit = (event) => {
    event.preventDefault()
    if (!canSave) {
      inputRef.current?.focus()
      return
    }

    let dueAt = null
    let hasTime = false
    let scheduledStart = null
    let scheduledEnd = null

    if (parsed.parsedDate) {
      dueAt = parsed.parsedDate.toISOString()
      hasTime = parsed.hasTime
      if (hasTime) {
        scheduledStart = dueAt
        scheduledEnd = new Date(
          parsed.parsedDate.getTime() +
            (Number(effectiveEstimatedMinutes) || DEFAULT_ESTIMATE_MINUTES) * 60_000,
        ).toISOString()
      }
    } else if (prefillSlot?.dueAt) {
      dueAt = prefillSlot.dueAt
      hasTime = prefillSlot.hasTime
      scheduledStart = prefillSlot.scheduledStart
      scheduledEnd =
        prefillSlot.scheduledStart && effectiveEstimatedMinutes
          ? new Date(
              new Date(prefillSlot.scheduledStart).getTime() +
                Number(effectiveEstimatedMinutes) * 60_000,
            ).toISOString()
          : prefillSlot.scheduledEnd
    }

    onSave({
      title: parsed.cleanTitle,
      dueAt,
      hasTime,
      scheduledStart,
      scheduledEnd,
      course: draft.course.trim() || null,
      estimatedMinutes: effectiveEstimatedMinutes,
      certainty: draft.certainty,
      visibility: effectiveShare.visibility,
      sharedSpaceId: effectiveShare.sharedSpaceId,
    })
    removeKey(STORAGE_KEYS.quickAddDraft)
    setDraft(buildEmptyDraft(defaultMinutes))
    setPrefillSlot(null)
    requestClose()
  }

  const restored =
    !prefill && hasDraftContent(initialDraft) && draft.text === initialDraft.text

  return (
    <div className="sheet-root">
      <div className="sheet-backdrop" onClick={requestClose} aria-hidden="true" />
      <section className="sheet" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <div className="sheet-handle" aria-hidden="true" />
        <header className="sheet-header">
          <h2 id={titleId} className="sheet-title">
            {prefill?.sharedSpaceId ? 'Schedule shared plan' : 'Quick add'}
          </h2>
          <button
            type="button"
            className="icon-btn"
            onClick={requestClose}
            aria-label="Close quick add"
          >
            <span aria-hidden="true">✕</span>
          </button>
        </header>

        <form className="qa-form" onSubmit={handleSubmit} noValidate>
          <div className="qa-bar">
            <label htmlFor={`${titleId}-input`} className="visually-hidden">
              What do you need to do?
            </label>
            <input
              id={`${titleId}-input`}
              ref={inputRef}
              className="qa-input"
              type="text"
              value={draft.text}
              onChange={handleTextChange}
              placeholder={
                prefill?.sharedSpaceId
                  ? 'e.g. Thesis group sync or project huddle'
                  : 'e.g. Lab report due Fri 5pm'
              }
              autoComplete="off"
              enterKeyHint="send"
              aria-describedby={hintId}
              maxLength={200}
            />
            <button type="submit" className="qa-send" disabled={!canSave} aria-label="Save task">
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.4"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M12 19V5M5 12l7-7 7 7" />
              </svg>
            </button>
          </div>

          {/* Compact 1-tap visibility pill + dismissible date/slot chip */}
          <div className="qa-quick-pills">
            <ShareVisibilityPill
              visibility={effectiveShare.visibility}
              sharedSpaceId={effectiveShare.sharedSpaceId}
              spaces={spaces}
              onClick={() => setShareSheetOpen(true)}
              showCaret
            />
            {activeDueLabel && (
              <span className="chip">
                <span aria-hidden="true">📅</span>
                <span>{activeDueLabel}</span>
                <button
                  type="button"
                  className="chip-dismiss"
                  onClick={dismissDate}
                  aria-label={`Remove date ${activeDueLabel}`}
                >
                  <span aria-hidden="true">✕</span>
                </button>
              </span>
            )}
          </div>

          {typedDueLabel && parsed.cleanTitle !== draft.text.trim() && (
            <p className="qa-saves-as" aria-live="polite">
              Saves as “{parsed.cleanTitle}”
            </p>
          )}

          {hasAnySuggestion && (
            <div className="smart-suggest-box" role="region" aria-label="Based on your pattern">
              <div className="smart-suggest-head">
                <span className="smart-suggest-label">
                  <span aria-hidden="true">✨</span> Based on your pattern
                </span>
                <button
                  type="button"
                  className="smart-suggest-dismiss"
                  onClick={() => setDismissedSuggestions({ titles: true, course: true })}
                  aria-label="Dismiss suggestions"
                >
                  <span aria-hidden="true">✕</span>
                </button>
              </div>
              <div className="smart-suggest-row">
                {visibleTitleSuggestions.map((candidate) => (
                  <button
                    key={candidate}
                    type="button"
                    className="suggest-chip"
                    onClick={() => handleApplyTitleSuggestion(candidate)}
                  >
                    <span aria-hidden="true">✨</span> {candidate}
                  </button>
                ))}
                {showCourseChip && (
                  <button
                    type="button"
                    className="suggest-chip suggest-chip-accent"
                    onClick={() => {
                      update({ course: suggestions.courseSuggestion })
                      setDismissedSuggestions((prev) => ({ ...prev, course: true }))
                    }}
                  >
                    <span aria-hidden="true">#</span> Set course: {suggestions.courseSuggestion}
                  </button>
                )}
              </div>
            </div>
          )}

          <p id={hintId} className="qa-hint">
            {restored ? '↺ Picked up your saved draft. ' : ''}
            {prefillSlot && !typedDueLabel
              ? `Pre-filled for ${prefillSlot.slotLabel} (${effectiveEstimatedMinutes}m) — just type a title.`
              : 'Just a title is enough — dates like “tomorrow 3pm” or “ugma 7-8am” are picked up automatically.'}
          </p>

          {onOpenSmartPaste && (
            <div className="qa-smart-paste-row">
              <button
                type="button"
                className="smart-paste-entry"
                onClick={onOpenSmartPaste}
              >
                <span className="smart-paste-entry-icon" aria-hidden="true">
                  ✨
                </span>
                <span className="smart-paste-entry-copy">
                  <span className="smart-paste-entry-title">
                    Paste message or scan screenshot
                  </span>
                  <span className="smart-paste-entry-sub">
                    Extract tasks & dates from Messenger, LMS posts, or photos
                  </span>
                </span>
                <span className="smart-paste-entry-arrow" aria-hidden="true">
                  →
                </span>
              </button>
              {readyAiDraftCount > 0 && onOpenReadyReview && (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm btn-block"
                  onClick={onOpenReadyReview}
                >
                  <span aria-hidden="true">✓</span> Review extracted plan ({readyAiDraftCount}{' '}
                  ready)
                </button>
              )}
            </div>
          )}

          <button
            type="button"
            className="btn btn-quiet qa-details-toggle"
            aria-expanded={draft.detailsOpen}
            aria-controls={detailsId}
            onClick={() => update({ detailsOpen: !draft.detailsOpen })}
          >
            Add details (optional) <span className="qa-chevron" aria-hidden="true">▾</span>
          </button>

          {draft.detailsOpen && (
            <div id={detailsId} className="qa-details">
              <div>
                <label className="field-label" htmlFor={`${detailsId}-course`}>
                  Course or subject
                </label>
                <input
                  id={`${detailsId}-course`}
                  className="text-input"
                  type="text"
                  value={draft.course}
                  onChange={(event) => update({ course: event.target.value })}
                  placeholder="e.g. CHEM 101"
                  autoComplete="off"
                  maxLength={60}
                />
              </div>

              <fieldset className="option-group">
                <legend>How long, roughly?</legend>
                <div className="option-list">
                  {DURATION_OPTIONS.map((minutes) => (
                    <button
                      key={minutes}
                      type="button"
                      className="option-btn"
                      aria-pressed={effectiveEstimatedMinutes === minutes}
                      onClick={() => update({ estimatedMinutes: minutes, manualDuration: true })}
                    >
                      {minutes}m
                    </button>
                  ))}
                </div>
                {(() => {
                  if (dismissedCalibration) return null
                  const cal = getCalibrationSuggestion({
                    course: draft.course || suggestions.courseSuggestion || '',
                    category: 'task',
                    currentEstimate: effectiveEstimatedMinutes,
                  })
                  if (!cal) return null
                  return (
                    <div className="calibration-suggest-row">
                      <span className="calibration-suggest-text">
                        {cal.message}
                      </span>
                      <button
                        type="button"
                        className="suggest-chip suggest-chip-accent"
                        onClick={() => {
                          update({ estimatedMinutes: cal.suggestedMinutes, manualDuration: true })
                          setDismissedCalibration(true)
                        }}
                      >
                        Apply ~{cal.suggestedMinutes}m
                      </button>
                    </div>
                  )
                })()}
              </fieldset>

              <fieldset className="option-group">
                <legend>How sure is this?</legend>
                <div className="option-list">
                  <button
                    type="button"
                    className="option-btn"
                    aria-pressed={draft.certainty === 'confirmed'}
                    onClick={() => update({ certainty: 'confirmed' })}
                  >
                    <span aria-hidden="true">✓ </span>Confirmed
                  </button>
                  <button
                    type="button"
                    className="option-btn"
                    aria-pressed={draft.certainty === 'maybe'}
                    onClick={() => update({ certainty: 'maybe' })}
                  >
                    <span aria-hidden="true">? </span>Maybe
                  </button>
                </div>
              </fieldset>
            </div>
          )}
        </form>
      </section>

      {shareSheetOpen && (
        <ShareVisibilitySheet
          taskTitle={parsed.cleanTitle || ''}
          visibility={effectiveShare.visibility}
          sharedSpaceId={effectiveShare.sharedSpaceId}
          spaces={spaces}
          onClose={() => setShareSheetOpen(false)}
          onSelect={({ visibility, sharedSpaceId }) => {
            update({ visibility, sharedSpaceId })
          }}
          onOpenSpacesSettings={() => {
            onClose?.()
            onOpenSpacesSettings?.()
          }}
        />
      )}
    </div>
  )
}
