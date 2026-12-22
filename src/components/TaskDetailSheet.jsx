import { useId, useMemo, useRef, useState } from 'react'
import { CheckIcon, CloseIcon } from './Icons'
import ShareVisibilitySheet, { ShareVisibilityPill } from './ShareVisibilitySheet'
import { useBackToClose, useOverlayBehavior } from '../hooks/useBackToClose'
import { combineDateAndTime, toDateInputValue, toTimeInputValue } from '../utils/dates'
import { getCalibrationSuggestion, recordActualDuration } from '../utils/durationCalibration'
import { describeShare, normalizeShare } from '../utils/spaceModel'
import { DEFAULT_COURSE, getSubtaskProgress } from '../utils/taskModel'
import { getTaskSuggestions } from '../utils/taskSuggestions'

const DURATION_OPTIONS = [15, 25, 45, 60, 90]

/**
 * Mobile bottom sheet to edit a task, flip Hub privacy, or break it into subtasks (WBS 1.3.3 & 2.1.2).
 * - Hooked into browser history (`popstate`) via `useBackToClose` for Android Back.
 * - Endowed Progress rule: Adding the first subtask automatically creates & pre-checks
 *   Step 1 ("Plan captured") before the user's custom step!
 * - Single-record Push-to-Share: displays the multi-cue visibility pill to flip privacy anytime.
 */
export default function TaskDetailSheet({
  task,
  subtasks,
  spaces = [],
  existingTasks = [],
  existingClasses = [],
  inline = false,
  onClose,
  onSaveTask,
  onUpdateShare,
  onDropTask,
  onAddSubtask,
  onToggleSubtask,
  onDeleteSubtask,
  onOpenSpacesSettings,
}) {
  const initialShare = normalizeShare({
    visibility: task.visibility,
    sharedSpaceId: task.sharedSpaceId,
  })

  const [title, setTitle] = useState(task.title)
  const [course, setCourse] = useState(task.course || '')
  const [dateValue, setDateValue] = useState(() => toDateInputValue(task.dueAt))
  const [timeValue, setTimeValue] = useState(() => toTimeInputValue(task.dueAt, task.hasTime))
  const [estimatedMinutes, setEstimatedMinutes] = useState(task.estimatedMinutes || 25)
  const [certainty, setCertainty] = useState(task.certainty || 'confirmed')
  const [share, setShare] = useState(initialShare)
  const [starterStepText, setStarterStepText] = useState(task.starterStepText || '')
  const [notes, setNotes] = useState(task.notes || '')
  const [stepDraft, setStepDraft] = useState('')
  const [shareSheetOpen, setShareSheetOpen] = useState(false)
  const [dismissedSuggestions, setDismissedSuggestions] = useState(() => ({}))
  const [actualLoggedMinutes, setActualLoggedMinutes] = useState(null)
  const [dismissedCalibration, setDismissedCalibration] = useState(false)

  const titleId = useId()
  const stepInputRef = useRef(null)

  const overlayKey = 'task-detail'
  const requestClose = useBackToClose(!inline, onClose, overlayKey)
  useOverlayBehavior(requestClose, stepInputRef, overlayKey, !inline)
  const handleClose = inline ? onClose : requestClose

  const progress = getSubtaskProgress(subtasks)
  const shareDescription = describeShare(share, spaces)

  const suggestions = useMemo(
    () =>
      getTaskSuggestions({
        rawTitle: title,
        existingTasks: existingTasks.filter((item) => item?.id !== task.id),
        existingClasses,
        courseOrSubject: course,
      }),
    [title, existingTasks, existingClasses, course, task.id],
  )

  const visibleTitleSuggestions = dismissedSuggestions.titles
    ? []
    : suggestions.titleSuggestions
  const noteAlreadyContainsSuggestion =
    Boolean(suggestions.descriptionSuggestion) &&
    notes.toLowerCase().includes(suggestions.descriptionSuggestion.toLowerCase())
  const showDescriptionChip =
    Boolean(suggestions.descriptionSuggestion) &&
    !dismissedSuggestions.description &&
    !noteAlreadyContainsSuggestion
  const showCourseChip =
    Boolean(suggestions.courseSuggestion) &&
    !dismissedSuggestions.course &&
    course.trim().length === 0
  const hasAnySuggestion =
    visibleTitleSuggestions.length > 0 || showDescriptionChip || showCourseChip

  const handleApplyDescription = () => {
    const suggestion = suggestions.descriptionSuggestion
    if (!suggestion) return
    setNotes((current) => {
      const trimmed = current.trim()
      if (!trimmed) return suggestion
      if (trimmed.toLowerCase().includes(suggestion.toLowerCase())) return current
      return `${trimmed}\n${suggestion}`.slice(0, 500)
    })
    setDismissedSuggestions((prev) => ({ ...prev, description: true }))
  }

  const handleAddStep = (event) => {
    event.preventDefault()
    const trimmed = stepDraft.trim()
    if (!trimmed) {
      stepInputRef.current?.focus()
      return
    }
    onAddSubtask(task.id, trimmed)
    setStepDraft('')
    stepInputRef.current?.focus()
  }

  const handleShareChange = (choice) => {
    const nextShare = normalizeShare(choice)
    setShare(nextShare)
    onUpdateShare?.(task.id, choice)
  }

  const handleSaveDetails = (event) => {
    event.preventDefault()
    const cleanTitle = title.trim() || task.title
    const { dueAt, hasTime } = combineDateAndTime(dateValue, timeValue)
    const cleanCourse = course.trim()
    onSaveTask(task.id, {
      title: cleanTitle,
      course: cleanCourse && cleanCourse.toLowerCase() !== 'general' ? cleanCourse : null,
      dueAt,
      hasTime,
      estimatedMinutes,
      certainty,
      visibility: share.visibility,
      sharedSpaceId: share.sharedSpaceId,
      starterStepText: starterStepText.trim(),
      notes: notes.trim(),
    })
    if (!inline) requestClose()
  }

  const handleDrop = () => {
    onDropTask(task.id)
    handleClose?.()
  }

  const sheetBody = (
    <>
      {!inline && <div className="sheet-handle" aria-hidden="true" />}
      <header className="sheet-header">
        <h2 id={titleId} className="sheet-title">
          Task & steps
        </h2>
        <button
          type="button"
          className="icon-btn close-with-kbd"
          onClick={handleClose}
          aria-label="Close task details"
          title="Close (Esc)"
        >
          <kbd className="kbd-hint" aria-hidden="true">
            Esc
          </kbd>
          <CloseIcon />
        </button>
      </header>

        {/* Single-record Hub Privacy Pill (WBS 2.1.2) */}
        <div className="detail-share-bar">
          <div>
            <p className="field-label" style={{ marginBottom: 2 }}>
              Shared Space privacy
            </p>
            <p className="qa-hint" style={{ marginTop: 0 }}>
              {shareDescription.full}
            </p>
          </div>
          <ShareVisibilityPill
            visibility={share.visibility}
            sharedSpaceId={share.sharedSpaceId}
            spaces={spaces}
            onClick={() => setShareSheetOpen(true)}
            showCaret
          />
        </div>

        {/* Subtask Breakdown (Endowed Progress) */}
        <div className="subtask-box">
          <div className="section-head">
            <p className="switch-title">Break into small steps</p>
            {progress && (
              <span className="badge badge-confirmed">
                <CheckIcon /> {progress.label}
              </span>
            )}
          </div>

          {!progress ? (
            <p className="qa-hint">
              Add your first small step below — Step 1 (“Plan captured”) is automatically checked off for you.
            </p>
          ) : (
            <div className="subtask-progress">
              <div
                className="subtask-progress-track"
                role="meter"
                aria-valuemin={0}
                aria-valuemax={progress.total}
                aria-valuenow={progress.done}
                aria-valuetext={progress.label}
              >
                <div
                  className="subtask-progress-fill"
                  style={{ transform: `scaleX(${progress.ratio})` }}
                />
              </div>
            </div>
          )}

          {subtasks.length > 0 && (
            <ul className="subtask-checklist">
              {subtasks.map((step) => (
                <li key={step.id} className={`subtask-item${step.completed ? ' is-done' : ''}`}>
                  <button
                    type="button"
                    className="subtask-toggle"
                    onClick={() => onToggleSubtask(step.id)}
                    aria-pressed={step.completed}
                  >
                    <span className="subtask-check" aria-hidden="true">
                      {step.completed ? '✓' : ''}
                    </span>
                    <span className="subtask-text">
                      {step.title}
                      {step.origin === 'system' && (
                        <span className="subtask-origin"> · Starter</span>
                      )}
                    </span>
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    onClick={() => onDeleteSubtask(step.id)}
                    aria-label={`Remove step ${step.title}`}
                  >
                    <CloseIcon />
                  </button>
                </li>
              ))}
            </ul>
          )}

          <form className="subtask-add-row" onSubmit={handleAddStep}>
            <label htmlFor={`${titleId}-new-step`} className="visually-hidden">
              Add a step
            </label>
            <input
              id={`${titleId}-new-step`}
              ref={stepInputRef}
              className="text-input"
              type="text"
              value={stepDraft}
              onChange={(event) => setStepDraft(event.target.value)}
              placeholder={
                subtasks.length === 0
                  ? 'First small step (e.g. Outline 3 bullet points)'
                  : 'Add next small step…'
              }
              maxLength={140}
            />
            <button type="submit" className="btn btn-primary btn-sm">
              + Step
            </button>
          </form>
        </div>

        {/* Task Details Form */}
        <form className="sheet-stack" onSubmit={handleSaveDetails}>
          <div>
            <label className="field-label" htmlFor={`${titleId}-title`}>
              Title
            </label>
            <input
              id={`${titleId}-title`}
              className="text-input"
              type="text"
              value={title}
              onChange={(event) => {
                setTitle(event.target.value)
                setDismissedSuggestions({})
              }}
              maxLength={200}
              required
            />

            {hasAnySuggestion && (
              <div className="smart-suggest-box" role="region" aria-label="Based on your pattern">
                <div className="smart-suggest-head">
                  <span className="smart-suggest-label">Based on your pattern</span>
                  <button
                    type="button"
                    className="smart-suggest-dismiss"
                    onClick={() =>
                      setDismissedSuggestions({ titles: true, description: true, course: true })
                    }
                    aria-label="Dismiss suggestions"
                  >
                    <CloseIcon />
                  </button>
                </div>

                <div className="smart-suggest-row">
                  {visibleTitleSuggestions.map((candidate) => (
                    <button
                      key={candidate}
                      type="button"
                      className="suggest-chip"
                      onClick={() => {
                        setTitle(candidate)
                        setDismissedSuggestions((prev) => ({ ...prev, titles: true }))
                      }}
                    >
                      {candidate}
                    </button>
                  ))}

                  {showDescriptionChip && (
                    <button
                      type="button"
                      className="suggest-chip suggest-chip-accent"
                      onClick={handleApplyDescription}
                    >
                      Apply description
                    </button>
                  )}

                  {showCourseChip && (
                    <button
                      type="button"
                      className="suggest-chip suggest-chip-accent"
                      onClick={() => {
                        setCourse(suggestions.courseSuggestion)
                        setDismissedSuggestions((prev) => ({ ...prev, course: true }))
                      }}
                    >
                      <span aria-hidden="true">#</span> Set course: {suggestions.courseSuggestion}
                    </button>
                  )}
                </div>

                {showDescriptionChip && (
                  <p className="smart-suggest-desc-preview">
                    Adds to Notes: “{suggestions.descriptionSuggestion}”
                  </p>
                )}
              </div>
            )}
          </div>

          <div>
            <label className="field-label" htmlFor={`${titleId}-course`}>
              Course or subject (blank = {DEFAULT_COURSE})
            </label>
            <input
              id={`${titleId}-course`}
              className="text-input"
              type="text"
              value={course}
              onChange={(event) => setCourse(event.target.value)}
              placeholder="e.g. CHEM 101"
              maxLength={60}
            />
          </div>

          <div className="two-col">
            <div>
              <label className="field-label" htmlFor={`${titleId}-date`}>
                Target date
              </label>
              <input
                id={`${titleId}-date`}
                className="text-input"
                type="date"
                value={dateValue}
                onChange={(event) => {
                  setDateValue(event.target.value)
                  if (!event.target.value) setTimeValue('')
                }}
              />
            </div>
            <div>
              <label className="field-label" htmlFor={`${titleId}-time`}>
                Time (optional)
              </label>
              <input
                id={`${titleId}-time`}
                className="text-input"
                type="time"
                value={timeValue}
                disabled={!dateValue}
                onChange={(event) => setTimeValue(event.target.value)}
              />
            </div>
          </div>

          {dateValue && (
            <div>
              <button
                type="button"
                className="btn btn-quiet btn-sm"
                onClick={() => {
                  setDateValue('')
                  setTimeValue('')
                }}
              >
                Clear target date
              </button>
            </div>
          )}

          <fieldset className="option-group">
            <legend>Estimated focus</legend>
            <div className="option-list">
              {DURATION_OPTIONS.map((mins) => (
                <button
                  key={mins}
                  type="button"
                  className="option-btn"
                  aria-pressed={estimatedMinutes === mins}
                  onClick={() => setEstimatedMinutes(mins)}
                >
                  {mins}m
                </button>
              ))}
            </div>
            {(() => {
              if (dismissedCalibration) return null
              const cal = getCalibrationSuggestion({
                course,
                category: task.category || 'task',
                currentEstimate: estimatedMinutes,
              })
              if (!cal) return null
              return (
                <div className="calibration-suggest-row">
                  <span className="calibration-suggest-text">{cal.message}</span>
                  <button
                    type="button"
                    className="suggest-chip suggest-chip-accent"
                    onClick={() => {
                      setEstimatedMinutes(cal.suggestedMinutes)
                      setDismissedCalibration(true)
                    }}
                  >
                    Apply ~{cal.suggestedMinutes}m
                  </button>
                </div>
              )
            })()}
            {task.status === 'done' && (
              <div className="calibration-suggest-row">
                <span className="calibration-suggest-text">
                  {actualLoggedMinutes
                    ? `Logged ~${actualLoggedMinutes}m actual`
                    : 'Actual time (optional):'}
                </span>
                {!actualLoggedMinutes &&
                  [15, 25, 45].map((mins) => (
                    <button
                      key={mins}
                      type="button"
                      className="calibration-chip"
                      onClick={() => {
                        recordActualDuration({
                          course,
                          category: task.category || 'task',
                          estimatedMinutes,
                          actualMinutes: mins,
                        })
                        setActualLoggedMinutes(mins)
                      }}
                    >
                      {mins}m
                    </button>
                  ))}
              </div>
            )}
          </fieldset>

          <fieldset className="option-group">
            <legend>Certainty</legend>
            <div className="option-list">
              <button
                type="button"
                className="option-btn"
                aria-pressed={certainty === 'confirmed'}
                onClick={() => setCertainty('confirmed')}
              >
                Confirmed
              </button>
              <button
                type="button"
                className="option-btn"
                aria-pressed={certainty === 'maybe'}
                onClick={() => setCertainty('maybe')}
              >
                Maybe
              </button>
            </div>
          </fieldset>

          <div>
            <label className="field-label" htmlFor={`${titleId}-starter`}>
              15-minute starter step (optional)
            </label>
            <input
              id={`${titleId}-starter`}
              className="text-input"
              type="text"
              value={starterStepText}
              onChange={(event) => setStarterStepText(event.target.value)}
              placeholder="e.g. Open the doc and jot 3 rough bullet points"
              maxLength={200}
            />
          </div>

          <div>
            <label className="field-label" htmlFor={`${titleId}-notes`}>
              Notes (always private to you)
            </label>
            <textarea
              id={`${titleId}-notes`}
              className="text-input"
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
              placeholder="Links, rubric notes, or room details…"
              maxLength={500}
            />
          </div>

          <button type="submit" className="btn btn-primary btn-block">
            Save changes
          </button>

          <div className="task-secondary" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-quiet" onClick={handleDrop}>
              Not doing this anymore
            </button>
          </div>
        </form>
    </>
  )

  const shareModal = shareSheetOpen && (
    <ShareVisibilitySheet
      taskTitle={title.trim() || task.title}
      visibility={share.visibility}
      sharedSpaceId={share.sharedSpaceId}
      spaces={spaces}
      onClose={() => setShareSheetOpen(false)}
      onSelect={handleShareChange}
      onOpenSpacesSettings={() => {
        if (!inline) onClose?.()
        onOpenSpacesSettings?.()
      }}
    />
  )

  if (inline) {
    return (
      <>
        <section className="card detail-inline-panel" aria-labelledby={titleId}>
          {sheetBody}
        </section>
        {shareModal}
      </>
    )
  }

  return (
    <div className="sheet-root">
      <div className="sheet-backdrop" onClick={requestClose} aria-hidden="true" />
      <section className="sheet" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        {sheetBody}
      </section>
      {shareModal}
    </div>
  )
}
