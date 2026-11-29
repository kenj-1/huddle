import { useEffect, useId, useMemo, useRef, useState } from 'react'
import ShareVisibilitySheet, { ShareVisibilityPill } from './ShareVisibilitySheet'
import { useBackToClose, useOverlayBehavior } from '../hooks/useBackToClose'
import { formatDue } from '../utils/dates'
import { parseQuickAdd } from '../utils/parseQuickAdd'
import { normalizeShare } from '../utils/spaceModel'
import { readJSON, removeKey, STORAGE_KEYS, writeJSON } from '../utils/storage'
import { DEFAULT_ESTIMATE_MINUTES } from '../utils/taskModel'

const DURATION_OPTIONS = [15, 25, 45, 60, 90]

function buildEmptyDraft(defaultMinutes = DEFAULT_ESTIMATE_MINUTES) {
  return {
    text: '',
    course: '',
    estimatedMinutes: defaultMinutes,
    certainty: 'confirmed',
    visibility: 'private',
    sharedSpaceId: null,
    ignoredDates: [],
    detailsOpen: false,
  }
}

function loadDraft(defaultMinutes) {
  const base = buildEmptyDraft(defaultMinutes)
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
 * - Live chrono-node date chip (dismissible; dismissed phrases are remembered in the draft).
 * - Optional details: course/subject, duration, Maybe/Confirmed.
 * - Draft auto-saved to localStorage on every change.
 * - Android Back gesture closes the sheet via history.pushState/popstate.
 */
export default function QuickAddSheet({
  defaultMinutes = DEFAULT_ESTIMATE_MINUTES,
  spaces = [],
  onClose,
  onSave,
  onOpenSpacesSettings,
}) {
  const [initialDraft] = useState(() => loadDraft(defaultMinutes))
  const [draft, setDraft] = useState(initialDraft)
  const [shareSheetOpen, setShareSheetOpen] = useState(false)

  const inputRef = useRef(null)
  const titleId = useId()
  const detailsId = useId()
  const hintId = useId()

  const overlayKey = 'quick-add'
  const requestClose = useBackToClose(true, onClose, overlayKey)
  useOverlayBehavior(requestClose, inputRef, overlayKey)

  // Validate saved draft's sharedSpaceId against current spaces list so deleted spaces fall back to Private.
  const effectiveShare = useMemo(() => {
    if (draft.visibility === 'private' || !draft.sharedSpaceId) {
      return { visibility: 'private', sharedSpaceId: null }
    }
    const exists = spaces.some((s) => s.id === draft.sharedSpaceId)
    return exists
      ? normalizeShare({ visibility: draft.visibility, sharedSpaceId: draft.sharedSpaceId })
      : { visibility: 'private', sharedSpaceId: null }
  }, [draft.visibility, draft.sharedSpaceId, spaces])

  // Automatic draft preservation.
  useEffect(() => {
    if (hasDraftContent(draft)) writeJSON(STORAGE_KEYS.quickAddDraft, draft)
    else removeKey(STORAGE_KEYS.quickAddDraft)
  }, [draft])

  const parsed = useMemo(
    () => parseQuickAdd(draft.text, { ignoredText: draft.ignoredDates }),
    [draft.text, draft.ignoredDates],
  )
  const canSave = parsed.cleanTitle.length > 0
  const dueLabel = parsed.parsedDate ? formatDue(parsed.parsedDate, parsed.hasTime) : null

  const update = (patch) => setDraft((current) => ({ ...current, ...patch }))

  const handleTextChange = (event) => {
    const text = event.target.value
    update(text.trim() ? { text } : { text, ignoredDates: [] })
  }

  const dismissDate = () => {
    if (!parsed.matchedText) return
    update({ ignoredDates: [...draft.ignoredDates, parsed.matchedText.toLowerCase()] })
    inputRef.current?.focus()
  }

  const handleSubmit = (event) => {
    event.preventDefault()
    if (!canSave) {
      inputRef.current?.focus()
      return
    }
    onSave({
      title: parsed.cleanTitle,
      dueAt: parsed.parsedDate ? parsed.parsedDate.toISOString() : null,
      hasTime: parsed.hasTime,
      course: draft.course.trim() || null,
      estimatedMinutes: draft.estimatedMinutes,
      certainty: draft.certainty,
      visibility: effectiveShare.visibility,
      sharedSpaceId: effectiveShare.sharedSpaceId,
    })
    removeKey(STORAGE_KEYS.quickAddDraft)
    setDraft(buildEmptyDraft(defaultMinutes))
    requestClose()
  }

  const restored = hasDraftContent(initialDraft) && draft.text === initialDraft.text

  return (
    <div className="sheet-root">
      <div className="sheet-backdrop" onClick={requestClose} aria-hidden="true" />
      <section className="sheet" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <div className="sheet-handle" aria-hidden="true" />
        <header className="sheet-header">
          <h2 id={titleId} className="sheet-title">
            Quick add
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
              placeholder="e.g. Lab report due Fri 5pm"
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

          {/* Compact 1-tap visibility pill right below the input bar (defaults to 🔒 Private) */}
          <div className="qa-quick-pills">
            <ShareVisibilityPill
              visibility={effectiveShare.visibility}
              sharedSpaceId={effectiveShare.sharedSpaceId}
              spaces={spaces}
              onClick={() => setShareSheetOpen(true)}
              showCaret
            />
            {dueLabel && (
              <span className="chip">
                <span aria-hidden="true">📅</span>
                <span>{dueLabel}</span>
                <button
                  type="button"
                  className="chip-dismiss"
                  onClick={dismissDate}
                  aria-label={`Remove date ${dueLabel}`}
                >
                  <span aria-hidden="true">✕</span>
                </button>
              </span>
            )}
          </div>

          {dueLabel && parsed.cleanTitle !== draft.text.trim() && (
            <p className="qa-saves-as" aria-live="polite">
              Saves as “{parsed.cleanTitle}”
            </p>
          )}

          <p id={hintId} className="qa-hint">
            {restored ? '↺ Picked up your saved draft. ' : ''}
            Just a title is enough — dates like “tomorrow 3pm” are picked up automatically.
          </p>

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
                      aria-pressed={draft.estimatedMinutes === minutes}
                      onClick={() => update({ estimatedMinutes: minutes })}
                    >
                      {minutes}m
                    </button>
                  ))}
                </div>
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
