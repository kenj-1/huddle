import { useId, useRef } from 'react'
import { CloseIcon } from './Icons'
import { useBackToClose, useOverlayBehavior } from '../hooks/useBackToClose'
import { formatLongDate, formatTimeRange, minutesToClock } from '../utils/dates'

/**
 * Clean, zero-decoration mobile bottom sheet for inspecting a Hub weekly timetable capsule block.
 * - Hooked into browser history (`popstate`) via `useBackToClose` for Android Back.
 * - Enforces SECURITY.md §1: NEVER displays private titles, course codes, or locations for
 *   other members' `busy_only` or Auto-Busy class blocks.
 */
export default function HubBlockDetailSheet({
  block,
  isAdmin = false,
  onTogglePin,
  onOpenOwnShare,
  onClose,
}) {
  const titleId = useId()
  const closeBtnRef = useRef(null)

  const overlayKey = 'hub-block-detail'
  const requestClose = useBackToClose(true, onClose, overlayKey)
  useOverlayBehavior(requestClose, closeBtnRef, overlayKey)

  if (!block?.item) return null

  const { item, dayDate, startMin, endMin, lane } = block
  const isClass = item.kind === 'busy_class'
  const isMasked = !item.isMine && (isClass || item.visibility === 'busy_only')
  const isSharedDetails = item.kind === 'task' && item.visibility === 'details'

  const displayTitle = isMasked
    ? isClass
      ? 'Busy (Class)'
      : 'Busy'
    : isClass
      ? item.ownTitle || 'Busy (Class)'
      : item.displayTitle

  const timeLabel = formatTimeRange(minutesToClock(startMin), minutesToClock(endMin))
  const dayLabel = dayDate ? formatLongDate(dayDate) : ''
  const allowedLocation = !isMasked
    ? isClass
      ? item.ownLocation || ''
      : item.location || ''
    : ''
  const allowedCourse = !isMasked
    ? isClass
      ? item.ownCourseCode || ''
      : item.course || ''
    : ''

  return (
    <div className="sheet-root">
      <div className="sheet-backdrop" onClick={requestClose} aria-hidden="true" />
      <section className="sheet" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <div className="sheet-handle" aria-hidden="true" />
        <header className="sheet-header">
          <div>
            <div className="hub-detail-owner-pill" style={{
              '--pill-bg': `var(${lane?.bgVar || '--lane-0-bg'})`,
              '--pill-fg': `var(${lane?.fgVar || '--lane-0-fg'})`,
              '--pill-dot': `var(${lane?.dotVar || '--lane-0-dot'})`,
            }}>
              <span className="hub-lane-dot" aria-hidden="true" />
              <span>
                {item.ownerName}
                {item.isMine ? ' (You)' : ''}
              </span>
            </div>
            <h2 id={titleId} className="sheet-title" style={{ marginTop: 8 }}>
              {displayTitle}
            </h2>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            className="icon-btn"
            onClick={requestClose}
            aria-label="Close block details"
          >
            <CloseIcon />
          </button>
        </header>

        <div className="sheet-stack">
          <div className="hub-detail-meta-list">
            <div className="hub-detail-meta-row">
              <span className="hub-detail-meta-label">Day</span>
              <span className="hub-detail-meta-value">{dayLabel}</span>
            </div>
            <div className="hub-detail-meta-row">
              <span className="hub-detail-meta-label">Time</span>
              <span className="hub-detail-meta-value">{timeLabel}</span>
            </div>
            {allowedCourse && (
              <div className="hub-detail-meta-row">
                <span className="hub-detail-meta-label">Code</span>
                <span className="hub-detail-meta-value">{allowedCourse}</span>
              </div>
            )}
            {allowedLocation && (
              <div className="hub-detail-meta-row">
                <span className="hub-detail-meta-label">Location</span>
                <span className="hub-detail-meta-value">{allowedLocation}</span>
              </div>
            )}
            <div className="hub-detail-meta-row">
              <span className="hub-detail-meta-label">Visibility</span>
              <span className="hub-detail-meta-value">
                {isSharedDetails
                  ? 'Shared Details'
                  : item.isMine
                    ? 'Visible as Busy to group'
                    : 'Busy Only (details private)'}
              </span>
            </div>
          </div>

          <div className="hub-detail-actions">
            {isAdmin && isSharedDetails && onTogglePin && (
              <button
                type="button"
                className="btn btn-primary btn-block"
                onClick={() => {
                  onTogglePin(item)
                  requestClose()
                }}
              >
                {item.isPinned ? 'Unpin from Hub' : 'Pin for group'}
              </button>
            )}

            {item.isMine && item.kind === 'task' && onOpenOwnShare && (
              <button
                type="button"
                className="btn btn-secondary btn-block"
                onClick={() => {
                  requestClose()
                  onOpenOwnShare(item.id)
                }}
              >
                Change sharing visibility
              </button>
            )}

            <button type="button" className="btn btn-quiet btn-block" onClick={requestClose}>
              Done
            </button>
          </div>
        </div>
      </section>
    </div>
  )
}
