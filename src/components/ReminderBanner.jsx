import { formatReminderCopy } from '../utils/reminderPolicy'

/**
 * Subtle, dismissible in-app transition notification card (WBS 3.2.1).
 * - Multi-cue icon + conversational, anti-shame wording (never "OVERDUE").
 * - 1-tap actions: Start, Move to later, Drop, or Dismiss (which increments `ignored_ping_count`
 *   so WBS 3.2.2 auto-de-escalation can adjust roughness gently later).
 */
export default function ReminderBanner({
  task,
  onStart,
  onMoveLater,
  onDrop,
  onDismiss,
}) {
  if (!task) return null
  const copy = formatReminderCopy(task)

  return (
    <aside
      className="reminder-banner"
      role="status"
      aria-live="polite"
      aria-label="Gentle reminder"
    >
      <div className="reminder-banner-top">
        <div className="reminder-banner-copy">
          <p className="reminder-banner-eyebrow">
            <span aria-hidden="true">🌱</span> Gentle check-in
          </p>
          <p className="reminder-banner-title">{copy.title}</p>
          <p className="reminder-banner-body">{copy.body}</p>
        </div>
        <button
          type="button"
          className="icon-btn"
          onClick={() => onDismiss?.(task)}
          aria-label="Dismiss reminder"
        >
          <span aria-hidden="true">✕</span>
        </button>
      </div>

      <div className="reminder-banner-actions">
        <button
          type="button"
          className="btn btn-primary btn-sm"
          onClick={() => onStart?.(task)}
        >
          Start
        </button>
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          onClick={() => onMoveLater?.(task)}
        >
          Move to later
        </button>
        <button
          type="button"
          className="btn btn-quiet btn-sm"
          onClick={() => onDrop?.(task)}
        >
          Drop
        </button>
      </div>
    </aside>
  )
}
