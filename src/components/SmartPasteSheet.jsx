import { useEffect, useId, useRef, useState } from 'react'
import { useAiParseQueue } from '../hooks/useAiParseQueue'
import { useBackToClose, useOverlayBehavior } from '../hooks/useBackToClose'
import { AI_PARSE_MAX_CHARS } from '../services/aiParseService'
import { formatApproxBytes, resizeImage } from '../utils/resizeImage'
import { readJSON, removeKey, STORAGE_KEYS, writeJSON } from '../utils/storage'
import { DEFAULT_ESTIMATE_MINUTES } from '../utils/taskModel'

/**
 * Smart Paste & Screenshot Scanner bottom sheet (WBS 2.2.1 & 2.2.2).
 * - Hooked into browser history (`popstate`) via `useBackToClose` for Android Back gesture.
 * - Non-blocking: tapping "Extract Plan" runs `/api/parse` via `aiParseQueue` so users can close
 *   this sheet anytime and keep navigating Today, My Planner, or Hub.
 * - Images are resized strictly in-browser (<= 1280px JPEG ~0.78), NEVER saved to `localStorage`,
 *   NEVER uploaded to cloud storage, and cleared from memory once parsed.
 * - Implements all 5 UI states:
 *   1. Empty (encouraging starter prompt)
 *   2. Loading / Parsing (lightweight skeleton + "Keep browsing" background option)
 *   3. Offline (friendly fallback explaining AI needs signal while offline Quick Add still works)
 *   4. Error (plain-language recovery message + 1-tap Retry)
 *   5. Success -> Review Ready (summary confirmation + 1-tap open Review Preview)
 */
export default function SmartPasteSheet({
  isOnline = true,
  defaultMinutes = DEFAULT_ESTIMATE_MINUTES,
  initialDraftId = null,
  onClose,
  onOpenReview,
  onSwitchToQuickAdd,
}) {
  const { drafts, startParse, retryParse, cancelParse, removeDraft } = useAiParseQueue()

  const [trackedDraftId, setTrackedDraftId] = useState(initialDraftId)
  const trackedDraft = trackedDraftId
    ? drafts.find((draft) => draft.id === trackedDraftId) ?? null
    : null

  const [text, setText] = useState(() => {
    if (initialDraftId) {
      const existing = drafts.find((draft) => draft.id === initialDraftId)
      if (existing?.sourceText) return existing.sourceText
    }
    const saved = readJSON(STORAGE_KEYS.smartPasteDraft, '')
    return typeof saved === 'string' ? saved : ''
  })
  const [localError, setLocalError] = useState('')
  const [clipboardHint, setClipboardHint] = useState('')
  const [imageState, setImageState] = useState(null) // { base64Data, mimeType, previewUrl, approxBytes, fileName }
  const [isPreparingImage, setIsPreparingImage] = useState(false)

  const titleId = useId()
  const privacyId = useId()
  const fileInputId = useId()
  const textareaRef = useRef(null)
  const fileInputRef = useRef(null)

  const overlayKey = 'smart-paste'
  const requestClose = useBackToClose(true, onClose, overlayKey)
  useOverlayBehavior(requestClose, textareaRef, overlayKey)

  const canReadClipboard =
    typeof navigator !== 'undefined' && typeof navigator.clipboard?.readText === 'function'

  // Auto-preserve unsubmitted text draft in localStorage (NEVER store base64 images).
  useEffect(() => {
    if (trackedDraft && trackedDraft.status !== 'error') return
    if (text.trim()) {
      writeJSON(STORAGE_KEYS.smartPasteDraft, text.slice(0, AI_PARSE_MAX_CHARS))
    } else {
      removeKey(STORAGE_KEYS.smartPasteDraft)
    }
  }, [text, trackedDraft])

  const isParsing = trackedDraft?.status === 'parsing'
  const isReady = trackedDraft?.status === 'ready'
  const isError = trackedDraft?.status === 'error' || Boolean(localError)

  // Clear resized screenshot from component memory as soon as extraction succeeds.
  useEffect(() => {
    if (!isReady || !imageState) return undefined
    const timerId = setTimeout(() => {
      setImageState(null)
      if (fileInputRef.current) fileInputRef.current.value = ''
    }, 0)
    return () => clearTimeout(timerId)
  }, [isReady, imageState])

  const charCount = text.length
  const overLimit = charCount > AI_PARSE_MAX_CHARS
  const trimmedLength = text.trim().length
  const hasImage = Boolean(imageState?.base64Data)
  const needsImageReselect =
    trackedDraft?.status === 'error' && trackedDraft.hasImage && !hasImage && !trimmedLength
  const canSubmit = isOnline && (trimmedLength > 0 || hasImage) && !overLimit && !isParsing && !isPreparingImage

  const handleTextChange = (event) => {
    setText(event.target.value)
    if (localError) setLocalError('')
    if (clipboardHint) setClipboardHint('')
  }

  const handlePasteFromClipboard = async () => {
    setClipboardHint('')
    setLocalError('')
    try {
      const clipText = await navigator.clipboard.readText()
      if (!clipText || !clipText.trim()) {
        setClipboardHint('Your clipboard is empty — copy a chat message first, or type below.')
        textareaRef.current?.focus()
        return
      }
      const combined = text.trim()
        ? `${text.trim()}\n\n${clipText.trim()}`
        : clipText
      if (combined.length > AI_PARSE_MAX_CHARS) {
        setText(combined.slice(0, AI_PARSE_MAX_CHARS))
        setClipboardHint(
          `Trimmed to ${AI_PARSE_MAX_CHARS.toLocaleString()} characters so it fits in one extraction.`,
        )
      } else {
        setText(combined)
      }
      textareaRef.current?.focus()
    } catch {
      setClipboardHint(
        'Browser blocked automatic clipboard access — long-press inside the text box and tap Paste.',
      )
      textareaRef.current?.focus()
    }
  }

  const handleRemoveImage = () => {
    setImageState(null)
    setLocalError('')
    if (fileInputRef.current) fileInputRef.current.value = ''
  }

  const handleImageSelect = async (event) => {
    const file = event.target.files?.[0]
    if (!file) return
    setLocalError('')
    setClipboardHint('')
    setIsPreparingImage(true)
    try {
      const resized = await resizeImage(file)
      setImageState({
        ...resized,
        fileName: file.name || 'screenshot.jpg',
      })
    } catch (err) {
      setLocalError(
        err?.message || 'Huddle couldn’t use that image. Try choosing a JPG, PNG, or WebP under 10 MB.',
      )
      setImageState(null)
      if (fileInputRef.current) fileInputRef.current.value = ''
    } finally {
      setIsPreparingImage(false)
    }
  }

  const handleClearText = () => {
    setText('')
    setLocalError('')
    setClipboardHint('')
    removeKey(STORAGE_KEYS.smartPasteDraft)
    if (trackedDraft?.status === 'error' && !hasImage) {
      removeDraft(trackedDraft.id)
      setTrackedDraftId(null)
    }
    textareaRef.current?.focus()
  }

  const handleSubmit = (event) => {
    event?.preventDefault()
    if (isParsing || isPreparingImage) return

    if (!text.trim() && !hasImage) {
      setLocalError(
        needsImageReselect
          ? 'Re-select your screenshot first so Huddle can scan it again.'
          : 'Paste a message or scan a screenshot first so Huddle has something to extract.',
      )
      textareaRef.current?.focus()
      return
    }
    if (overLimit) {
      setLocalError(
        `That note is over ${AI_PARSE_MAX_CHARS.toLocaleString()} characters. Trim a bit and try again.`,
      )
      textareaRef.current?.focus()
      return
    }
    if (!isOnline) {
      return
    }

    const imagePayload = hasImage
      ? {
          data: imageState.base64Data,
          mimeType: imageState.mimeType,
          approxBytes: imageState.approxBytes,
        }
      : null

    setLocalError('')
    setClipboardHint('')
    if (trackedDraft?.status === 'error') {
      const id = retryParse(trackedDraft.id, { text, image: imagePayload, defaultMinutes })
      setTrackedDraftId(id)
    } else {
      const id = startParse({ text, image: imagePayload, defaultMinutes })
      setTrackedDraftId(id)
    }
  }

  const handleCancelParsing = () => {
    if (!trackedDraft) return
    const restoredText = cancelParse(trackedDraft.id)
    if (restoredText) setText(restoredText)
    setTrackedDraftId(null)
  }

  const handleEditZeroResult = () => {
    if (!trackedDraft) return
    const restored = trackedDraft.sourceText || text
    removeDraft(trackedDraft.id)
    setTrackedDraftId(null)
    setText(restored)
  }

  const handleStartAnother = () => {
    setTrackedDraftId(null)
    setText('')
    setImageState(null)
    setLocalError('')
    setClipboardHint('')
    if (fileInputRef.current) fileInputRef.current.value = ''
  }

  return (
    <div className="sheet-root">
      <div className="sheet-backdrop" onClick={requestClose} aria-hidden="true" />
      <section className="sheet" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <div className="sheet-handle" aria-hidden="true" />
        <header className="sheet-header">
          <div>
            <h2 id={titleId} className="sheet-title">
              Paste message or scan screenshot
            </h2>
            <p className="sheet-subtitle">
              Messenger chats, LMS posts, or schedule photos → editable tasks
            </p>
          </div>
          <button
            type="button"
            className="icon-btn"
            onClick={requestClose}
            aria-label="Close paste message sheet"
          >
            <span aria-hidden="true">✕</span>
          </button>
        </header>

        <div className="sheet-stack">
          {/* STATE 2: LOADING / PARSING (non-blocking skeleton + background option) */}
          {isParsing && (
            <div className="ai-state-box" role="status" aria-live="polite" aria-busy="true">
              <p className="eyebrow">
                <span aria-hidden="true">✨</span> Extracting your plan…
              </p>
              <p className="ai-state-copy">
                Huddle is untangling tasks and dates in the background. You can wait a few seconds here or keep browsing your planner.
              </p>
              <div className="ai-parse-skeletons" aria-hidden="true">
                <div className="skeleton ai-skeleton-line" />
                <div className="skeleton ai-skeleton-card" />
                <div className="skeleton ai-skeleton-card" />
              </div>
              <button
                type="button"
                className="btn btn-primary btn-block"
                onClick={requestClose}
              >
                Keep browsing — notify me when ready
              </button>
              <div className="task-secondary">
                <span className="qa-hint" style={{ marginTop: 0 }}>
                  Saved safely on this device
                </span>
                <button
                  type="button"
                  className="btn btn-quiet"
                  onClick={handleCancelParsing}
                >
                  Cancel & edit text
                </button>
              </div>
            </div>
          )}

          {/* STATE 5: SUCCESS -> REVIEW READY */}
          {isReady && trackedDraft && (() => {
            const foundClasses = Array.isArray(trackedDraft.recurringClasses)
              ? trackedDraft.recurringClasses
              : []
            const totalFound = trackedDraft.items.length + foundClasses.length
            const previewEntries = [
              ...foundClasses.slice(0, 2).map((cls) => ({
                id: cls.id,
                label: `${cls.courseCode ? `${cls.courseCode} · ` : ''}${cls.title} (Weekly)`,
              })),
              ...trackedDraft.items.slice(0, 3).map((item) => ({
                id: item.id,
                label: item.title,
              })),
            ].slice(0, 3)
            const headingParts = []
            if (trackedDraft.items.length > 0) {
              headingParts.push(
                `${trackedDraft.items.length} ${trackedDraft.items.length === 1 ? 'task' : 'tasks'}`,
              )
            }
            if (foundClasses.length > 0) {
              headingParts.push(
                `${foundClasses.length} weekly ${foundClasses.length === 1 ? 'schedule item' : 'schedule items'}`,
              )
            }
            return (
              <div className="ai-state-box ai-state-ready" role="status" aria-live="polite">
                {totalFound > 0 ? (
                  <>
                    <p className="eyebrow">
                      <span aria-hidden="true">✓</span> Review ready
                    </p>
                    <h3 className="ai-ready-heading">
                      Found {headingParts.join(' & ')}
                    </h3>
                    <p className="ai-state-copy">
                      Nothing has been added to your planner yet. Review facts vs. AI estimates, tweak any detail, and choose what to keep.
                    </p>
                    <ul className="ai-ready-preview-list">
                      {previewEntries.map((entry) => (
                        <li key={entry.id} className="ai-ready-preview-item">
                          <span aria-hidden="true">•</span>
                          <span>{entry.label}</span>
                        </li>
                      ))}
                      {totalFound > previewEntries.length && (
                        <li className="ai-ready-preview-more">
                          +{totalFound - previewEntries.length} more in preview
                        </li>
                      )}
                    </ul>
                    <button
                      type="button"
                      className="btn btn-primary btn-block"
                      onClick={() => onOpenReview?.(trackedDraft.id)}
                    >
                      <span aria-hidden="true">✨</span> Review & edit {totalFound}{' '}
                      {totalFound === 1 ? 'item' : 'items'}
                    </button>
                    <div className="task-secondary">
                      <button
                        type="button"
                        className="btn btn-quiet"
                        onClick={handleStartAnother}
                      >
                        Scan or paste another
                      </button>
                      <button
                        type="button"
                        className="btn btn-quiet"
                        onClick={requestClose}
                      >
                        Review later
                      </button>
                    </div>
                  </>
                ) : (
                  <>
                    <p className="eyebrow">
                      <span aria-hidden="true">🌿</span> Checked source
                    </p>
                    <h3 className="ai-ready-heading">No actionable items stood out</h3>
                    <p className="ai-state-copy">
                      {trackedDraft.warnings[0] ||
                        'That source did not contain a clear deadline, deliverable, meeting, or repeating schedule.'}
                    </p>
                    <div className="notice-actions">
                      <button
                        type="button"
                        className="btn btn-primary"
                        onClick={handleEditZeroResult}
                      >
                        Edit or try again
                      </button>
                      {onSwitchToQuickAdd && (
                        <button
                          type="button"
                          className="btn btn-secondary"
                          onClick={onSwitchToQuickAdd}
                        >
                          Add with Quick Add
                        </button>
                      )}
                    </div>
                  </>
                )}
              </div>
            )
          })()}

          {/* PASTE FORM + STATES 1 (Empty), 3 (Offline), and 4 (Error) */}
          {!isParsing && !isReady && (
            <>
              {/* STATE 3: OFFLINE FRIENDLY FALLBACK */}
              {!isOnline && (
                <div className="notice notice-offline" role="status">
                  <span className="notice-icon" aria-hidden="true">
                    ☁︎
                  </span>
                  <div>
                    <p className="notice-title">You’re offline — AI extraction needs signal</p>
                    <p>
                      Anything you paste below stays saved on this device until you reconnect. Need to capture a task right now? Offline Quick Add works with zero signal.
                    </p>
                    {onSwitchToQuickAdd && (
                      <div className="notice-actions">
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={onSwitchToQuickAdd}
                        >
                          Switch to offline Quick Add
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* STATE 4: ERROR WITH PLAIN-LANGUAGE RETRY */}
              {isError && (
                <div className="notice notice-error" role="alert">
                  <span className="notice-icon" aria-hidden="true">
                    ⟳
                  </span>
                  <div>
                    <p className="notice-title">We couldn’t extract tasks yet</p>
                    <p>
                      {trackedDraft?.error ||
                        localError ||
                        'Something interrupted the AI parser. Your pasted text is safe below.'}
                    </p>
                    <div className="notice-actions">
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        onClick={handleSubmit}
                        disabled={!isOnline || (!trimmedLength && !hasImage) || overLimit || isPreparingImage}
                      >
                        Try again
                      </button>
                      {onSwitchToQuickAdd && (
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={onSwitchToQuickAdd}
                        >
                          Use Quick Add
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {/* STATE 1: EMPTY ENCOURAGING STARTER PROMPT */}
              {!trimmedLength && !hasImage && !isError && isOnline && (
                <div className="smart-paste-starter">
                  <p className="switch-title">💬 Paste a thread or scan a screenshot</p>
                  <p className="switch-desc">
                    Drop in forwarded GC reminders, Canvas screenshots, or whiteboard notes — no cleanup needed. You’ll review every detail before saving.
                  </p>
                </div>
              )}

              <form className="sheet-stack" style={{ marginTop: 0 }} onSubmit={handleSubmit} noValidate>
                {/* WBS 2.2.2 Screenshot / Photo Scanner */}
                <div className="smart-scan-block">
                  <input
                    id={fileInputId}
                    ref={fileInputRef}
                    type="file"
                    accept="image/*"
                    className="sr-only"
                    onChange={handleImageSelect}
                    aria-describedby={privacyId}
                  />
                  {!hasImage ? (
                    <label
                      htmlFor={fileInputId}
                      className={`btn btn-secondary btn-block smart-scan-btn${isPreparingImage ? ' smart-scan-btn-busy' : ''}`}
                    >
                      <span aria-hidden="true">📷</span>{' '}
                      {isPreparingImage ? 'Preparing screenshot…' : 'Scan screenshot / photo'}
                    </label>
                  ) : (
                    <div className="smart-scan-preview">
                      <img
                        src={imageState.previewUrl}
                        alt="Selected screenshot preview"
                        className="smart-scan-thumb"
                      />
                      <div className="smart-scan-meta">
                        <span className="smart-scan-name">Screenshot ready</span>
                        <span className="smart-scan-badge">
                          JPEG · ~{formatApproxBytes(imageState.approxBytes)}
                        </span>
                      </div>
                      <button
                        type="button"
                        className="btn btn-quiet btn-sm smart-scan-remove"
                        onClick={handleRemoveImage}
                        aria-label="Remove selected screenshot"
                      >
                        Remove
                      </button>
                    </div>
                  )}
                </div>

                <div>
                  <div className="smart-paste-label-row">
                    <label className="field-label" htmlFor={`${titleId}-textarea`} style={{ marginBottom: 0 }}>
                      {hasImage ? 'Optional context note' : 'Message or announcement'}
                    </label>
                    {canReadClipboard && (
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={handlePasteFromClipboard}
                      >
                        <span aria-hidden="true">📋</span> Paste from clipboard
                      </button>
                    )}
                  </div>

                  <textarea
                    id={`${titleId}-textarea`}
                    ref={textareaRef}
                    className="text-input smart-paste-textarea"
                    rows={hasImage ? 3 : 5}
                    value={text}
                    onChange={handleTextChange}
                    aria-describedby={privacyId}
                    placeholder={
                      hasImage
                        ? 'Optional: e.g. only extract tasks for CS 102'
                        : 'e.g. Guys reminder from Prof Santos: CS 180 reflection paper due Friday 11:59pm on Canvas, plus baka may 30-min thesis group call bukas 8pm'
                    }
                  />

                  <div className="smart-paste-meta-row">
                    <span
                      className={`qa-hint${overLimit ? ' smart-paste-over' : ''}`}
                      style={{ marginTop: 0 }}
                    >
                      {charCount.toLocaleString()} / {AI_PARSE_MAX_CHARS.toLocaleString()} chars
                    </span>
                    {text.length > 0 && (
                      <button
                        type="button"
                        className="btn btn-quiet btn-sm"
                        onClick={handleClearText}
                      >
                        Clear text
                      </button>
                    )}
                  </div>

                  {clipboardHint && (
                    <p className="qa-hint" role="status">
                      {clipboardHint}
                    </p>
                  )}
                </div>

                {/* Mandatory Privacy Guarantee Note (SECURITY.md) */}
                <div id={privacyId} className="smart-paste-privacy">
                  <span aria-hidden="true">🔒</span>
                  <p>
                    <strong>Private by design:</strong> Pasted text and images are sent only to your Huddle <code>/api/parse</code> proxy for extraction, are never saved to Neon or shared with Shared Spaces, and are cleared from memory once parsed.
                  </p>
                </div>

                <button
                  type="submit"
                  className="btn btn-primary btn-block"
                  disabled={!canSubmit}
                >
                  <span aria-hidden="true">✨</span>{' '}
                  {isOnline ? 'Extract Plan' : 'Reconnect to Extract Plan'}
                </button>

                {onSwitchToQuickAdd && (
                  <div className="task-secondary" style={{ justifyContent: 'center' }}>
                    <button
                      type="button"
                      className="btn btn-quiet"
                      onClick={onSwitchToQuickAdd}
                    >
                      ← Back to single-line Quick Add
                    </button>
                  </div>
                )}
              </form>
            </>
          )}
        </div>
      </section>
    </div>
  )
}
