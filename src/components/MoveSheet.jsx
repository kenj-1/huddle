import { useId, useMemo, useRef, useState } from 'react'
import { CloseIcon } from './Icons'
import { useBackToClose, useOverlayBehavior } from '../hooks/useBackToClose'
import { addDays, formatDue, startOfDay } from '../utils/dates'

function atTime(date, hours, minutes = 0) {
  const result = new Date(date)
  result.setHours(hours, minutes, 0, 0)
  return result
}

/** Realistic, shame-free reschedule options relative to "now". */
function buildMoveOptions(task, now) {
  const today = startOfDay(now)
  const original = task.dueAt ? new Date(task.dueAt) : null
  const keepTime = (day) =>
    task.hasTime && original ? atTime(day, original.getHours(), original.getMinutes()) : day
  const options = []

  const laterToday = new Date(now)
  laterToday.setMinutes(0, 0, 0)
  laterToday.setHours(laterToday.getHours() + 2)
  if (laterToday.getHours() <= 21 && laterToday.getDate() === now.getDate()) {
    options.push({ id: 'later', label: 'Later today', dueAt: laterToday, hasTime: true })
  }

  const tomorrow = addDays(today, 1)
  options.push({ id: 'tomorrow', label: 'Tomorrow', dueAt: keepTime(tomorrow), hasTime: Boolean(task.hasTime) })

  const weekday = today.getDay() // 0 Sun … 6 Sat
  if (weekday >= 1 && weekday <= 4) {
    const saturday = addDays(today, 6 - weekday)
    options.push({ id: 'weekend', label: 'This weekend', dueAt: atTime(saturday, 10), hasTime: true })
  }

  const daysToMonday = ((8 - weekday) % 7) || 7
  options.push({ id: 'next-week', label: 'Next week', dueAt: addDays(today, daysToMonday), hasTime: false })

  options.push({ id: 'no-date', label: 'No date for now', dueAt: null, hasTime: false })
  return options
}

export default function MoveSheet({ task, onClose, onMove }) {
  const titleId = useId()
  const firstOptionRef = useRef(null)
  const [now] = useState(() => new Date())
  const options = useMemo(() => buildMoveOptions(task, now), [task, now])

  const requestClose = useBackToClose(true, onClose, 'move-sheet')
  useOverlayBehavior(requestClose, firstOptionRef, 'move-sheet')

  const choose = (option) => {
    onMove({
      dueAt: option.dueAt ? option.dueAt.toISOString() : null,
      hasTime: option.hasTime,
      label: option.id === 'no-date' ? 'no date' : option.label.toLowerCase(),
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
            Move “{task.title}”
          </h2>
          <button type="button" className="icon-btn" onClick={requestClose} aria-label="Close move options">
            <CloseIcon />
          </button>
        </header>
        <p className="sheet-subtitle">Pick a time that feels realistic. Moving things is planning, not failing.</p>
        <ul className="move-list">
          {options.map((option, index) => (
            <li key={option.id}>
              <button
                type="button"
                ref={index === 0 ? firstOptionRef : undefined}
                className="move-option"
                onClick={() => choose(option)}
              >
                <span>{option.label}</span>
                <span className="move-option-sub">
                  {option.dueAt ? formatDue(option.dueAt, option.hasTime, now) : 'Keep it in your list'}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </section>
    </div>
  )
}
