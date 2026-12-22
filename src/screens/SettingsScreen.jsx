import { useCallback, useEffect, useId, useRef, useState } from 'react'
import CreateSpaceSheet from '../components/CreateSpaceSheet'
import {
  CheckIcon,
  CloseIcon,
  CloudIcon,
  DownloadIcon,
  UsersIcon,
  VisibilityIcon,
} from '../components/Icons'
import JoinSpaceSheet from '../components/JoinSpaceSheet'
import TimeInput from '../components/TimeInput'
import { useBackToClose, useOverlayBehavior } from '../hooks/useBackToClose'
import { getSpaceRoster } from '../services/spaceService'
import { formatClockTime, formatMinutes } from '../utils/dates'
import {
  buildDailySummary,
  DAILY_NUDGE_CAP_OPTIONS,
  tryShowLocalNotification,
} from '../utils/reminderPolicy'
import {
  activeVibeId,
  LANDING_VIEW_OPTIONS,
  PLATE_EMOJIS,
  ROUGHNESS_LEVELS,
  THEME_OPTIONS,
  VIBE_PRESETS,
  VISIBILITY_OPTIONS,
} from '../utils/profileModel'
import {
  buildInviteLink,
  clampMemberCap,
  ROLE_META,
  SPACE_EMOJIS,
  SPACE_MEMBER_CAP_MAX,
  SPACE_MEMBER_CAP_MIN,
  SPACE_VISIBILITY_OPTIONS,
  themeLabel,
  themeSwatch,
} from '../utils/spaceModel'
import { readJSON, STORAGE_KEYS, writeJSON } from '../utils/storage'

const WORKLOAD_OPTIONS = [120, 180, 240, 300, 360]
const SESSION_OPTIONS = [15, 25, 45, 60]
const BUFFER_OPTIONS = [5, 10, 15, 20]

async function copyTextSafe(text) {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text)
      return true
    } catch {
      /* fall through to legacy copy */
    }
  }
  try {
    const area = document.createElement('textarea')
    area.value = text
    area.setAttribute('readonly', '')
    area.style.position = 'fixed'
    area.style.opacity = '0'
    document.body.appendChild(area)
    area.select()
    const copied = document.execCommand('copy')
    document.body.removeChild(area)
    return copied
  } catch {
    return false
  }
}

/**
 * Upgraded Settings Screen (WBS 1.1.3 & WBS 2.1.1):
 * - Top 48px segmented control: `[ My Place ]` and `[ Shared Spaces ]`.
 * - `[ My Place ]`: Live Space Plate, Default Landing View (`Today` vs. `Calendar`), Vibe Plates,
 *   Roughness Level 0–3, Auto-Busy Class Sync, Schedule Guardrails, Quiet Hours, Account.
 * - `[ Shared Spaces ]`: Horizontal space selector strip, `+ Create Space` & `Join with Code` sheets,
 *   Live Space Plate Header Card (~120px+), Layer 1 (Invite Code + personal Auto-Busy toggle),
 *   Layer 2 accordions (Member Roster, Admin-only Space Controls, separated Danger Zone with modal).
 * - Implements all 5 mandatory UI states + 5-second Undo toasts.
 */
export default function SettingsScreen({
  initialSection = 'my_place',
  initialSelectedSpaceId = null,
  status,
  errorMessage,
  isOnline,
  profile,
  user,
  pendingSyncCount = 0,
  appVersion = '0.1.0',
  spaces = [],
  spacesStatus = 'ready',
  spacesError = null,
  tasks = [],
  commitments = [],
  spaceActions,
  onShowToast,
  onClose,
  onRetry,
  onRefreshSpaces,
  onUpdateProfile,
  onOpenAuth,
  onOpenAbout,
  onSignOut,
}) {
  const [activeSection, setActiveSection] = useState(
    initialSection === 'shared_spaces' ? 'shared_spaces' : 'my_place',
  )
  const [editingName, setEditingName] = useState(null)
  const [openMyPlaceAccordions, setOpenMyPlaceAccordions] = useState({
    guardrails: false,
    quietHours: false,
    sharingDefaults: false,
    account: !user,
  })

  // Shared Spaces UI state
  const [selectedSpaceId, setSelectedSpaceId] = useState(() => {
    if (initialSelectedSpaceId) return initialSelectedSpaceId
    return readJSON(STORAGE_KEYS.selectedSpaceId, null) || spaces[0]?.id || null
  })
  const [openSpaceAccordions, setOpenSpaceAccordions] = useState({
    roster: false,
    adminControls: false,
    dangerZone: false,
  })
  const [createSheetOpen, setCreateSheetOpen] = useState(false)
  const [joinSheetOpen, setJoinSheetOpen] = useState(false)
  const [editingSpaceName, setEditingSpaceName] = useState(null)
  const [copiedField, setCopiedField] = useState(null) // 'code' | 'link' | null
  const [busyAction, setBusyAction] = useState(null)
  const [dangerModal, setDangerModal] = useState(null) // null | { kind: 'leave' | 'delete' | 'remove_member', space, member? }
  const [rosterBySpace, setRosterBySpace] = useState({})
  const [summaryPreview, setSummaryPreview] = useState(null)
  const [notifStatus, setNotifStatus] = useState(() =>
    typeof window !== 'undefined' && 'Notification' in window
      ? Notification.permission
      : 'unsupported',
  )

  const closeBtnRef = useRef(null)
  const baseId = useId()

  const overlayKey = 'settings-screen'
  const requestClose = useBackToClose(true, onClose, overlayKey)
  useOverlayBehavior(requestClose, closeBtnRef, overlayKey)

  const selectedSpace =
    spaces.find((item) => item.id === selectedSpaceId) ?? spaces[0] ?? null

  useEffect(() => {
    if (selectedSpace?.id) {
      writeJSON(STORAGE_KEYS.selectedSpaceId, selectedSpace.id)
    }
  }, [selectedSpace?.id])

  const loadRoster = useCallback(
    async (spaceId) => {
      if (!spaceId) return
      setRosterBySpace((prev) => ({
        ...prev,
        [spaceId]: {
          status: 'loading',
          members: prev[spaceId]?.members ?? [],
          error: '',
        },
      }))
      try {
        const members = await getSpaceRoster(spaceId)
        setRosterBySpace((prev) => ({
          ...prev,
          [spaceId]: { status: 'ready', members, error: '' },
        }))
        spaceActions?.syncMemberCount?.(spaceId, members.length)
      } catch (error) {
        setRosterBySpace((prev) => ({
          ...prev,
          [spaceId]: {
            status: 'error',
            members: prev[spaceId]?.members ?? [],
            error: error?.message || 'We couldn’t load the member roster right now.',
          },
        }))
      }
    },
    [spaceActions],
  )

  // Event-driven fetch on mount / space switch (never on a polling timer).
  const activeSpaceIdForRoster =
    activeSection === 'shared_spaces' ? (selectedSpace?.id ?? null) : null
  const hasLoadedActiveRoster = Boolean(
    activeSpaceIdForRoster && rosterBySpace[activeSpaceIdForRoster],
  )

  useEffect(() => {
    if (!activeSpaceIdForRoster || hasLoadedActiveRoster) return undefined
    let cancelled = false
    ;(async () => {
      try {
        const members = await getSpaceRoster(activeSpaceIdForRoster)
        if (cancelled) return
        setRosterBySpace((prev) => ({
          ...prev,
          [activeSpaceIdForRoster]: { status: 'ready', members, error: '' },
        }))
        spaceActions?.syncMemberCount?.(activeSpaceIdForRoster, members.length)
      } catch (error) {
        if (cancelled) return
        setRosterBySpace((prev) => ({
          ...prev,
          [activeSpaceIdForRoster]: {
            status: 'error',
            members: prev[activeSpaceIdForRoster]?.members ?? [],
            error: error?.message || 'We couldn’t load the member roster right now.',
          },
        }))
      }
    })()
    return () => {
      cancelled = true
    }
  }, [activeSpaceIdForRoster, hasLoadedActiveRoster, spaceActions])

  /* ---------- My Place Helpers ---------- */

  const displayPlaceName = editingName ?? profile.placeName

  const toggleMyPlaceAccordion = (key) => {
    setOpenMyPlaceAccordions((prev) => ({ ...prev, [key]: !prev[key] }))
  }

  const toggleSpaceAccordion = (key) => {
    setOpenSpaceAccordions((prev) => ({ ...prev, [key]: !prev[key] }))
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
  const currentLanding =
    LANDING_VIEW_OPTIONS.find((l) => l.id === profile.defaultLandingView) ??
    LANDING_VIEW_OPTIONS[0]
  const selectedVibe = activeVibeId(profile)

  /* ---------- Shared Spaces Helpers ---------- */

  const handleSelectSpace = (spaceId) => {
    setSelectedSpaceId(spaceId)
    setEditingSpaceName(null)
    setCopiedField(null)
  }

  const handleCreateSpace = async (fields) => {
    const created = await spaceActions.create(fields)
    if (created?.id) setSelectedSpaceId(created.id)
  }

  const handleJoinSpace = async (code) => {
    const joined = await spaceActions.join(code)
    if (joined?.id) setSelectedSpaceId(joined.id)
  }

  const handleRequireAuthForJoin = (code) => {
    spaceActions?.rememberPendingJoin?.(code)
    setJoinSheetOpen(false)
    onOpenAuth?.('signin')
  }

  const handleCopyInvite = async (kind) => {
    if (!selectedSpace?.inviteCode || selectedSpace.inviteRevoked) return
    const value =
      kind === 'link'
        ? buildInviteLink(selectedSpace.inviteCode)
        : selectedSpace.inviteCode
    const ok = await copyTextSafe(value)
    if (ok) {
      setCopiedField(kind)
      onShowToast?.(
        kind === 'link'
          ? `Copied invite link for “${selectedSpace.name}”.`
          : `Copied code ${selectedSpace.inviteCode}.`,
      )
    } else {
      onShowToast?.(`Invite code: ${selectedSpace.inviteCode}`)
    }
  }

  const commitSpaceRename = () => {
    if (!selectedSpace || editingSpaceName === null) return
    const trimmed = editingSpaceName.trim() || 'Shared Space'
    setEditingSpaceName(null)
    if (trimmed !== selectedSpace.name) {
      spaceActions.updateSettings(
        selectedSpace.id,
        { name: trimmed },
        `Renamed Space to “${trimmed}”.`,
      )
    }
  }

  const handleRotateCode = async (revoke) => {
    if (!selectedSpace || busyAction) return
    setBusyAction(revoke ? 'revoke' : 'refresh')
    try {
      await spaceActions.rotateCode(selectedSpace.id, revoke)
      setCopiedField(null)
    } finally {
      setBusyAction(null)
    }
  }

  const handleRoleToggle = async (member) => {
    if (!selectedSpace || busyAction) return
    const nextRole = member.role === 'admin' ? 'member' : 'admin'
    setBusyAction(`role:${member.userId}`)
    try {
      await spaceActions.changeRole(selectedSpace.id, member, nextRole)
      setRosterBySpace((prev) => {
        const entry = prev[selectedSpace.id]
        if (!entry) return prev
        return {
          ...prev,
          [selectedSpace.id]: {
            ...entry,
            members: entry.members.map((m) =>
              m.userId === member.userId ? { ...m, role: nextRole } : m,
            ),
          },
        }
      })
    } finally {
      setBusyAction(null)
    }
  }

  const handleConfirmDanger = async () => {
    if (!dangerModal || busyAction) return
    const { kind, space, member } = dangerModal
    setBusyAction(kind)
    try {
      if (kind === 'remove_member' && member) {
        await spaceActions.removeMember(space.id, member)
        setRosterBySpace((prev) => {
          const entry = prev[space.id]
          if (!entry) return prev
          const filtered = entry.members.filter((m) => m.userId !== member.userId)
          return { ...prev, [space.id]: { ...entry, members: filtered } }
        })
      } else if (kind === 'leave') {
        await spaceActions.leave(space.id)
      } else if (kind === 'delete') {
        await spaceActions.removeSpace(space.id)
      }
      setDangerModal(null)
    } finally {
      setBusyAction(null)
    }
  }

  const activeRoster = selectedSpace
    ? (rosterBySpace[selectedSpace.id] ?? { status: 'loading', members: [], error: '' })
    : { status: 'ready', members: [], error: '' }

  const effectiveMemberCount = selectedSpace
    ? Math.max(selectedSpace.memberCount || 1, activeRoster.members.length || 0)
    : 0

  const minAllowedCap = Math.max(SPACE_MEMBER_CAP_MIN, effectiveMemberCount)

  return (
    <div
      className="settings-drawer"
      role="dialog"
      aria-modal="true"
      aria-labelledby={`${baseId}-heading`}
    >
      <div className="settings-inner">
        <header className="settings-topbar">
          <div>
            <p className="screen-date">Settings</p>
            <h1 id={`${baseId}-heading`} className="screen-title">
              {activeSection === 'shared_spaces' ? 'Shared Spaces' : 'My Place'}
            </h1>
          </div>
          <button
            type="button"
            ref={closeBtnRef}
            className="btn btn-secondary btn-sm close-with-kbd"
            onClick={requestClose}
            aria-label="Close settings"
            title="Close (Esc)"
          >
            <span aria-hidden="true">←</span> Done
            <kbd className="kbd-hint" aria-hidden="true">
              Esc
            </kbd>
          </button>
        </header>

        {/* Top 48px Segmented Control: [ My Place ] and [ Shared Spaces ] */}
        <div className="segmented" role="tablist" aria-label="Settings sections">
          <button
            type="button"
            role="tab"
            className="segmented-btn"
            aria-selected={activeSection === 'my_place'}
            onClick={() => setActiveSection('my_place')}
          >
            {profile.plateEmoji && <span aria-hidden="true">{profile.plateEmoji}</span>}
            <span>My Place</span>
          </button>
          <button
            type="button"
            role="tab"
            className="segmented-btn"
            aria-selected={activeSection === 'shared_spaces'}
            onClick={() => setActiveSection('shared_spaces')}
          >
            <span>Shared Spaces</span>
            {spaces.length > 0 && (
              <span className="segmented-count" aria-label={`${spaces.length} joined`}>
                {spaces.length}
              </span>
            )}
          </button>
        </div>

        {/* State: Offline */}
        {!isOnline && (
          <div className="notice notice-offline" role="status">
            <span className="notice-icon" aria-hidden="true">
              <CloudIcon />
            </span>
            <div>
              <p className="notice-title">You’re offline</p>
              <p>
                {activeSection === 'shared_spaces'
                  ? 'Showing cached Shared Spaces. Preference toggles queue on this device and sync automatically when reconnected.'
                  : 'Changes save immediately on this device and queue for cloud sync.'}
              </p>
            </div>
          </div>
        )}

        {/* =========================================================
            SECTION 1: [ MY PLACE ]
            ========================================================= */}
        {activeSection === 'my_place' && (
          <>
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
                    {profile.plateEmoji && (
                      <span className="space-plate-emoji" aria-hidden="true">
                        {profile.plateEmoji}
                      </span>
                    )}
                    <div>
                      <p className="space-plate-name">{displayPlaceName.trim() || 'My Place'}</p>
                      <p className="space-plate-sub">
                        {currentTheme.label} theme ·{' '}
                        {profile.layoutDensity === 'compact' ? 'Compact' : 'Cozy'} layout
                      </p>
                    </div>
                  </div>
                  <div className="space-plate-pills">
                    <span className="plate-pill">
                      Opens on {currentLanding.label}
                    </span>
                    <span className="plate-pill">
                      <VisibilityIcon tone={currentVisibility.id} /> {currentVisibility.label}
                    </span>
                    <span className="plate-pill">
                      {currentRoughness.label}
                    </span>
                    <span className="plate-pill">
                      {profile.autoBusyClassSync ? 'Auto-Busy Classes' : 'Manual Class Share'}
                    </span>
                  </div>
                </section>

                {/* Default Landing View (WBS 1.1.3) */}
                <section className="card section" aria-labelledby={`${baseId}-landing`}>
                  <h2 id={`${baseId}-landing`} className="section-title">
                    Default Landing View
                  </h2>
                  <div className="segmented" role="group" aria-labelledby={`${baseId}-landing`}>
                    {LANDING_VIEW_OPTIONS.map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        className="segmented-btn"
                        aria-pressed={profile.defaultLandingView === opt.id}
                        onClick={() =>
                          profile.defaultLandingView !== opt.id &&
                          onUpdateProfile(
                            { defaultLandingView: opt.id },
                            `Huddle will open on ${opt.label}.`,
                          )
                        }
                      >
                        <span>
                          {opt.label}
                          {opt.id === 'today' ? ' · Default' : ''}
                        </span>
                      </button>
                    ))}
                  </div>
                  <p className="qa-hint">{currentLanding.hint}</p>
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
                    <legend>Plate icon (optional)</legend>
                    <div className="emoji-grid">
                      {PLATE_EMOJIS.map((emoji) => (
                        <button
                          key={emoji || 'none'}
                          type="button"
                          className={`emoji-btn${emoji ? '' : ' emoji-btn-none'}`}
                          aria-pressed={profile.plateEmoji === emoji}
                          aria-label={emoji ? `Set badge to ${emoji}` : 'No plate badge'}
                          onClick={() =>
                            profile.plateEmoji !== emoji &&
                            onUpdateProfile(
                              { plateEmoji: emoji },
                              emoji ? `Updated plate badge to ${emoji}.` : 'Cleared plate badge.',
                            )
                          }
                        >
                          {emoji || 'None'}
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
                    aria-expanded={openMyPlaceAccordions.guardrails}
                    aria-controls={`${baseId}-panel-guardrails`}
                    onClick={() => toggleMyPlaceAccordion('guardrails')}
                  >
                    <div>
                      <p className="accordion-title">Schedule Guardrails</p>
                      <p className="accordion-summary">
                        Sleep {formatClockTime(profile.sleepStart)}–
                        {formatClockTime(profile.sleepEnd)} · Max{' '}
                        {formatMinutes(profile.maxDailyWorkloadMinutes)}/day ·{' '}
                        {profile.preferredSessionMinutes}m sessions
                      </p>
                    </div>
                    <span className="qa-chevron" aria-hidden="true">
                      ▾
                    </span>
                  </button>

                  {openMyPlaceAccordions.guardrails && (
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

                {/* Accordion 2: Gentle Reminders & Quiet Hours (WBS 3.2.1) */}
                <section className="accordion" aria-labelledby={`${baseId}-acc-quiet`}>
                  <button
                    type="button"
                    id={`${baseId}-acc-quiet`}
                    className="accordion-trigger"
                    aria-expanded={openMyPlaceAccordions.quietHours}
                    aria-controls={`${baseId}-panel-quiet`}
                    onClick={() => toggleMyPlaceAccordion('quietHours')}
                  >
                    <div>
                      <p className="accordion-title">Gentle Reminders & Quiet Hours</p>
                      <p className="accordion-summary">
                        {profile.remindersEnabled
                          ? `On · Max ${profile.dailyNudgeCap}/day · Quiet ${formatClockTime(profile.quietHoursStart)}–${formatClockTime(profile.quietHoursEnd)}`
                          : `Off (opt-in) · Quiet ${formatClockTime(profile.quietHoursStart)}–${formatClockTime(profile.quietHoursEnd)}`}
                      </p>
                    </div>
                    <span className="qa-chevron" aria-hidden="true">
                      ▾
                    </span>
                  </button>

                  {openMyPlaceAccordions.quietHours && (
                    <div id={`${baseId}-panel-quiet`} className="accordion-panel">
                      <div className="switch-row">
                        <div className="switch-copy">
                          <p id={`${baseId}-reminders-switch`} className="switch-title">
                            Enable gentle reminders
                          </p>
                          <p className="switch-desc">
                            {notifStatus === 'unsupported'
                              ? 'In-app reminders only (this browser does not support notifications).'
                              : notifStatus === 'denied'
                                ? 'Browser notifications are blocked — in-app check-ins still work calmly.'
                                : 'Opt-in only. Requests browser notification permission when turned on.'}
                          </p>
                        </div>
                        <button
                          type="button"
                          role="switch"
                          className="switch-btn"
                          aria-checked={Boolean(profile.remindersEnabled)}
                          aria-labelledby={`${baseId}-reminders-switch`}
                          onClick={async () => {
                            const nextEnabled = !profile.remindersEnabled
                            if (
                              nextEnabled &&
                              typeof window !== 'undefined' &&
                              'Notification' in window &&
                              Notification.permission === 'default'
                            ) {
                              try {
                                const result = await Notification.requestPermission()
                                setNotifStatus(result)
                              } catch {
                                setNotifStatus('denied')
                              }
                            }
                            onUpdateProfile(
                              { remindersEnabled: nextEnabled },
                              nextEnabled
                                ? 'Gentle reminders turned on.'
                                : 'Gentle reminders turned off.',
                            )
                          }}
                        >
                          <span className="switch-track" aria-hidden="true">
                            <span className="switch-thumb" />
                          </span>
                        </button>
                      </div>

                      <div className="switch-row">
                        <div className="switch-copy">
                          <p id={`${baseId}-quiet-switch`} className="switch-title">
                            Pause reminders during Quiet Hours
                          </p>
                          <p className="switch-desc">
                            Protects rest, sleep, active classes, and study blocks automatically.
                          </p>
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
                              !profile.quietHoursEnabled
                                ? 'Quiet Hours enabled.'
                                : 'Quiet Hours turned off.',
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
                            Quiet starts
                          </label>
                          <TimeInput
                            id={`${baseId}-quiet-start`}
                            value={profile.quietHoursStart}
                            disabled={!profile.quietHoursEnabled}
                            ariaLabel="Quiet hours start"
                            onChange={(nextStart) =>
                              onUpdateProfile(
                                { quietHoursStart: nextStart },
                                `Quiet Hours start set to ${formatClockTime(nextStart)}.`,
                              )
                            }
                          />
                        </div>
                        <div>
                          <label className="field-label" htmlFor={`${baseId}-quiet-end`}>
                            Quiet ends
                          </label>
                          <TimeInput
                            id={`${baseId}-quiet-end`}
                            value={profile.quietHoursEnd}
                            disabled={!profile.quietHoursEnabled}
                            ariaLabel="Quiet hours end"
                            onChange={(nextEnd) =>
                              onUpdateProfile(
                                { quietHoursEnd: nextEnd },
                                `Quiet Hours end set to ${formatClockTime(nextEnd)}.`,
                              )
                            }
                          />
                        </div>
                      </div>

                      <fieldset className="option-group">
                        <legend>Daily nudge cap (anti-nag)</legend>
                        <div className="option-list">
                          {DAILY_NUDGE_CAP_OPTIONS.map((cap) => (
                            <button
                              key={cap}
                              type="button"
                              className="option-btn"
                              aria-pressed={Number(profile.dailyNudgeCap) === cap}
                              onClick={() =>
                                onUpdateProfile(
                                  { dailyNudgeCap: cap },
                                  `Daily nudge cap set to ${cap}/day.`,
                                )
                              }
                            >
                              {cap}/day
                            </button>
                          ))}
                        </div>
                      </fieldset>

                      <div>
                        <label className="field-label" htmlFor={`${baseId}-summary-time`}>
                          Daily summary time
                        </label>
                        <TimeInput
                          id={`${baseId}-summary-time`}
                          value={profile.dailySummaryTime || '08:30'}
                          ariaLabel="Daily summary time"
                          onChange={(nextTime) =>
                            onUpdateProfile(
                              { dailySummaryTime: nextTime },
                              `Daily summary time set to ${formatClockTime(nextTime)}.`,
                            )
                          }
                        />
                      </div>

                      <div>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm btn-block"
                          onClick={() => {
                            const preview = buildDailySummary(
                              tasks,
                              commitments,
                              new Date(),
                              profile.maxDailyWorkloadMinutes,
                            )
                            setSummaryPreview(preview)
                            if (profile.remindersEnabled && notifStatus === 'granted') {
                              tryShowLocalNotification(
                                'Your calm daily summary',
                                preview.message,
                                'huddle-daily-summary-preview',
                              )
                            }
                          }}
                        >
                          Preview today&apos;s summary
                        </button>
                      </div>

                      {summaryPreview && (
                        <div className="summary-preview-card" role="status" aria-live="polite">
                          <p className="summary-preview-title">Today&apos;s summary</p>
                          <p className="summary-preview-body">{summaryPreview.message}</p>
                          <p className="summary-preview-meta">
                            Next anchor: {summaryPreview.nextAnchor}
                          </p>
                        </div>
                      )}
                    </div>
                  )}
                </section>

                {/* Accordion 3: Sharing Defaults */}
                <section className="accordion" aria-labelledby={`${baseId}-acc-sharing`}>
                  <button
                    type="button"
                    id={`${baseId}-acc-sharing`}
                    className="accordion-trigger"
                    aria-expanded={openMyPlaceAccordions.sharingDefaults}
                    aria-controls={`${baseId}-panel-sharing`}
                    onClick={() => toggleMyPlaceAccordion('sharingDefaults')}
                  >
                    <div>
                      <p className="accordion-title">Sharing Defaults</p>
                      <p className="accordion-summary">
                        Schedule default: {currentVisibility.label} ·{' '}
                        {spaces.length} {spaces.length === 1 ? 'Space' : 'Spaces'}
                      </p>
                    </div>
                    <span className="qa-chevron" aria-hidden="true">
                      ▾
                    </span>
                  </button>

                  {openMyPlaceAccordions.sharingDefaults && (
                    <div id={`${baseId}-panel-sharing`} className="accordion-panel">
                      <fieldset className="option-group">
                        <legend>Default sharing for weekly commitments</legend>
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
                              <VisibilityIcon tone={opt.id} /> {opt.label}
                            </button>
                          ))}
                        </div>
                        <p className="qa-hint">{currentVisibility.hint}</p>
                      </fieldset>

                      <button
                        type="button"
                        className="btn btn-secondary btn-block"
                        onClick={() => setActiveSection('shared_spaces')}
                      >
                        Manage Shared Spaces ({spaces.length})
                      </button>
                    </div>
                  )}
                </section>

                {/* Accordion 4: Account */}
                <section className="accordion" aria-labelledby={`${baseId}-acc-account`}>
                  <button
                    type="button"
                    id={`${baseId}-acc-account`}
                    className="accordion-trigger"
                    aria-expanded={openMyPlaceAccordions.account}
                    aria-controls={`${baseId}-panel-account`}
                    onClick={() => toggleMyPlaceAccordion('account')}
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

                  {openMyPlaceAccordions.account && (
                    <div id={`${baseId}-panel-account`} className="accordion-panel">
                      {user ? (
                        <>
                          <div>
                            <p className="switch-title">{user.name || user.email}</p>
                            <p className="switch-desc">
                              {user.email} ·{' '}
                              {pendingSyncCount > 0
                                ? `${pendingSyncCount} offline ${pendingSyncCount === 1 ? 'change' : 'changes'} queued`
                                : '✓ Synced with Neon'}
                            </p>
                          </div>
                          <button
                            type="button"
                            className="btn btn-secondary btn-block"
                            onClick={onRetry}
                          >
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
                            You’re using Huddle in local preview. Sign in anytime to back up your tasks, subtasks, weekly schedule, My Place settings, and Shared Spaces.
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

                {/* About, Install Huddle & Releases (WBS 3.5.2) */}
                {onOpenAbout && (
                  <section className="card section" aria-labelledby={`${baseId}-about-install`}>
                    <div className="switch-row">
                      <div className="switch-copy">
                        <h2 id={`${baseId}-about-install`} className="switch-title">
                          About & Install Huddle
                        </h2>
                        <p className="switch-desc">
                          Device install guide (Android, iOS Safari & Desktop) and v{appVersion} release notes.
                        </p>
                      </div>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={onOpenAbout}
                      >
                        <DownloadIcon /> Guide
                      </button>
                    </div>
                  </section>
                )}
              </>
            )}
          </>
        )}

        {/* =========================================================
            SECTION 2: [ SHARED SPACES ] (WBS 2.1.1)
            ========================================================= */}
        {activeSection === 'shared_spaces' && (
          <>
            {/* Two 48px thumb-friendly actions: + Create Space & Join with Code */}
            <div className="two-col">
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => setCreateSheetOpen(true)}
              >
                <span aria-hidden="true">+</span> Create Space
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setJoinSheetOpen(true)}
              >
                <span aria-hidden="true">#</span> Join with Code
              </button>
            </div>

            {/* State: Error */}
            {spacesStatus === 'error' && (
              <div className="notice notice-error" role="alert">
                <span className="notice-icon" aria-hidden="true">
                  ⟳
                </span>
                <div>
                  <p className="notice-title">Couldn’t refresh Shared Spaces</p>
                  <p>{spacesError || 'Check your connection and try again.'}</p>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={onRefreshSpaces}
                  >
                    Try again
                  </button>
                </div>
              </div>
            )}

            {/* State: Loading skeleton */}
            {spacesStatus === 'loading' && spaces.length === 0 ? (
              <div className="section" aria-busy="true">
                <p className="visually-hidden" role="status">
                  Loading your Shared Spaces…
                </p>
                <div className="skeleton skeleton-bar" aria-hidden="true" />
                <div className="skeleton skeleton-plate" aria-hidden="true" />
                <div className="skeleton skeleton-row" aria-hidden="true" />
              </div>
            ) : spaces.length === 0 ? (
              /* State: Empty — encouraging, zero-shame starter prompt */
              <section className="card empty-state" aria-labelledby={`${baseId}-spaces-empty`}>
                <span className="empty-illustration" aria-hidden="true">
                  <UsersIcon />
                </span>
                <h2 id={`${baseId}-spaces-empty`} className="empty-title">
                  No Shared Spaces yet
                </h2>
                <p className="empty-body">
                  Open a calm Hub for your project group, org, or barkada. Busy Only sharing is pre-loaded so private task titles stay yours alone.
                </p>
                {!user && (
                  <p className="qa-hint">
                    Sign in anytime to invite real blockmates across devices, or preview a Space locally first.
                  </p>
                )}
                <div className="notice-actions" style={{ justifyContent: 'center' }}>
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => setCreateSheetOpen(true)}
                  >
                    <span aria-hidden="true">+</span> Create Space
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => setJoinSheetOpen(true)}
                  >
                    Join with Code
                  </button>
                </div>
              </section>
            ) : (
              <>
                {/* Horizontal Scrollable Space Selector Strip (supports unlimited spaces) */}
                <nav aria-label="Your Shared Spaces">
                  <div className="space-strip" role="tablist">
                    {spaces.map((space) => {
                      const active = selectedSpace?.id === space.id
                      return (
                        <button
                          key={space.id}
                          type="button"
                          role="tab"
                          aria-selected={active}
                          className={`space-selector-pill${active ? ' is-active' : ''}`}
                          onClick={() => handleSelectSpace(space.id)}
                        >
                          <span
                            className="theme-swatch"
                            style={{ backgroundColor: themeSwatch(space.theme) }}
                            aria-hidden="true"
                          />
                          {space.emoji && <span aria-hidden="true">{space.emoji}</span>}
                          <span className="space-selector-name">{space.name}</span>
                        </button>
                      )
                    })}
                  </div>
                </nav>

                {selectedSpace && (
                  <>
                    {/* Live Space Plate Header Card (~120px+ tall) */}
                    <section
                      className="space-plate"
                      style={{ borderColor: themeSwatch(selectedSpace.theme) }}
                      aria-label={`${selectedSpace.name} Space Plate`}
                    >
                      <div className="space-plate-top">
                        {selectedSpace.emoji && (
                          <span className="space-plate-emoji" aria-hidden="true">
                            {selectedSpace.emoji}
                          </span>
                        )}
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <p className="space-plate-name">
                            {(editingSpaceName ?? selectedSpace.name).trim() || 'Shared Space'}
                          </p>
                          <p className="space-plate-sub">
                            {themeLabel(selectedSpace.theme)} accent · {effectiveMemberCount} /{' '}
                            {selectedSpace.memberCap} members
                          </p>
                        </div>
                      </div>
                      <div className="space-plate-pills">
                        <span
                          className={`plate-pill ${selectedSpace.isAdmin ? 'badge-confirmed' : ''}`}
                        >
                          {selectedSpace.isAdmin ? 'Admin' : 'Member'}
                        </span>
                        <span className="plate-pill">
                          <VisibilityIcon tone={selectedSpace.defaultVisibility} />{' '}
                          {selectedSpace.defaultVisibility === 'details'
                            ? 'Share Details default'
                            : 'Busy Only default'}
                        </span>
                        <span className="plate-pill">
                          {effectiveMemberCount} / {selectedSpace.memberCap} members
                        </span>
                        {selectedSpace.localOnly && (
                          <span className="plate-pill badge-maybe">Local preview</span>
                        )}
                      </div>
                    </section>

                    {/* ========== LAYER 1 (Always Visible) ========== */}

                    {/* 1. 6-character Invite Code Box */}
                    <section className="card section" aria-labelledby={`${baseId}-invite-heading`}>
                      <div className="section-head">
                        <h2 id={`${baseId}-invite-heading`} className="section-title">
                          Invite code & link
                        </h2>
                        {selectedSpace.inviteRevoked || !selectedSpace.inviteCode ? (
                          <span className="badge badge-maybe">Revoked</span>
                        ) : (
                          <span className="badge badge-confirmed">
                            <CheckIcon /> Active
                          </span>
                        )}
                      </div>

                      <div className="invite-box">
                        {selectedSpace.inviteRevoked || !selectedSpace.inviteCode ? (
                          <p className="invite-code-revoked">
                            Invite code revoked — new members cannot join until an Admin refreshes the code.
                          </p>
                        ) : (
                          <p
                            className="invite-code-display"
                            aria-label={`Invite code ${selectedSpace.inviteCode.split('').join(' ')}`}
                          >
                            {selectedSpace.inviteCode}
                          </p>
                        )}
                      </div>

                      <div className="two-col">
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          disabled={selectedSpace.inviteRevoked || !selectedSpace.inviteCode}
                          onClick={() => handleCopyInvite('code')}
                        >
                          {copiedField === 'code' ? 'Copied Code' : 'Copy Code'}
                        </button>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          disabled={selectedSpace.inviteRevoked || !selectedSpace.inviteCode}
                          onClick={() => handleCopyInvite('link')}
                        >
                          {copiedField === 'link' ? 'Copied Link' : 'Copy Invite Link'}
                        </button>
                      </div>
                    </section>

                    {/* 2. Personal Auto-Busy Class Sync Toggle for This Space */}
                    <section className="card section" aria-labelledby={`${baseId}-space-autobusy`}>
                      <div className="switch-row">
                        <div className="switch-copy">
                          <p id={`${baseId}-space-autobusy`} className="switch-title">
                            Auto-Busy Class Sync in {selectedSpace.name}
                          </p>
                          <p className="switch-desc">
                            Automatically share your active weekly classes as anonymous “Busy” blocks in this Space — class titles and rooms stay hidden.
                          </p>
                        </div>
                        <button
                          type="button"
                          role="switch"
                          className="switch-btn"
                          aria-checked={selectedSpace.autoBusyClasses}
                          aria-labelledby={`${baseId}-space-autobusy`}
                          onClick={() =>
                            spaceActions.toggleAutoBusy(
                              selectedSpace.id,
                              !selectedSpace.autoBusyClasses,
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

                    {/* Accordion 1: Member Roster */}
                    <section className="accordion" aria-labelledby={`${baseId}-acc-roster`}>
                      <button
                        type="button"
                        id={`${baseId}-acc-roster`}
                        className="accordion-trigger"
                        aria-expanded={openSpaceAccordions.roster}
                        aria-controls={`${baseId}-panel-roster`}
                        onClick={() => toggleSpaceAccordion('roster')}
                      >
                        <div>
                          <p className="accordion-title">Member Roster</p>
                          <p className="accordion-summary">
                            {effectiveMemberCount} / {selectedSpace.memberCap} members · Tap to view roles & Auto-Busy status
                          </p>
                        </div>
                        <span className="qa-chevron" aria-hidden="true">
                          ▾
                        </span>
                      </button>

                      {openSpaceAccordions.roster && (
                        <div id={`${baseId}-panel-roster`} className="accordion-panel">
                          <div className="section-head">
                            <span className="qa-hint" style={{ marginTop: 0 }}>
                              Display names & Busy sync only — private schedules stay private.
                            </span>
                            <button
                              type="button"
                              className="btn btn-quiet btn-sm"
                              onClick={() => loadRoster(selectedSpace.id)}
                              disabled={activeRoster.status === 'loading'}
                            >
                              <span aria-hidden="true">⟳</span> Refresh
                            </button>
                          </div>

                          {activeRoster.status === 'error' && (
                            <div className="notice notice-error" role="alert">
                              <span className="notice-icon" aria-hidden="true">
                                ⟳
                              </span>
                              <div>
                                <p className="notice-title">Couldn’t load member roster</p>
                                <p>{activeRoster.error}</p>
                                <button
                                  type="button"
                                  className="btn btn-secondary btn-sm"
                                  onClick={() => loadRoster(selectedSpace.id)}
                                >
                                  Try again
                                </button>
                              </div>
                            </div>
                          )}

                          {activeRoster.status === 'loading' && activeRoster.members.length === 0 ? (
                            <div className="section" aria-busy="true">
                              <div className="skeleton skeleton-bar" aria-hidden="true" />
                              <div className="skeleton skeleton-bar" aria-hidden="true" />
                            </div>
                          ) : activeRoster.members.length === 0 ? (
                            <p className="qa-hint">
                              Connect to the internet to load the full member roster for this Space.
                            </p>
                          ) : (
                            <ul className="roster-list">
                              {activeRoster.members.map((member) => {
                                const roleInfo = ROLE_META[member.role] ?? ROLE_META.member
                                const canManageMember =
                                  selectedSpace.isAdmin &&
                                  member.role !== 'creator' &&
                                  !member.isMe
                                return (
                                  <li key={member.userId} className="roster-item">
                                    <div className="roster-main">
                                      <span className="roster-emoji" aria-hidden="true">
                                        {member.emoji ||
                                          String(member.displayName || 'M')
                                            .slice(0, 1)
                                            .toUpperCase()}
                                      </span>
                                      <div className="roster-copy">
                                        <p className="roster-name">
                                          {member.displayName}
                                          {member.isMe ? ' (You)' : ''}
                                        </p>
                                        <div className="badge-row" style={{ marginTop: 4 }}>
                                          <span
                                            className={`badge ${
                                              member.role === 'creator' || member.role === 'admin'
                                                ? 'badge-confirmed'
                                                : ''
                                            }`}
                                          >
                                            {roleInfo.label}
                                          </span>
                                          <span className="badge">
                                            {member.autoBusyClasses
                                              ? 'Auto-Busy On'
                                              : 'Auto-Busy Off'}
                                          </span>
                                        </div>
                                      </div>
                                    </div>

                                    {canManageMember && (
                                      <div className="roster-admin-actions">
                                        <button
                                          type="button"
                                          className="btn btn-secondary btn-sm"
                                          disabled={busyAction === `role:${member.userId}`}
                                          onClick={() => handleRoleToggle(member)}
                                        >
                                          {member.role === 'admin'
                                            ? 'Demote'
                                            : 'Promote to Co-Admin'}
                                        </button>
                                        <button
                                          type="button"
                                          className="btn btn-quiet btn-sm"
                                          onClick={() =>
                                            setDangerModal({
                                              kind: 'remove_member',
                                              space: selectedSpace,
                                              member,
                                            })
                                          }
                                        >
                                          Remove
                                        </button>
                                      </div>
                                    )}
                                  </li>
                                )
                              })}
                            </ul>
                          )}
                        </div>
                      )}
                    </section>

                    {/* Accordion 2: Space Admin Controls (rendered ONLY for Admins) */}
                    {selectedSpace.isAdmin && (
                      <section className="accordion" aria-labelledby={`${baseId}-acc-admin`}>
                        <button
                          type="button"
                          id={`${baseId}-acc-admin`}
                          className="accordion-trigger"
                          aria-expanded={openSpaceAccordions.adminControls}
                          aria-controls={`${baseId}-panel-admin`}
                          onClick={() => toggleSpaceAccordion('adminControls')}
                        >
                          <div>
                            <p className="accordion-title">Space Admin Controls</p>
                            <p className="accordion-summary">
                              Rename, badge/theme, default visibility, member cap & invite rotation
                            </p>
                          </div>
                          <span className="qa-chevron" aria-hidden="true">
                            ▾
                          </span>
                        </button>

                        {openSpaceAccordions.adminControls && (
                          <div id={`${baseId}-panel-admin`} className="accordion-panel">
                            {/* Rename Space */}
                            <div>
                              <label
                                className="field-label"
                                htmlFor={`${baseId}-admin-space-name`}
                              >
                                Space name
                              </label>
                              <input
                                id={`${baseId}-admin-space-name`}
                                className="text-input"
                                type="text"
                                value={editingSpaceName ?? selectedSpace.name}
                                onFocus={() => setEditingSpaceName(selectedSpace.name)}
                                onChange={(event) => setEditingSpaceName(event.target.value)}
                                onBlur={commitSpaceRename}
                                onKeyDown={(event) => {
                                  if (event.key === 'Enter') event.currentTarget.blur()
                                }}
                                maxLength={40}
                              />
                            </div>

                            {/* Space Emoji */}
                            <fieldset className="option-group">
                              <legend>Space icon (optional)</legend>
                              <div className="emoji-grid">
                                {SPACE_EMOJIS.map((emoji) => (
                                  <button
                                    key={emoji || 'none'}
                                    type="button"
                                    className={`emoji-btn${emoji ? '' : ' emoji-btn-none'}`}
                                    aria-pressed={selectedSpace.emoji === emoji}
                                    aria-label={emoji ? `Set Space badge to ${emoji}` : 'No Space badge'}
                                    onClick={() =>
                                      selectedSpace.emoji !== emoji &&
                                      spaceActions.updateSettings(
                                        selectedSpace.id,
                                        { emoji },
                                        emoji
                                          ? `Updated Space badge to ${emoji}.`
                                          : 'Cleared Space badge.',
                                      )
                                    }
                                  >
                                    {emoji || 'None'}
                                  </button>
                                ))}
                              </div>
                            </fieldset>

                            {/* Space Theme */}
                            <fieldset className="option-group">
                              <legend>Theme accent</legend>
                              <div className="option-list">
                                {THEME_OPTIONS.map((theme) => (
                                  <button
                                    key={theme.id}
                                    type="button"
                                    className="option-btn"
                                    aria-pressed={selectedSpace.theme === theme.id}
                                    onClick={() =>
                                      selectedSpace.theme !== theme.id &&
                                      spaceActions.updateSettings(
                                        selectedSpace.id,
                                        { theme: theme.id },
                                        `Space theme set to ${theme.label}.`,
                                      )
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

                            {/* Default Visibility */}
                            <fieldset className="option-group">
                              <legend>Default visibility for newly shared items</legend>
                              <div className="option-list">
                                {SPACE_VISIBILITY_OPTIONS.map((opt) => (
                                  <button
                                    key={opt.id}
                                    type="button"
                                    className="option-btn"
                                    aria-pressed={selectedSpace.defaultVisibility === opt.id}
                                    onClick={() =>
                                      selectedSpace.defaultVisibility !== opt.id &&
                                      spaceActions.updateSettings(
                                        selectedSpace.id,
                                        { defaultVisibility: opt.id },
                                        `Space default set to ${opt.label}.`,
                                      )
                                    }
                                  >
                                    <VisibilityIcon tone={opt.tone} /> {opt.label}
                                  </button>
                                ))}
                              </div>
                            </fieldset>

                            {/* Member Cap Stepper (2–20) */}
                            <div className="stepper-row">
                              <div>
                                <p id={`${baseId}-admin-cap`} className="switch-title">
                                  Member cap ({SPACE_MEMBER_CAP_MIN}–{SPACE_MEMBER_CAP_MAX})
                                </p>
                                <p className="switch-desc">
                                  Currently {effectiveMemberCount}{' '}
                                  {effectiveMemberCount === 1 ? 'member' : 'members'} in this Space.
                                </p>
                              </div>
                              <div
                                className="stepper-controls"
                                role="group"
                                aria-labelledby={`${baseId}-admin-cap`}
                              >
                                <button
                                  type="button"
                                  className="stepper-btn"
                                  disabled={selectedSpace.memberCap <= minAllowedCap}
                                  onClick={() => {
                                    const next = clampMemberCap(
                                      selectedSpace.memberCap - 1,
                                      minAllowedCap,
                                    )
                                    if (next !== selectedSpace.memberCap) {
                                      spaceActions.updateSettings(
                                        selectedSpace.id,
                                        { memberCap: next },
                                        `Member cap set to ${next}.`,
                                      )
                                    }
                                  }}
                                  aria-label="Decrease member cap"
                                >
                                  −
                                </button>
                                <output className="stepper-value" aria-live="polite">
                                  {selectedSpace.memberCap}
                                </output>
                                <button
                                  type="button"
                                  className="stepper-btn"
                                  disabled={selectedSpace.memberCap >= SPACE_MEMBER_CAP_MAX}
                                  onClick={() => {
                                    const next = clampMemberCap(
                                      selectedSpace.memberCap + 1,
                                      minAllowedCap,
                                    )
                                    if (next !== selectedSpace.memberCap) {
                                      spaceActions.updateSettings(
                                        selectedSpace.id,
                                        { memberCap: next },
                                        `Member cap set to ${next}.`,
                                      )
                                    }
                                  }}
                                  aria-label="Increase member cap"
                                >
                                  +
                                </button>
                              </div>
                            </div>

                            {/* Invite Code Rotation / Revocation */}
                            <div className="invite-admin-box">
                              <p className="switch-title">Invite code security</p>
                              <p className="switch-desc">
                                Refreshing generates a brand-new 6-character code and invalidates the old link. Revoking pauses all new joins.
                              </p>
                              <div className="two-col" style={{ marginTop: 'var(--space-2)' }}>
                                <button
                                  type="button"
                                  className="btn btn-secondary btn-sm"
                                  disabled={busyAction === 'refresh' || busyAction === 'revoke'}
                                  onClick={() => handleRotateCode(false)}
                                >
                                  <span aria-hidden="true">↻</span>{' '}
                                  {busyAction === 'refresh' ? 'Refreshing…' : 'Refresh Code'}
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-danger-outline btn-sm"
                                  disabled={
                                    selectedSpace.inviteRevoked ||
                                    busyAction === 'refresh' ||
                                    busyAction === 'revoke'
                                  }
                                  onClick={() => handleRotateCode(true)}
                                >
                                  {busyAction === 'revoke'
                                    ? 'Revoking…'
                                    : selectedSpace.inviteRevoked
                                      ? 'Code Revoked'
                                      : 'Revoke Code'}
                                </button>
                              </div>
                            </div>
                          </div>
                        )}
                      </section>
                    )}

                    {/* Accordion 3: Danger Zone (Visually Separated) */}
                    <section
                      className="accordion accordion-danger"
                      aria-labelledby={`${baseId}-acc-danger`}
                    >
                      <button
                        type="button"
                        id={`${baseId}-acc-danger`}
                        className="accordion-trigger"
                        aria-expanded={openSpaceAccordions.dangerZone}
                        aria-controls={`${baseId}-panel-danger`}
                        onClick={() => toggleSpaceAccordion('dangerZone')}
                      >
                        <div>
                          <p className="accordion-title">
                            {selectedSpace.isCreator ? 'Delete Space' : 'Leave Space'}
                          </p>
                          <p className="accordion-summary">
                            {selectedSpace.isCreator
                              ? 'Creator control · Permanently closes this shared Hub'
                              : 'Step out anytime · Your personal tasks stay in My Planner'}
                          </p>
                        </div>
                        <span className="qa-chevron" aria-hidden="true">
                          ▾
                        </span>
                      </button>

                      {openSpaceAccordions.dangerZone && (
                        <div id={`${baseId}-panel-danger`} className="accordion-panel">
                          <p className="switch-desc">
                            {selectedSpace.isCreator
                              ? `Deleting “${selectedSpace.name}” removes the shared Hub and invite code for everyone. Each member’s personal tasks remain safe and private in their own planner.`
                              : `Leaving “${selectedSpace.name}” unpublishes your shared blocks from this Hub. Everything in your personal planner stays intact.`}
                          </p>
                          <button
                            type="button"
                            className="btn btn-danger-outline btn-block"
                            onClick={() =>
                              setDangerModal({
                                kind: selectedSpace.isCreator ? 'delete' : 'leave',
                                space: selectedSpace,
                              })
                            }
                          >
                            {selectedSpace.isCreator
                              ? `Delete “${selectedSpace.name}”…`
                              : `Leave “${selectedSpace.name}”…`}
                          </button>
                        </div>
                      )}
                    </section>
                  </>
                )}
              </>
            )}
          </>
        )}

        <footer className="app-footer">
          {onOpenAbout ? (
            <button
              type="button"
              className="version-badge version-badge-btn"
              onClick={onOpenAbout}
              aria-label={`About, Install & Releases — Huddle version ${appVersion}`}
            >
              <span aria-hidden="true">●</span> About & Install · v{appVersion}
            </button>
          ) : (
            <span className="version-badge" aria-label={`Huddle version ${appVersion}`}>
              <span aria-hidden="true">●</span> Huddle v{appVersion}
            </span>
          )}
        </footer>
      </div>

      {createSheetOpen && (
        <CreateSpaceSheet
          user={user}
          isOnline={isOnline}
          onClose={() => setCreateSheetOpen(false)}
          onCreate={handleCreateSpace}
          onOpenAuth={(mode) => {
            setCreateSheetOpen(false)
            onOpenAuth?.(mode || 'signin')
          }}
        />
      )}

      {joinSheetOpen && (
        <JoinSpaceSheet
          user={user}
          isOnline={isOnline}
          onClose={() => setJoinSheetOpen(false)}
          onJoin={handleJoinSpace}
          onRequireAuth={handleRequireAuthForJoin}
        />
      )}

      {dangerModal && (
        <ConfirmDangerModal
          modal={dangerModal}
          busy={Boolean(busyAction)}
          onCancel={() => setDangerModal(null)}
          onConfirm={handleConfirmDanger}
        />
      )}
    </div>
  )
}

function ConfirmDangerModal({ modal, busy, onCancel, onConfirm }) {
  const titleId = useId()
  const cancelBtnRef = useRef(null)
  const overlayKey = 'space-danger-confirm'

  const requestClose = useBackToClose(true, onCancel, overlayKey)
  useOverlayBehavior(requestClose, cancelBtnRef, overlayKey)

  const { kind, space, member } = modal

  let heading = `Leave “${space.name}”?`
  let body =
    'Your shared blocks will stop appearing in this Space, while all of your tasks stay safe in My Planner.'
  let confirmLabel = busy ? 'Leaving…' : 'Leave Space'

  if (kind === 'delete') {
    heading = `Delete “${space.name}”?`
    body =
      'This permanently closes the Space and invalidates its invite code for all members. Personal tasks stay safe and private in each member’s planner.'
    confirmLabel = busy ? 'Deleting…' : 'Delete Space permanently'
  } else if (kind === 'remove_member' && member) {
    heading = `Remove ${member.displayName}?`
    body = `${member.displayName} will be removed from “${space.name}” and their shared blocks will no longer appear here.`
    confirmLabel = busy ? 'Removing…' : `Remove ${member.displayName}`
  }

  return (
    <div className="sheet-root">
      <div className="sheet-backdrop" onClick={requestClose} aria-hidden="true" />
      <section className="sheet" role="alertdialog" aria-modal="true" aria-labelledby={titleId}>
        <div className="sheet-handle" aria-hidden="true" />
        <header className="sheet-header">
          <h2 id={titleId} className="sheet-title">
            {heading}
          </h2>
          <button
            type="button"
            className="icon-btn"
            onClick={requestClose}
            aria-label="Cancel confirmation"
          >
            <CloseIcon />
          </button>
        </header>
        <p className="sheet-subtitle">{body}</p>
        <div className="sheet-stack">
          <button
            type="button"
            ref={cancelBtnRef}
            className="btn btn-secondary btn-block"
            onClick={requestClose}
            disabled={busy}
          >
            Keep as is
          </button>
          <button
            type="button"
            className="btn btn-danger-outline btn-block"
            onClick={onConfirm}
            disabled={busy}
          >
            {confirmLabel}
          </button>
        </div>
      </section>
    </div>
  )
}
