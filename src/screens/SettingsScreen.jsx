import { useId, useRef, useState } from 'react'
import { useBackToClose, useOverlayBehavior } from '../hooks/useBackToClose'
import { formatClockTime, formatMinutes } from '../utils/dates'
import {
  activeVibeId,
  PLATE_EMOJIS,
  ROUGHNESS_LEVELS,
  THEME_OPTIONS,
  VIBE_PRESETS,
  VISIBILITY_OPTIONS,
} from '../utils/profileModel'

const WORKLOAD_OPTIONS = [120, 180, 240, 300, 360]
const SESSION_OPTIONS = [15, 25, 45, 60]
const BUFFER_OPTIONS = [5, 10, 15, 20]

/**
 * "My Place" + "Shared Spaces" Settings screen (WBS 1.1.3).
 * - Two-Layer Space Plate design:
 *   Layer 1 (Always Visible): Live Space Plate header (~120px+), 1-tap Vibe Plate presets,
 *     Layout Density toggle, Default Roughness Level dial (0–3), Auto-Busy Class Sync toggle.
 *   Layer 2 (Collapsed Accordions): Schedule Guardrails, Quiet Hours, Shared Spaces, Account,
 *     and footer showing `Huddle v0.1.0` from `app_config`.
 * - Every setting auto-saves immediately with a 5-second Undo toast (no bottom Save button).
 * - Implements all 5 mandatory UI states (Empty, Loading, Offline, Error, Success/Undo).
 */
export default function SettingsScreen({
  status,
  errorMessage,
  isOnline,
  profile,
  user,
  pendingSyncCount = 0,
  appVersion = '0.1.0',
  onClose,
  onRetry,
  onUpdateProfile,
  onOpenAuth,
  onSignOut,
}) {
  const [editingName, setEditingName] = useState(null)
  const [openSections, setOpenSections] = useState({
    guardrails: false,
    quietHours: false,
    sharedSpaces: false,
    account: !user,
  })

  const closeBtnRef = useRef(null)
  const baseId = useId()

  const requestClose = useBackToClose(true, onClose, 'settings-screen')
  useOverlayBehavior(requestClose, closeBtnRef)

  const displayPlaceName = editingName ?? profile.placeName

  const toggleSection = (key) => {
    setOpenSections((prev) => ({ ...prev, [key]: !prev[key] }))
  }

  const commitPlaceName = () => {
    if (editingName === null) return
    const trimmed = editingName.trim() || 'My Place'
    setEditingName(null)
    if (trimmed !== profile.placeName) {
      onUpdateProfile({ placeName: trimmed }, `Renamed space to “${trimmed}”.`)
    }
  }

  const currentTheme = THEME_OPTIONS.find((t) => t.id === profile.theme) ?? THEME_OPTIONS[0]
  const currentRoughness =
    ROUGHNESS_LEVELS.find((r) => r.level === profile.roughnessLevel) ?? ROUGHNESS_LEVELS[1]
  const currentVisibility =
    VISIBILITY_OPTIONS.find((v) => v.id === profile.defaultVisibility) ?? VISIBILITY_OPTIONS[1]
  const selectedVibe = activeVibeId(profile)

  return (
    <div className="settings-drawer" role="dialog" aria-modal="true" aria-labelledby={`${baseId}-heading`}>
      <div className="settings-inner">
        <header className="settings-topbar">
          <div>
            <p className="screen-date">Settings</p>
            <h1 id={`${baseId}-heading`} className="screen-title">
              My Place
            </h1>
          </div>
          <button
            type="button"
            ref={closeBtnRef}
            className="btn btn-secondary btn-sm"
            onClick={requestClose}
            aria-label="Close settings"
          >
            <span aria-hidden="true">←</span> Done
          </button>
        </header>

        {/* State: Offline */}
        {!isOnline && (
          <div className="notice notice-offline" role="status">
            <span className="notice-icon" aria-hidden="true">
              ☁︎
            </span>
            <div>
              <p className="notice-title">You’re offline</p>
              <p>Changes save immediately on this device and queue for cloud sync.</p>
            </div>
          </div>
        )}

        {/* State: Error */}
        {status === 'error' && (
          <div className="notice notice-error" role="alert">
            <span className="notice-icon" aria-hidden="true">
              ⟳
            </span>
            <div>
              <p className="notice-title">Couldn’t sync settings with the cloud</p>
              <p>{errorMessage || 'Your settings are safe on this device.'}</p>
              <button type="button" className="btn btn-secondary btn-sm" onClick={onRetry}>
                Try again
              </button>
            </div>
          </div>
        )}

        {/* State: Loading skeleton */}
        {status === 'loading' ? (
          <div className="section" aria-busy="true">
            <p className="visually-hidden" role="status">
              Loading your My Place settings…
            </p>
            <div className="skeleton skeleton-plate" aria-hidden="true" />
            <div className="skeleton skeleton-row" aria-hidden="true" />
            <div className="skeleton skeleton-row" aria-hidden="true" />
          </div>
        ) : (
          <>
            {/* ========== LAYER 1 (Always Visible) ========== */}
            <section className="space-plate" aria-label="Live Space Plate preview">
              <div className="space-plate-top">
                <span className="space-plate-emoji" aria-hidden="true">
                  {profile.plateEmoji}
                </span>
                <div>
                  <p className="space-plate-name">{displayPlaceName.trim() || 'My Place'}</p>
                  <p className="space-plate-sub">
                    {currentTheme.label} theme · {profile.layoutDensity === 'compact' ? 'Compact' : 'Cozy'} layout
                  </p>
                </div>
              </div>
              <div className="space-plate-pills">
                <span className="plate-pill">
                  <span aria-hidden="true">{currentVisibility.icon}</span> {currentVisibility.label}
                </span>
                <span className="plate-pill">
                  <span aria-hidden="true">{currentRoughness.icon}</span> {currentRoughness.label}
                </span>
                <span className="plate-pill">
                  <span aria-hidden="true">{profile.autoBusyClassSync ? '✓' : '⏸'}</span>{' '}
                  {profile.autoBusyClassSync ? 'Auto-Busy Classes' : 'Manual Class Share'}
                </span>
              </div>
            </section>

            {/* Customize Plate Name & Emoji */}
            <section className="card section" aria-labelledby={`${baseId}-identity`}>
              <h2 id={`${baseId}-identity`} className="section-title">
                Space Plate identity
              </h2>
              <div>
                <label className="field-label" htmlFor={`${baseId}-place-name`}>
                  Place name
                </label>
                <input
                  id={`${baseId}-place-name`}
                  className="text-input"
                  type="text"
                  value={displayPlaceName}
                  onFocus={() => setEditingName(profile.placeName)}
                  onChange={(event) => setEditingName(event.target.value)}
                  onBlur={commitPlaceName}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') event.currentTarget.blur()
                  }}
                  maxLength={40}
                  placeholder="My Place"
                />
              </div>

              <fieldset className="option-group">
                <legend>Plate badge</legend>
                <div className="emoji-grid">
                  {PLATE_EMOJIS.map((emoji) => (
                    <button
                      key={emoji}
                      type="button"
                      className="emoji-btn"
                      aria-pressed={profile.plateEmoji === emoji}
                      aria-label={`Set badge to ${emoji}`}
                      onClick={() =>
                        profile.plateEmoji !== emoji &&
                        onUpdateProfile({ plateEmoji: emoji }, `Updated plate badge to ${emoji}.`)
                      }
                    >
                      {emoji}
                    </button>
                  ))}
                </div>
              </fieldset>
            </section>

            {/* 1-Tap Vibe Plate Presets + Theme & Density */}
            <section className="card section" aria-labelledby={`${baseId}-vibes`}>
              <h2 id={`${baseId}-vibes`} className="section-title">
                Vibe Plates (1-tap presets)
              </h2>
              <div className="vibe-grid">
                {VIBE_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    className="vibe-card"
                    aria-pressed={selectedVibe === preset.id}
                    onClick={() =>
                      onUpdateProfile(preset.patch, `Switched to “${preset.label}” vibe.`)
                    }
                  >
                    <span aria-hidden="true" style={{ fontSize: '1.35rem' }}>
                      {preset.emoji}
                    </span>
                    <span className="vibe-title">{preset.label}</span>
                    <span className="vibe-sub">{preset.summary}</span>
                  </button>
                ))}
              </div>

              <fieldset className="option-group">
                <legend>Color theme</legend>
                <div className="option-list">
                  {THEME_OPTIONS.map((theme) => (
                    <button
                      key={theme.id}
                      type="button"
                      className="option-btn"
                      aria-pressed={profile.theme === theme.id}
                      onClick={() =>
                        profile.theme !== theme.id &&
                        onUpdateProfile({ theme: theme.id }, `Theme set to ${theme.label}.`)
                      }
                    >
                      <span
                        className="theme-swatch"
                        style={{ backgroundColor: theme.swatch }}
                        aria-hidden="true"
                      />{' '}
                      {theme.label}
                    </button>
                  ))}
                </div>
              </fieldset>

              <fieldset className="option-group">
                <legend>Layout density</legend>
                <div className="segmented">
                  <button
                    type="button"
                    className="segmented-btn"
                    aria-pressed={profile.layoutDensity === 'cozy'}
                    onClick={() =>
                      profile.layoutDensity !== 'cozy' &&
                      onUpdateProfile({ layoutDensity: 'cozy' }, 'Layout set to Cozy.')
                    }
                  >
                    Cozy
                  </button>
                  <button
                    type="button"
                    className="segmented-btn"
                    aria-pressed={profile.layoutDensity === 'compact'}
                    onClick={() =>
                      profile.layoutDensity !== 'compact' &&
                      onUpdateProfile({ layoutDensity: 'compact' }, 'Layout set to Compact.')
                    }
                  >
                    Compact
                  </button>
                </div>
              </fieldset>
            </section>

            {/* Roughness Level Dial (0-3) + Auto-Busy Class Sync */}
            <section className="card section" aria-labelledby={`${baseId}-roughness`}>
              <h2 id={`${baseId}-roughness`} className="section-title">
                Nudge tone & class privacy
              </h2>

              <fieldset className="option-group">
                <legend>Default Roughness Level (0–3)</legend>
                <div className="roughness-dial">
                  {ROUGHNESS_LEVELS.map((item) => (
                    <button
                      key={item.level}
                      type="button"
                      className="roughness-stop"
                      aria-pressed={profile.roughnessLevel === item.level}
                      onClick={() =>
                        profile.roughnessLevel !== item.level &&
                        onUpdateProfile(
                          { roughnessLevel: item.level },
                          `Roughness set to ${item.label}.`,
                        )
                      }
                    >
                      <span aria-hidden="true">{item.icon}</span>
                      <span>
                        {item.level} · {item.short}
                      </span>
                    </button>
                  ))}
                </div>
                <p className="qa-hint">{currentRoughness.description}</p>
              </fieldset>

              <div className="switch-row">
                <div className="switch-copy">
                  <p id={`${baseId}-autobusy-label`} className="switch-title">
                    Auto-Busy Class Sync
                  </p>
                  <p className="switch-desc">
                    Share active weekly classes as anonymous “Busy” blocks in joined Spaces — never titles or notes.
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  className="switch-btn"
                  aria-checked={profile.autoBusyClassSync}
                  aria-labelledby={`${baseId}-autobusy-label`}
                  onClick={() =>
                    onUpdateProfile(
                      { autoBusyClassSync: !profile.autoBusyClassSync },
                      !profile.autoBusyClassSync
                        ? 'Auto-Busy Class Sync turned on.'
                        : 'Auto-Busy Class Sync paused.',
                    )
                  }
                >
                  <span className="switch-track" aria-hidden="true">
                    <span className="switch-thumb" />
                  </span>
                </button>
              </div>
            </section>

            {/* ========== LAYER 2 (Collapsed Accordions) ========== */}

            {/* Accordion 1: Schedule Guardrails */}
            <section className="accordion" aria-labelledby={`${baseId}-acc-guardrails`}>
              <button
                type="button"
                id={`${baseId}-acc-guardrails`}
                className="accordion-trigger"
                aria-expanded={openSections.guardrails}
                aria-controls={`${baseId}-panel-guardrails`}
                onClick={() => toggleSection('guardrails')}
              >
                <div>
                  <p className="accordion-title">Schedule Guardrails</p>
                  <p className="accordion-summary">
                    Sleep {formatClockTime(profile.sleepStart)}–{formatClockTime(profile.sleepEnd)} · Max{' '}
                    {formatMinutes(profile.maxDailyWorkloadMinutes)}/day · {profile.preferredSessionMinutes}m sessions
                  </p>
                </div>
                <span className="qa-chevron" aria-hidden="true">
                  ▾
                </span>
              </button>

              {openSections.guardrails && (
                <div id={`${baseId}-panel-guardrails`} className="accordion-panel">
                  <div className="two-col">
                    <div>
                      <label className="field-label" htmlFor={`${baseId}-sleep-start`}>
                        Sleep starts
                      </label>
                      <input
                        id={`${baseId}-sleep-start`}
                        className="text-input"
                        type="time"
                        value={profile.sleepStart}
                        onChange={(event) =>
                          event.target.value &&
                          onUpdateProfile(
                            { sleepStart: event.target.value },
                            `Sleep start set to ${formatClockTime(event.target.value)}.`,
                          )
                        }
                      />
                    </div>
                    <div>
                      <label className="field-label" htmlFor={`${baseId}-sleep-end`}>
                        Wake / sleep ends
                      </label>
                      <input
                        id={`${baseId}-sleep-end`}
                        className="text-input"
                        type="time"
                        value={profile.sleepEnd}
                        onChange={(event) =>
                          event.target.value &&
                          onUpdateProfile(
                            { sleepEnd: event.target.value },
                            `Sleep end set to ${formatClockTime(event.target.value)}.`,
                          )
                        }
                      />
                    </div>
                  </div>

                  <fieldset className="option-group">
                    <legend>Daily focus cap</legend>
                    <div className="option-list">
                      {WORKLOAD_OPTIONS.map((mins) => (
                        <button
                          key={mins}
                          type="button"
                          className="option-btn"
                          aria-pressed={profile.maxDailyWorkloadMinutes === mins}
                          onClick={() =>
                            profile.maxDailyWorkloadMinutes !== mins &&
                            onUpdateProfile(
                              { maxDailyWorkloadMinutes: mins },
                              `Daily focus cap set to ${formatMinutes(mins)}.`,
                            )
                          }
                        >
                          {formatMinutes(mins)}
                        </button>
                      ))}
                    </div>
                  </fieldset>

                  <fieldset className="option-group">
                    <legend>Preferred starter session</legend>
                    <div className="option-list">
                      {SESSION_OPTIONS.map((mins) => (
                        <button
                          key={mins}
                          type="button"
                          className="option-btn"
                          aria-pressed={profile.preferredSessionMinutes === mins}
                          onClick={() =>
                            profile.preferredSessionMinutes !== mins &&
                            onUpdateProfile(
                              { preferredSessionMinutes: mins },
                              `Preferred session set to ${mins}m.`,
                            )
                          }
                        >
                          {mins}m
                        </button>
                      ))}
                    </div>
                  </fieldset>

                  <fieldset className="option-group">
                    <legend>Break buffer between blocks</legend>
                    <div className="option-list">
                      {BUFFER_OPTIONS.map((mins) => (
                        <button
                          key={mins}
                          type="button"
                          className="option-btn"
                          aria-pressed={profile.breakBufferMinutes === mins}
                          onClick={() =>
                            profile.breakBufferMinutes !== mins &&
                            onUpdateProfile(
                              { breakBufferMinutes: mins },
                              `Break buffer set to ${mins}m.`,
                            )
                          }
                        >
                          {mins}m
                        </button>
                      ))}
                    </div>
                  </fieldset>
                </div>
              )}
            </section>

            {/* Accordion 2: Quiet Hours */}
            <section className="accordion" aria-labelledby={`${baseId}-acc-quiet`}>
              <button
                type="button"
                id={`${baseId}-acc-quiet`}
                className="accordion-trigger"
                aria-expanded={openSections.quietHours}
                aria-controls={`${baseId}-panel-quiet`}
                onClick={() => toggleSection('quietHours')}
              >
                <div>
                  <p className="accordion-title">Quiet Hours</p>
                  <p className="accordion-summary">
                    {profile.quietHoursEnabled
                      ? `On · ${formatClockTime(profile.quietHoursStart)}–${formatClockTime(profile.quietHoursEnd)}`
                      : 'Off · Reminders follow roughness level'}
                  </p>
                </div>
                <span className="qa-chevron" aria-hidden="true">
                  ▾
                </span>
              </button>

              {openSections.quietHours && (
                <div id={`${baseId}-panel-quiet`} className="accordion-panel">
                  <div className="switch-row">
                    <div className="switch-copy">
                      <p id={`${baseId}-quiet-switch`} className="switch-title">
                        Pause reminders during Quiet Hours
                      </p>
                      <p className="switch-desc">Protects rest and late-night downtime automatically.</p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      className="switch-btn"
                      aria-checked={profile.quietHoursEnabled}
                      aria-labelledby={`${baseId}-quiet-switch`}
                      onClick={() =>
                        onUpdateProfile(
                          { quietHoursEnabled: !profile.quietHoursEnabled },
                          !profile.quietHoursEnabled ? 'Quiet Hours enabled.' : 'Quiet Hours turned off.',
                        )
                      }
                    >
                      <span className="switch-track" aria-hidden="true">
                        <span className="switch-thumb" />
                      </span>
                    </button>
                  </div>

                  <div className="two-col">
                    <div>
                      <label className="field-label" htmlFor={`${baseId}-quiet-start`}>
                        Starts at
                      </label>
                      <input
                        id={`${baseId}-quiet-start`}
                        className="text-input"
                        type="time"
                        value={profile.quietHoursStart}
                        disabled={!profile.quietHoursEnabled}
                        onChange={(event) =>
                          event.target.value &&
                          onUpdateProfile(
                            { quietHoursStart: event.target.value },
                            `Quiet Hours start set to ${formatClockTime(event.target.value)}.`,
                          )
                        }
                      />
                    </div>
                    <div>
                      <label className="field-label" htmlFor={`${baseId}-quiet-end`}>
                        Ends at
                      </label>
                      <input
                        id={`${baseId}-quiet-end`}
                        className="text-input"
                        type="time"
                        value={profile.quietHoursEnd}
                        disabled={!profile.quietHoursEnabled}
                        onChange={(event) =>
                          event.target.value &&
                          onUpdateProfile(
                            { quietHoursEnd: event.target.value },
                            `Quiet Hours end set to ${formatClockTime(event.target.value)}.`,
                          )
                        }
                      />
                    </div>
                  </div>
                </div>
              )}
            </section>

            {/* Accordion 3: Shared Spaces (grouped under Settings per AGENTS.md §4) */}
            <section className="accordion" aria-labelledby={`${baseId}-acc-spaces`}>
              <button
                type="button"
                id={`${baseId}-acc-spaces`}
                className="accordion-trigger"
                aria-expanded={openSections.sharedSpaces}
                aria-controls={`${baseId}-panel-spaces`}
                onClick={() => toggleSection('sharedSpaces')}
              >
                <div>
                  <p className="accordion-title">Shared Spaces</p>
                  <p className="accordion-summary">
                    Default sharing: {currentVisibility.icon} {currentVisibility.label}
                  </p>
                </div>
                <span className="qa-chevron" aria-hidden="true">
                  ▾
                </span>
              </button>

              {openSections.sharedSpaces && (
                <div id={`${baseId}-panel-spaces`} className="accordion-panel">
                  <fieldset className="option-group">
                    <legend>Default sharing for new items</legend>
                    <div className="option-list">
                      {VISIBILITY_OPTIONS.map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          className="option-btn"
                          aria-pressed={profile.defaultVisibility === opt.id}
                          onClick={() =>
                            profile.defaultVisibility !== opt.id &&
                            onUpdateProfile(
                              { defaultVisibility: opt.id },
                              `Default sharing set to ${opt.label}.`,
                            )
                          }
                        >
                          <span aria-hidden="true">{opt.icon} </span>
                          {opt.label}
                        </button>
                      ))}
                    </div>
                    <p className="qa-hint">{currentVisibility.hint}</p>
                  </fieldset>

                  {/* Encouraging empty state for Shared Spaces */}
                  <div className="subtask-box">
                    <p className="switch-title">🌱 No Shared Spaces joined yet</p>
                    <p className="switch-desc">
                      When your project group or blockmates open a Hub Space, you’ll see it here — with Busy Only sharing pre-loaded so private titles never leak.
                    </p>
                  </div>
                </div>
              )}
            </section>

            {/* Accordion 4: Account */}
            <section className="accordion" aria-labelledby={`${baseId}-acc-account`}>
              <button
                type="button"
                id={`${baseId}-acc-account`}
                className="accordion-trigger"
                aria-expanded={openSections.account}
                aria-controls={`${baseId}-panel-account`}
                onClick={() => toggleSection('account')}
              >
                <div>
                  <p className="accordion-title">Account & Cloud Sync</p>
                  <p className="accordion-summary">
                    {user ? `Signed in as ${user.email}` : 'Local preview · Not signed in yet'}
                  </p>
                </div>
                <span className="qa-chevron" aria-hidden="true">
                  ▾
                </span>
              </button>

              {openSections.account && (
                <div id={`${baseId}-panel-account`} className="accordion-panel">
                  {user ? (
                    <>
                      <div>
                        <p className="switch-title">{user.name || user.email}</p>
                        <p className="switch-desc">
                          {user.email} ·{' '}
                          {pendingSyncCount > 0
                            ? `${pendingSyncCount} local ${pendingSyncCount === 1 ? 'change' : 'changes'} queued`
                            : '✓ Synced with Neon'}
                        </p>
                      </div>
                      <button type="button" className="btn btn-secondary btn-block" onClick={onRetry}>
                        <span aria-hidden="true">⟳</span> Sync now
                      </button>
                      <div className="task-secondary" style={{ justifyContent: 'flex-end' }}>
                        <button type="button" className="btn btn-quiet" onClick={onSignOut}>
                          Sign out
                        </button>
                      </div>
                    </>
                  ) : (
                    <>
                      <p className="switch-desc">
                        You’re using Huddle in local preview. Sign in anytime to back up your tasks, subtasks, weekly schedule, and My Place settings.
                      </p>
                      <button
                        type="button"
                        className="btn btn-primary btn-block"
                        onClick={() => onOpenAuth('signin')}
                      >
                        Sign in or create account
                      </button>
                    </>
                  )}
                </div>
              )}
            </section>
          </>
        )}

        <footer className="app-footer">
          <span className="version-badge" aria-label={`Huddle version ${appVersion}`}>
            <span aria-hidden="true">●</span> Huddle v{appVersion}
          </span>
        </footer>
      </div>
    </div>
  )
}
