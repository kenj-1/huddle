/**
 * Calm, non-blocking top status pill/banner for Huddle's background AI Parse Queue (WBS 2.2.1).
 * - Visible across Today, My Planner, and Hub so students can keep navigating freely while `/api/parse` runs.
 * - Multi-cue status (icon + text label + border/surface tone — never color alone) with >= 48px touch targets.
 */
export default function AiParseBanner({
  primaryDraft,
  parsingCount = 0,
  readyCount = 0,
  onOpenSmartPaste,
  onOpenReview,
  onDismissDraft,
}) {
  if (!primaryDraft) return null

  const { id, status, items } = primaryDraft

  if (status === 'parsing') {
    const label =
      parsingCount > 1
        ? `Parsing ${parsingCount} messages…`
        : 'Parsing your pasted message…'
    return (
      <div className="ai-banner-wrap" role="status" aria-live="polite">
        <button
          type="button"
          className="ai-banner ai-banner-parsing"
          onClick={() => onOpenSmartPaste?.(id)}
        >
          <span className="ai-banner-icon" aria-hidden="true">
            ✨
          </span>
          <span className="ai-banner-copy">
            <span className="ai-banner-title">{label}</span>
            <span className="ai-banner-sub">Keep browsing — tap to check status</span>
          </span>
          <span className="ai-banner-cta" aria-hidden="true">
            View
          </span>
        </button>
      </div>
    )
  }

  if (status === 'ready') {
    const itemCount = items.length
    const hasItems = itemCount > 0
    const extraNotes = []
    if (readyCount > 1) extraNotes.push(`+${readyCount - 1} more ready`)
    if (parsingCount > 0) extraNotes.push(`${parsingCount} parsing…`)
    const title = hasItems
      ? `Ready to review · ${itemCount} extracted ${itemCount === 1 ? 'task' : 'tasks'}`
      : 'Finished checking message · 0 tasks found'
    const subtitle = hasItems
      ? extraNotes.length > 0
        ? `Tap to edit & approve · ${extraNotes.join(' · ')}`
        : 'Tap to review, edit details & save'
      : 'Tap to edit your pasted text or use Quick Add'

    return (
      <div className="ai-banner-wrap" role="status" aria-live="polite">
        <div className="ai-banner-split">
          <button
            type="button"
            className="ai-banner ai-banner-ready"
            onClick={() => (hasItems ? onOpenReview?.(id) : onOpenSmartPaste?.(id))}
          >
            <span className="ai-banner-icon" aria-hidden="true">
              {hasItems ? '✨' : '💬'}
            </span>
            <span className="ai-banner-copy">
              <span className="ai-banner-title">{title}</span>
              <span className="ai-banner-sub">{subtitle}</span>
            </span>
            <span className="ai-banner-cta" aria-hidden="true">
              {hasItems ? 'Review' : 'Open'}
            </span>
          </button>
          <button
            type="button"
            className="icon-btn ai-banner-dismiss"
            onClick={() => onDismissDraft?.(id)}
            aria-label="Dismiss extracted draft"
          >
            <span aria-hidden="true">✕</span>
          </button>
        </div>
      </div>
    )
  }

  // status === 'error'
  return (
    <div className="ai-banner-wrap" role="status" aria-live="polite">
      <div className="ai-banner-split">
        <button
          type="button"
          className="ai-banner ai-banner-error"
          onClick={() => onOpenSmartPaste?.(id)}
        >
          <span className="ai-banner-icon" aria-hidden="true">
            ⟳
          </span>
          <span className="ai-banner-copy">
            <span className="ai-banner-title">Couldn’t finish extracting plan</span>
            <span className="ai-banner-sub">Your pasted text is safe — tap to retry</span>
          </span>
          <span className="ai-banner-cta" aria-hidden="true">
            Retry
          </span>
        </button>
        <button
          type="button"
          className="icon-btn ai-banner-dismiss"
          onClick={() => onDismissDraft?.(id)}
          aria-label="Dismiss failed draft"
        >
          <span aria-hidden="true">✕</span>
        </button>
      </div>
    </div>
  )
}
