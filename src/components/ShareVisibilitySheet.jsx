import { useId, useRef, useState } from 'react'
import { CloseIcon, VisibilityIcon } from './Icons'
import { useBackToClose, useOverlayBehavior } from '../hooks/useBackToClose'
import {
  describeShare,
  normalizeShare,
  SHARE_OPTIONS,
  themeSwatch,
  validSpaceVisibility,
} from '../utils/spaceModel'
import { readJSON, STORAGE_KEYS, writeJSON } from '../utils/storage'

function resolvePreferredSpace(spaces, currentSpaceId) {
  if (!Array.isArray(spaces) || spaces.length === 0) return null
  if (currentSpaceId) {
    const exact = spaces.find((s) => s.id === String(currentSpaceId))
    if (exact) return exact
  }
  const remembered = readJSON(STORAGE_KEYS.lastShareSpace, null)
  if (remembered) {
    const match = spaces.find((s) => s.id === String(remembered))
    if (match) return match
  }
  return spaces[0]
}

/**
 * Reusable 48px thumb-friendly, multi-cue visibility pill (`Private`, `Busy · <Space>`, `Shared · <Space>`).
 * Never uses color alone — always pairs monochrome SVG icon + clear text label + semantic tone.
 */
export function ShareVisibilityPill({
  visibility = 'private',
  sharedSpaceId = null,
  spaces = [],
  onClick,
  className = '',
  showCaret = false,
}) {
  const meta = describeShare({ visibility, sharedSpaceId }, spaces)
  return (
    <button
      type="button"
      className={`share-pill share-pill-${meta.tone}${className ? ` ${className}` : ''}`}
      onClick={(event) => {
        event.stopPropagation()
        onClick?.(event)
      }}
      aria-haspopup="dialog"
      aria-label={`Visibility: ${meta.full}. Tap to change sharing.`}
    >
      <VisibilityIcon tone={meta.tone} />
      <span className="share-pill-label">{meta.label}</span>
      {showCaret && (
        <span className="share-pill-caret" aria-hidden="true">
          ▾
        </span>
      )}
    </button>
  )
}

/**
 * Single-record "Publish to Shared Space" bottom sheet (WBS 2.1.2 + SECURITY.md §1).
 * - Hooked into browser history (`popstate`) via `useBackToClose` for Android Back gesture.
 * - Updates the single `tasks` row (`visibility` + `shared_space_id`) — never duplicates tasks.
 * - Auto-selects the target space's `default_visibility` when switching from `Private` to a Space for the first time.
 */
export default function ShareVisibilitySheet({
  taskTitle = '',
  visibility = 'private',
  sharedSpaceId = null,
  spaces = [],
  onSelect,
  onClose,
  onOpenSpacesSettings,
}) {
  const initial = normalizeShare({ visibility, sharedSpaceId })
  const preferredSpace = resolvePreferredSpace(spaces, initial.sharedSpaceId)

  const [selectedMode, setSelectedMode] = useState(initial.visibility)
  const [selectedSpaceId, setSelectedSpaceId] = useState(() => preferredSpace?.id ?? null)
  // Tracks whether the user manually chose Busy Only vs Share Details during this session.
  const [manualModeChosen, setManualModeChosen] = useState(() => initial.visibility !== 'private')

  const titleId = useId()
  const firstBtnRef = useRef(null)

  const overlayKey = 'share-visibility-sheet'
  const requestClose = useBackToClose(true, onClose, overlayKey)
  useOverlayBehavior(requestClose, firstBtnRef, overlayKey)

  const hasSpaces = spaces.length > 0
  const activeSpace = spaces.find((s) => s.id === selectedSpaceId) ?? spaces[0] ?? null

  const handleChooseMode = (modeId) => {
    if (modeId === 'private') {
      setSelectedMode('private')
      setManualModeChosen(false)
      return
    }
    if (!hasSpaces) return
    const target = activeSpace ?? spaces[0]
    if (target && !selectedSpaceId) setSelectedSpaceId(target.id)
    setSelectedMode(modeId)
    setManualModeChosen(true)
  }

  const handleChooseSpace = (space) => {
    setSelectedSpaceId(space.id)
    // Auto-select the space's default_visibility when switching from Private to a space for the first time.
    if (selectedMode === 'private' || !manualModeChosen) {
      setSelectedMode(validSpaceVisibility(space.defaultVisibility))
    }
  }

  const handleApply = () => {
    if (selectedMode === 'private' || !activeSpace) {
      onSelect({
        visibility: 'private',
        sharedSpaceId: null,
        spaceName: null,
      })
      requestClose()
      return
    }
    writeJSON(STORAGE_KEYS.lastShareSpace, activeSpace.id)
    onSelect({
      visibility: selectedMode === 'details' ? 'details' : 'busy_only',
      sharedSpaceId: activeSpace.id,
      spaceName: activeSpace.name,
    })
    requestClose()
  }

  const handleOpenCreateOrJoin = () => {
    // Close this sheet cleanly first, then open Shared Spaces settings.
    onClose?.()
    onOpenSpacesSettings?.()
  }

  const actionSummary =
    selectedMode === 'private' || !activeSpace
      ? 'Keep Private (only you)'
      : selectedMode === 'details'
        ? `Share Details with ${activeSpace.name}`
        : `Share Busy block in ${activeSpace.name}`

  return (
    <div className="sheet-root">
      <div className="sheet-backdrop" onClick={requestClose} aria-hidden="true" />
      <section className="sheet" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <div className="sheet-handle" aria-hidden="true" />
        <header className="sheet-header">
          <div>
            <h2 id={titleId} className="sheet-title">
              Who can see this?
            </h2>
            {taskTitle ? (
              <p className="sheet-subtitle">“{taskTitle}” · One task, your privacy rules.</p>
            ) : (
              <p className="sheet-subtitle">Stays in your planner; optionally publish to one Space.</p>
            )}
          </div>
          <button
            type="button"
            className="icon-btn close-with-kbd"
            onClick={requestClose}
            aria-label="Close sharing options"
            title="Close (Esc)"
          >
            <kbd className="kbd-hint" aria-hidden="true">
              Esc
            </kbd>
            <CloseIcon />
          </button>
        </header>

        <div className="sheet-stack">
          {/* Target Shared Space Picker (or encouraging CTA if user has 0 spaces) */}
          {hasSpaces ? (
            <fieldset className="option-group">
              <legend>Target Shared Space</legend>
              <div className="space-strip" role="radiogroup" aria-label="Choose a Shared Space">
                {spaces.map((space) => {
                  const isSelectedSpace =
                    selectedMode !== 'private' && activeSpace?.id === space.id
                  const defaultLabel =
                    space.defaultVisibility === 'details' ? 'Shares details' : 'Busy Only default'
                  return (
                    <button
                      key={space.id}
                      type="button"
                      role="radio"
                      aria-checked={isSelectedSpace}
                      className={`space-chip-pick${isSelectedSpace ? ' is-selected' : ''}`}
                      onClick={() => handleChooseSpace(space)}
                    >
                      <span
                        className="theme-swatch"
                        style={{ backgroundColor: themeSwatch(space.theme) }}
                        aria-hidden="true"
                      />
                      {space.emoji && <span aria-hidden="true">{space.emoji}</span>}
                      <span className="space-chip-pick-copy">
                        <span className="space-chip-pick-name">{space.name}</span>
                        <span className="space-chip-pick-meta">{defaultLabel}</span>
                      </span>
                    </button>
                  )
                })}
              </div>
              <p className="qa-hint">
                Tap a Space above to pre-fill its smart default, or switch back to Private anytime.
              </p>
            </fieldset>
          ) : (
            <div className="subtask-box">
              <p className="switch-title">No Shared Spaces joined yet</p>
              <p className="switch-desc">
                Your tasks stay Private to you. Create a Space for your project group or join with a 6-character code whenever you’re ready.
              </p>
              {onOpenSpacesSettings && (
                <div style={{ marginTop: 'var(--space-3)' }}>
                  <button
                    type="button"
                    className="btn btn-secondary btn-block"
                    onClick={handleOpenCreateOrJoin}
                  >
                    Create or Join a Space
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Visibility Modes */}
          <fieldset className="option-group">
            <legend>Visibility level</legend>
            <div className="share-mode-list">
              {SHARE_OPTIONS.map((option, index) => {
                const disabled = option.id !== 'private' && !hasSpaces
                const pressed = selectedMode === option.id && !disabled
                return (
                  <button
                    key={option.id}
                    ref={index === 0 ? firstBtnRef : undefined}
                    type="button"
                    className={`share-mode-card${pressed ? ' is-selected' : ''}`}
                    aria-pressed={pressed}
                    disabled={disabled}
                    onClick={() => handleChooseMode(option.id)}
                  >
                    <span className="share-mode-icon" aria-hidden="true">
                      <VisibilityIcon tone={option.tone} />
                    </span>
                    <span className="share-mode-body">
                      <span className="share-mode-head">
                        <span className="share-mode-title">{option.label}</span>
                        {option.id === 'busy_only' && (
                          <span className="badge badge-confirmed">Privacy-safe</span>
                        )}
                      </span>
                      <span className="share-mode-hint">{option.hint}</span>
                    </span>
                  </button>
                )
              })}
            </div>
          </fieldset>

          <button type="button" className="btn btn-primary btn-block" onClick={handleApply}>
            {actionSummary}
          </button>
        </div>
      </section>
    </div>
  )
}
