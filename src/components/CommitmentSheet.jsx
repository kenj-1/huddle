import { useId, useRef, useState } from 'react'
import { useBackToClose, useOverlayBehavior } from '../hooks/useBackToClose'
import { SHORT_DAY_NAMES, WEEK_ORDER } from '../utils/dates'
import { COMMITMENT_CATEGORIES } from '../utils/taskModel'

/**
 * Mobile bottom sheet to add or edit weekly `recurring_commitments` (WBS 1.3.2).
 * Fields: title, category, course_code, day_of_week, start_time, end_time, location.
 * Hooked into `popstate` via `useBackToClose` for Android Back gesture.
 */
export default function CommitmentSheet({ initialItem = null, defaultVisibility = 'busy_only', onClose, onSave }) {
  const isEditing = Boolean(initialItem)
  const todayDow = new Date().getDay()

  const [title, setTitle] = useState(initialItem?.title ?? '')
  const [category, setCategory] = useState(initialItem?.category ?? 'class')
  const [courseCode, setCourseCode] = useState(initialItem?.courseCode ?? '')
  const [selectedDays, setSelectedDays] = useState(() =>
    initialItem ? [Number(initialItem.dayOfWeek)] : [todayDow],
  )
  const [startTime, setStartTime] = useState(initialItem?.startTime ?? '09:00')
  const [endTime, setEndTime] = useState(initialItem?.endTime ?? '10:30')
  const [location, setLocation] = useState(initialItem?.location ?? '')
  const [validationError, setValidationError] = useState('')

  const titleId = useId()
  const titleInputRef = useRef(null)

  const requestClose = useBackToClose(true, onClose, 'commitment-sheet')
  useOverlayBehavior(requestClose, titleInputRef, 'commitment-sheet')

  const toggleDay = (dow) => {
    if (isEditing) {
      setSelectedDays([dow])
      return
    }
    setSelectedDays((current) =>
      current.includes(dow)
        ? current.length > 1
          ? current.filter((d) => d !== dow)
          : current
        : [...current, dow],
    )
  }

  const handleSubmit = (event) => {
    event.preventDefault()
    setValidationError('')

    const cleanTitle = title.trim()
    if (!cleanTitle) {
      setValidationError('Please add a title (for example, “Math 21 Lecture”).')
      titleInputRef.current?.focus()
      return
    }
    if (!startTime || !endTime || endTime <= startTime) {
      setValidationError('End time needs to be after start time.')
      return
    }

    onSave({
      id: initialItem?.id ?? null,
      title: cleanTitle,
      category,
      courseCode: courseCode.trim() || null,
      days: selectedDays,
      startTime,
      endTime,
      location: location.trim() || null,
      visibility: initialItem?.visibility ?? defaultVisibility,
    })
    requestClose()
  }

  return (
    <div className="sheet-root">
      <div className="sheet-backdrop" onClick={requestClose} aria-hidden="true" />
      <section className="sheet" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <div className="sheet-handle" aria-hidden="true" />
        <header className="sheet-header">
          <h2 id={titleId} className="sheet-title">
            {isEditing ? 'Edit weekly commitment' : 'Add weekly commitment'}
          </h2>
          <button type="button" className="icon-btn" onClick={requestClose} aria-label="Close">
            <span aria-hidden="true">✕</span>
          </button>
        </header>
        <p className="sheet-subtitle">
          Classes, shifts, or org meetings repeat every week and show up automatically on Today.
        </p>

        <form className="sheet-stack" onSubmit={handleSubmit} noValidate>
          {validationError && (
            <div className="notice notice-error" role="alert">
              <span className="notice-icon" aria-hidden="true">
                !
              </span>
              <p>{validationError}</p>
            </div>
          )}

          <div>
            <label className="field-label" htmlFor={`${titleId}-title`}>
              Title
            </label>
            <input
              id={`${titleId}-title`}
              ref={titleInputRef}
              className="text-input"
              type="text"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder="e.g. Organic Chemistry Lecture"
              maxLength={120}
              required
            />
          </div>

          <fieldset className="option-group">
            <legend>Category</legend>
            <div className="option-list">
              {COMMITMENT_CATEGORIES.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  className="option-btn"
                  aria-pressed={category === cat.id}
                  onClick={() => setCategory(cat.id)}
                >
                  <span aria-hidden="true">{cat.icon} </span>
                  {cat.label}
                </button>
              ))}
            </div>
          </fieldset>

          <fieldset className="option-group">
            <legend>{isEditing ? 'Day of week' : 'Repeats on (tap one or more days)'}</legend>
            <div className="option-list">
              {WEEK_ORDER.map((dow) => (
                <button
                  key={dow}
                  type="button"
                  className="option-btn"
                  aria-pressed={selectedDays.includes(dow)}
                  onClick={() => toggleDay(dow)}
                >
                  {SHORT_DAY_NAMES[dow]}
                </button>
              ))}
            </div>
          </fieldset>

          <div className="two-col">
            <div>
              <label className="field-label" htmlFor={`${titleId}-start`}>
                Start time
              </label>
              <input
                id={`${titleId}-start`}
                className="text-input"
                type="time"
                value={startTime}
                onChange={(event) => setStartTime(event.target.value)}
                required
              />
            </div>
            <div>
              <label className="field-label" htmlFor={`${titleId}-end`}>
                End time
              </label>
              <input
                id={`${titleId}-end`}
                className="text-input"
                type="time"
                value={endTime}
                onChange={(event) => setEndTime(event.target.value)}
                required
              />
            </div>
          </div>

          <div className="two-col">
            <div>
              <label className="field-label" htmlFor={`${titleId}-course`}>
                Course code (optional)
              </label>
              <input
                id={`${titleId}-course`}
                className="text-input"
                type="text"
                value={courseCode}
                onChange={(event) => setCourseCode(event.target.value)}
                placeholder="e.g. CHEM 102"
                maxLength={32}
              />
            </div>
            <div>
              <label className="field-label" htmlFor={`${titleId}-location`}>
                Location (optional)
              </label>
              <input
                id={`${titleId}-location`}
                className="text-input"
                type="text"
                value={location}
                onChange={(event) => setLocation(event.target.value)}
                placeholder="e.g. Rm 204 / Zoom"
                maxLength={80}
              />
            </div>
          </div>

          <button type="submit" className="btn btn-primary btn-block">
            {isEditing ? 'Save changes' : selectedDays.length > 1 ? `Add to ${selectedDays.length} days` : 'Add commitment'}
          </button>
        </form>
      </section>
    </div>
  )
}
