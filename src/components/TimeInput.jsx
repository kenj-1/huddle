import { useRef, useState } from 'react'
import { normalizeClockTime } from '../utils/dates'
import {
  formatDisplayTime12h,
  getPeriod,
  parseFlexibleTime,
  toggleTimePeriod,
} from '../utils/parseTimeInput'

/**
 * Lightweight, typable 12-hour time input with inline 1-tap AM/PM toggle.
 * - Avoids the native OS `<input type="time">` scroll popup.
 * - Keeps an internal 24-hour `"HH:MM"` value contract so DB saves stay unchanged.
 * - Parses flexible inputs on blur / Enter (`3`, `3p`, `430`, `1630`, `9:00 am`, `15:00`).
 */
export default function TimeInput({
  id,
  value = '09:00',
  onChange,
  ariaLabel,
  placeholder = '9:00 AM',
  disabled = false,
}) {
  const safeValue = normalizeClockTime(value, '09:00')
  const period = getPeriod(safeValue)
  const [focused, setFocused] = useState(false)
  const [draftText, setDraftText] = useState('')
  const inputRef = useRef(null)

  const displayValue = focused ? draftText : formatDisplayTime12h(safeValue)

  const commitText = (rawText) => {
    const parsed = parseFlexibleTime(rawText, period)
    if (parsed && parsed !== safeValue) {
      onChange?.(parsed)
    }
  }

  const handleFocus = (event) => {
    const formatted = formatDisplayTime12h(safeValue)
    setDraftText(formatted)
    setFocused(true)
    const target = event.target
    // Select text on next tick so typing immediately replaces the previous time.
    window.setTimeout(() => {
      target.select?.()
    }, 0)
  }

  const handleBlur = () => {
    commitText(draftText)
    setFocused(false)
  }

  const handleKeyDown = (event) => {
    if (event.key === 'Enter') {
      event.preventDefault()
      commitText(draftText)
      setFocused(false)
      inputRef.current?.blur()
    } else if (event.key === 'Escape') {
      event.stopPropagation()
      setFocused(false)
      inputRef.current?.blur()
    }
  }

  const handleFlipPeriod = () => {
    if (disabled) return
    const flipped = toggleTimePeriod(safeValue)
    onChange?.(flipped)
    if (focused) {
      setDraftText(formatDisplayTime12h(flipped))
    }
  }

  return (
    <div className={`time-input-wrap${focused ? ' is-focused' : ''}${disabled ? ' is-disabled' : ''}`}>
      <input
        ref={inputRef}
        id={id}
        type="text"
        inputMode="text"
        autoComplete="off"
        spellCheck={false}
        className="time-input-field"
        value={displayValue}
        placeholder={placeholder}
        disabled={disabled}
        aria-label={ariaLabel}
        onFocus={handleFocus}
        onChange={(event) => setDraftText(event.target.value)}
        onBlur={handleBlur}
        onKeyDown={handleKeyDown}
      />
      <button
        type="button"
        className="time-period-btn"
        disabled={disabled}
        onMouseDown={(event) => event.preventDefault()}
        onClick={handleFlipPeriod}
        aria-label={`Toggle AM/PM (currently ${period})`}
      >
        {period}
      </button>
    </div>
  )
}
