import { useId, useRef, useState } from 'react'
import { CloseIcon, CloudIcon, UsersIcon, VisibilityIcon } from './Icons'
import { useBackToClose, useOverlayBehavior } from '../hooks/useBackToClose'
import { isNeonConfigured } from '../services/neonClient'
import { THEME_OPTIONS } from '../utils/profileModel'
import {
  clampMemberCap,
  SPACE_EMOJIS,
  SPACE_MEMBER_CAP_DEFAULT,
  SPACE_MEMBER_CAP_MAX,
  SPACE_MEMBER_CAP_MIN,
  SPACE_VISIBILITY_OPTIONS,
  SQUAD_HUB_PRESET,
} from '../utils/spaceModel'

/**
 * "+ Create Space" bottom sheet (WBS 2.1.1).
 * - Hooked into `popstate` via `useBackToClose` for Android Back gesture.
 * - 3-tap flow: 1-tap "Squad Hub" Vibe Plate preset, Space Name + Emoji/Theme picker,
 *   Default Visibility (`Busy Only` [Smart Default] vs. `Share Details`), and Member Cap stepper (`2–20`, default `10`).
 */
export default function CreateSpaceSheet({
  user,
  isOnline,
  onClose,
  onCreate,
  onOpenAuth,
}) {
  const [name, setName] = useState('')
  const [emoji, setEmoji] = useState('')
  const [theme, setTheme] = useState('sage')
  const [defaultVisibility, setDefaultVisibility] = useState('busy_only')
  const [memberCap, setMemberCap] = useState(SPACE_MEMBER_CAP_DEFAULT)
  const [submitting, setSubmitting] = useState(false)
  const [errorMessage, setErrorMessage] = useState('')

  const titleId = useId()
  const nameInputRef = useRef(null)

  const overlayKey = 'create-space-sheet'
  const requestClose = useBackToClose(true, onClose, overlayKey)
  useOverlayBehavior(requestClose, nameInputRef, overlayKey)

  const cloudConfigured = isNeonConfigured()
  const isSquadPresetActive =
    emoji === SQUAD_HUB_PRESET.emoji &&
    theme === SQUAD_HUB_PRESET.theme &&
    defaultVisibility === SQUAD_HUB_PRESET.defaultVisibility &&
    memberCap === SQUAD_HUB_PRESET.memberCap &&
    (name.trim() === '' || name.trim() === SQUAD_HUB_PRESET.name)

  const applySquadPreset = () => {
    if (!name.trim()) setName(SQUAD_HUB_PRESET.name)
    setEmoji(SQUAD_HUB_PRESET.emoji)
    setTheme(SQUAD_HUB_PRESET.theme)
    setDefaultVisibility(SQUAD_HUB_PRESET.defaultVisibility)
    setMemberCap(SQUAD_HUB_PRESET.memberCap)
    setErrorMessage('')
  }

  const stepCap = (delta) => {
    setMemberCap((current) => clampMemberCap(current + delta, SPACE_MEMBER_CAP_MIN))
  }

  const handleSubmit = async (event) => {
    event.preventDefault()
    setErrorMessage('')
    if (user && cloudConfigured && !isOnline) {
      setErrorMessage('You’re offline right now. Reconnect to create a cloud Space for your group.')
      return
    }
    const cleanName = name.trim() || SQUAD_HUB_PRESET.name
    setSubmitting(true)
    try {
      await onCreate({
        name: cleanName,
        emoji,
        theme,
        defaultVisibility,
        memberCap: clampMemberCap(memberCap, SPACE_MEMBER_CAP_MIN),
      })
      requestClose()
    } catch (error) {
      setErrorMessage(error?.message || 'We couldn’t create that Space right now. Please try again.')
      setSubmitting(false)
    }
  }

  const selectedTheme = THEME_OPTIONS.find((t) => t.id === theme) ?? THEME_OPTIONS[0]
  const selectedVis =
    SPACE_VISIBILITY_OPTIONS.find((v) => v.id === defaultVisibility) ?? SPACE_VISIBILITY_OPTIONS[0]

  return (
    <div className="sheet-root">
      <div className="sheet-backdrop" onClick={requestClose} aria-hidden="true" />
      <section className="sheet" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <div className="sheet-handle" aria-hidden="true" />
        <header className="sheet-header">
          <h2 id={titleId} className="sheet-title">
            Create a Shared Space
          </h2>
          <button
            type="button"
            className="icon-btn"
            onClick={requestClose}
            aria-label="Close create space"
          >
            <CloseIcon />
          </button>
        </header>
        <p className="sheet-subtitle">
          Set up a calm Hub for blockmates or teammates — Busy Only privacy is pre-selected.
        </p>

        <form className="sheet-stack" onSubmit={handleSubmit} noValidate>
          {!user && cloudConfigured && (
            <div className="notice notice-offline" role="status">
              <span className="notice-icon" aria-hidden="true">
                <CloudIcon />
              </span>
              <div>
                <p className="notice-title">Local preview mode</p>
                <p>
                  Sign in to get a real cloud invite link for friends, or preview a Space locally on this device.
                </p>
                {onOpenAuth && (
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => onOpenAuth('signin')}
                  >
                    Sign in first
                  </button>
                )}
              </div>
            </div>
          )}

          {errorMessage && (
            <div className="notice notice-error" role="alert">
              <span className="notice-icon" aria-hidden="true">
                !
              </span>
              <div>
                <p className="notice-title">Couldn’t create Space</p>
                <p>{errorMessage}</p>
              </div>
            </div>
          )}

          {/* 1-tap "Squad Hub" Vibe Plate Preset */}
          <div>
            <span className="field-label">1-tap Vibe Plate preset</span>
            <button
              type="button"
              className="vibe-preset-banner"
              aria-pressed={isSquadPresetActive}
              onClick={applySquadPreset}
            >
              <span className="vibe-preset-emoji" aria-hidden="true">
                <UsersIcon />
              </span>
              <span className="vibe-preset-copy">
                <span className="vibe-title">{SQUAD_HUB_PRESET.label}</span>
                <span className="vibe-sub">{SQUAD_HUB_PRESET.summary}</span>
              </span>
              <span className="badge badge-confirmed">1-tap fill</span>
            </button>
          </div>

          {/* Space Name */}
          <div>
            <label className="field-label" htmlFor={`${titleId}-space-name`}>
              Space name (blank = Squad Hub)
            </label>
            <input
              id={`${titleId}-space-name`}
              ref={nameInputRef}
              className="text-input"
              type="text"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="e.g. CS 192 Thesis Group"
              maxLength={40}
              autoComplete="off"
            />
          </div>

          {/* Emoji & Theme Pickers */}
          <fieldset className="option-group">
            <legend>Space icon (optional)</legend>
            <div className="emoji-grid">
              {SPACE_EMOJIS.map((item) => (
                <button
                  key={item || 'none'}
                  type="button"
                  className={`emoji-btn${item ? '' : ' emoji-btn-none'}`}
                  aria-pressed={emoji === item}
                  aria-label={item ? `Set Space badge to ${item}` : 'No Space badge'}
                  onClick={() => setEmoji(item)}
                >
                  {item || 'None'}
                </button>
              ))}
            </div>
          </fieldset>

          <fieldset className="option-group">
            <legend>Theme accent ({selectedTheme.label})</legend>
            <div className="option-list">
              {THEME_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  className="option-btn"
                  aria-pressed={theme === opt.id}
                  onClick={() => setTheme(opt.id)}
                >
                  <span
                    className="theme-swatch"
                    style={{ backgroundColor: opt.swatch }}
                    aria-hidden="true"
                  />{' '}
                  {opt.label}
                </button>
              ))}
            </div>
          </fieldset>

          {/* Default Visibility */}
          <fieldset className="option-group">
            <legend>Default sharing for this Space</legend>
            <div className="option-list">
              {SPACE_VISIBILITY_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  className="option-btn"
                  aria-pressed={defaultVisibility === opt.id}
                  onClick={() => setDefaultVisibility(opt.id)}
                >
                  <VisibilityIcon tone={opt.tone} /> {opt.label}
                  {opt.smartDefault ? ' · Default' : ''}
                </button>
              ))}
            </div>
            <p className="qa-hint">{selectedVis.hint}</p>
          </fieldset>

          {/* Member Cap Stepper (2–20, default 10) */}
          <div className="stepper-row">
            <div>
              <p id={`${titleId}-cap-label`} className="switch-title">
                Member cap
              </p>
              <p className="switch-desc">
                {SPACE_MEMBER_CAP_MIN}–{SPACE_MEMBER_CAP_MAX} members (default {SPACE_MEMBER_CAP_DEFAULT})
              </p>
            </div>
            <div className="stepper-controls" role="group" aria-labelledby={`${titleId}-cap-label`}>
              <button
                type="button"
                className="stepper-btn"
                onClick={() => stepCap(-1)}
                disabled={memberCap <= SPACE_MEMBER_CAP_MIN}
                aria-label="Decrease member cap"
              >
                −
              </button>
              <output className="stepper-value" aria-live="polite">
                {memberCap}
              </output>
              <button
                type="button"
                className="stepper-btn"
                onClick={() => stepCap(1)}
                disabled={memberCap >= SPACE_MEMBER_CAP_MAX}
                aria-label="Increase member cap"
              >
                +
              </button>
            </div>
          </div>

          <button type="submit" className="btn btn-primary btn-block" disabled={submitting}>
            {submitting
              ? 'Creating Space…'
              : !user && cloudConfigured
                ? 'Create preview Space'
                : 'Create Space'}
          </button>
        </form>
      </section>
    </div>
  )
}
