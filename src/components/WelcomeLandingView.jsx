import { useId, useRef, useState } from 'react'
import {
  BookIcon,
  BrandMarkIcon,
  CalendarIcon,
  CheckIcon,
  ClockIcon,
  CloseIcon,
  DownloadIcon,
  IosShareIcon,
  LockIcon,
  PinIcon,
  RepeatIcon,
  SparkIcon,
  UsersIcon,
  VisibilityIcon,
} from './Icons'
import { useBackToClose, useOverlayBehavior } from '../hooks/useBackToClose'
import { usePwaInstall } from '../hooks/usePwaInstall'
import { THEME_OPTIONS } from '../utils/profileModel'

const RELEASE_NOTES = [
  {
    version: '0.4',
    title: 'Offline Sync, Quiet Reminders & Desktop Layout',
    highlights:
      'IndexedDB offline mutation queue with Background Sync, opt-in Quiet Hours & anti-nag daily summary, duration calibration, and responsive desktop rail + 2-pane Today view.',
  },
  {
    version: '0.3',
    title: 'Schedule Scanner, Auto-Scheduler & Hub Timetable',
    highlights:
      'Format-agnostic timetable/poster scanner, conflict-free focus block auto-scheduler, typable 12-hour TimeInput, and side-by-side member capsule weekly grid.',
  },
  {
    version: '0.2',
    title: 'Shared Spaces & Common Time Finder',
    highlights:
      '6-character invite codes, single-record Push-to-Share (Private, Busy Only, Share Details) enforced by PostgreSQL RLS, Auto-Busy class sync, and instant free-slot finder.',
  },
  {
    version: '0.1',
    title: 'Zero-Ceremony Today & Offline Quick Add',
    highlights:
      'One Suggested Next Action anchored to an If–Then cue and 15m starter step, Endowed Progress subtask breakdown, 4 WCAG AA themes, and offline-first storage.',
  },
]

const PLATFORM_TABS = [
  { id: 'android', label: 'Android' },
  { id: 'ios', label: 'iOS Safari' },
  { id: 'desktop', label: 'Desktop' },
]

const PREVIEW_TABS = [
  { id: 'today', label: 'Today', Icon: SparkIcon },
  { id: 'planner', label: 'My Planner', Icon: CalendarIcon },
  { id: 'hub', label: 'Hub', Icon: UsersIcon },
]

/* ---------- Read-only sample data (never real user data) ---------- */

const SAMPLE_TASKS = [
  { id: 't1', title: 'Lab report draft', meta: 'Fri 5:00 PM · 45m', tone: 'private', label: 'Private' },
  { id: 't2', title: 'Gym session', meta: 'Today 6:00 PM · 60m', tone: 'busy', label: 'Busy Only' },
  { id: 't3', title: 'Thesis group sync', meta: 'Sat 10:00 AM · 30m', tone: 'details', label: 'Shared' },
]

const SAMPLE_WEEK = [
  { day: 'Sun', num: 7, dots: [] },
  { day: 'Mon', num: 8, dots: ['class', 'task'] },
  { day: 'Tue', num: 9, dots: ['class'] },
  { day: 'Wed', num: 10, dots: ['class', 'task'] },
  { day: 'Thu', num: 11, dots: ['class', 'task', 'shared'], selected: true },
  { day: 'Fri', num: 12, dots: ['task'] },
  { day: 'Sat', num: 13, dots: ['shared'] },
]

const SAMPLE_MEMBERS = [
  { id: 'you', name: 'You', initial: 'Y', lane: 0 },
  { id: 'a', name: 'Friend A', initial: 'A', lane: 1 },
  { id: 'b', name: 'Friend B', initial: 'B', lane: 2 },
]

// Rows are half-hour slots starting at 1:00 PM (row 1) through 5:00 PM (row 9 end line).
const SAMPLE_HUB_BLOCKS = [
  { id: 'h1', member: 0, start: 1, end: 4, label: 'LEC · CS 101', time: '1:00–2:30', kind: 'own' },
  { id: 'h2', member: 1, start: 2, end: 5, label: 'Busy (Class)', time: '1:30–3:00', kind: 'masked' },
  { id: 'h3', member: 2, start: 3, end: 6, label: 'Busy', time: '2:00–3:30', kind: 'masked' },
  { id: 'h4', member: 0, start: 7, end: 9, label: 'Group study', time: '4:00–5:00', kind: 'shared' },
  { id: 'h5', member: 1, start: 7, end: 9, label: 'Group study', time: '4:00–5:00', kind: 'shared' },
  { id: 'h6', member: 2, start: 7, end: 9, label: 'Group study', time: '4:00–5:00', kind: 'shared' },
]

const HUB_AXIS = [
  { row: 1, label: '1 PM' },
  { row: 3, label: '2 PM' },
  { row: 5, label: '3 PM' },
  { row: 7, label: '4 PM' },
]

function laneVars(lane) {
  return {
    '--cap-bg': `var(--lane-${lane}-bg)`,
    '--cap-fg': `var(--lane-${lane}-fg)`,
    '--cap-dot': `var(--lane-${lane}-dot)`,
  }
}

function prefersReducedMotion() {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

function readInitialTheme(propTheme) {
  if (propTheme && THEME_OPTIONS.some((t) => t.id === propTheme)) return propTheme
  if (typeof document !== 'undefined') {
    const attr = document.documentElement.dataset.theme
    if (attr && THEME_OPTIONS.some((t) => t.id === attr)) return attr
  }
  return 'sage'
}

/* ---------- Compact theme switcher pill ---------- */

function ThemeDotsPill({ activeTheme, onSelectTheme }) {
  return (
    <div className="wl-theme-pill" role="group" aria-label="Color theme">
      {THEME_OPTIONS.map((opt) => {
        const active = activeTheme === opt.id
        return (
          <button
            key={opt.id}
            type="button"
            className={`wl-theme-dot-btn${active ? ' is-active' : ''}`}
            aria-pressed={active}
            aria-label={`${opt.label} theme`}
            title={opt.label}
            onClick={() => onSelectTheme(opt.id)}
          >
            <span
              className="wl-theme-dot"
              style={{ backgroundColor: opt.swatch }}
              aria-hidden="true"
            />
          </button>
        )
      })}
    </div>
  )
}

/* ---------- Read-only sample screens ---------- */

function PreviewToday() {
  return (
    <div className="peek-screen">
      <div className="peek-screen-head">
        <div>
          <p className="peek-date">Thursday · Week 9</p>
          <p className="peek-title">Today</p>
        </div>
        <span className="peek-chip">
          <ClockIcon /> 2h 10m of ~4h planned
        </span>
      </div>

      <article className="peek-card peek-card-suggested">
        <p className="peek-eyebrow">Suggested next</p>
        <p className="peek-card-title">Review CS 101 notes</p>
        <div className="peek-badge-row">
          <span className="peek-anchor">
            <ClockIcon /> After last class
          </span>
          <span className="peek-badge">25m starter step</span>
        </div>
        <p className="peek-intention">
          If I finish CS 101 Lecture at 2:30 PM, then I’ll open my notes and skim the first two slides.
        </p>
        <div className="peek-actions" aria-hidden="true">
          <span className="peek-btn peek-btn-primary">Start 15m</span>
          <span className="peek-btn">Done</span>
          <span className="peek-btn">Move</span>
        </div>
      </article>

      <p className="peek-section-label">Also today</p>
      <ul className="peek-task-list">
        {SAMPLE_TASKS.map((task) => (
          <li key={task.id} className="peek-task">
            <span className="peek-task-check" aria-hidden="true" />
            <span className="peek-task-copy">
              <span className="peek-task-title">{task.title}</span>
              <span className="peek-task-meta">{task.meta}</span>
            </span>
            <span className={`peek-vis peek-vis-${task.tone}`}>
              <VisibilityIcon tone={task.tone} /> {task.label}
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}

function PreviewPlanner() {
  return (
    <div className="peek-screen">
      <div className="peek-screen-head">
        <div>
          <p className="peek-date">Personal planner</p>
          <p className="peek-title">My Planner</p>
        </div>
        <span className="peek-chip">
          <CalendarIcon /> Week · Dec 7–13
        </span>
      </div>

      <div className="peek-week" role="list" aria-label="Sample week">
        {SAMPLE_WEEK.map((day) => (
          <div
            key={day.day}
            role="listitem"
            className={`peek-day${day.selected ? ' is-selected' : ''}`}
            aria-label={`${day.day} ${day.num}${day.selected ? ', selected' : ''}`}
          >
            <span className="peek-day-name">{day.day}</span>
            <span className="peek-day-num">{day.num}</span>
            <span className="peek-dot-row" aria-hidden="true">
              {day.dots.map((dot) => (
                <span key={dot} className={`peek-dot peek-dot-${dot}`} />
              ))}
            </span>
          </div>
        ))}
      </div>

      <div className="peek-legend" aria-hidden="true">
        <span>
          <span className="peek-dot peek-dot-class" /> Class
        </span>
        <span>
          <span className="peek-dot peek-dot-task" /> Task
        </span>
        <span>
          <span className="peek-dot peek-dot-shared" /> Shared event
        </span>
      </div>

      <div className="peek-split">
        <article className="peek-card peek-class-block">
          <span className="peek-class-badge">
            <RepeatIcon /> Weekly class
          </span>
          <p className="peek-class-time">1:00–2:30 PM</p>
          <p className="peek-class-title">CS 101 Lecture</p>
          <p className="peek-class-meta">Rm 204 · Shown as Busy in Hub</p>
        </article>

        <article className="peek-card">
          <p className="peek-card-head">
            <BookIcon /> CS 101 · Problem Set 3
          </p>
          <div className="peek-progress-row">
            <span>1 of 3 steps</span>
            <span className="peek-progress" aria-hidden="true">
              <span />
            </span>
          </div>
          <ul className="peek-checklist">
            <li className="peek-check-item is-done">
              <span className="peek-check-box" aria-hidden="true">
                <CheckIcon />
              </span>
              <span className="peek-check-text">Plan captured</span>
              <span className="peek-check-origin">Starter</span>
            </li>
            <li className="peek-check-item">
              <span className="peek-check-box" aria-hidden="true" />
              <span className="peek-check-text">Skim lecture slides</span>
            </li>
            <li className="peek-check-item">
              <span className="peek-check-box" aria-hidden="true" />
              <span className="peek-check-text">Solve items 1–4</span>
            </li>
          </ul>
        </article>
      </div>
    </div>
  )
}

function PreviewHub() {
  return (
    <div className="peek-screen">
      <div className="peek-screen-head">
        <div>
          <p className="peek-date">Hub · 3 members</p>
          <p className="peek-title">CS 101 Study Squad</p>
        </div>
      </div>

      <div className="peek-member-strip">
        {SAMPLE_MEMBERS.map((member) => (
          <span key={member.id} className="peek-member" style={laneVars(member.lane)}>
            <span className="peek-member-avatar" aria-hidden="true">
              {member.initial}
            </span>
            {member.name}
          </span>
        ))}
      </div>

      <p className="peek-pinned">
        <PinIcon /> Pinned · Group study · Thu 4:00 PM
      </p>

      <div className="peek-grid-wrap">
        <div className="peek-grid-head" aria-hidden="true">
          <span>Thu</span>
          {SAMPLE_MEMBERS.map((member) => (
            <span key={member.id}>{member.name}</span>
          ))}
        </div>
        <div className="peek-grid" role="list" aria-label="Sample Thursday timetable, 1 PM to 5 PM">
          {HUB_AXIS.map((tick) => (
            <span
              key={tick.label}
              className="peek-axis"
              style={{ gridRow: `${tick.row} / span 2` }}
              aria-hidden="true"
            >
              {tick.label}
            </span>
          ))}
          {SAMPLE_HUB_BLOCKS.map((block) => {
            const member = SAMPLE_MEMBERS[block.member]
            return (
              <div
                key={block.id}
                role="listitem"
                className={`peek-capsule peek-capsule-${block.kind}`}
                style={{
                  ...laneVars(member.lane),
                  gridColumn: block.member + 2,
                  gridRow: `${block.start} / ${block.end}`,
                }}
                aria-label={`${member.name}: ${block.label}, ${block.time} PM`}
              >
                <span className="peek-capsule-label">{block.label}</span>
                <span className="peek-capsule-time">{block.time}</span>
              </div>
            )
          })}
        </div>
      </div>

      <div className="peek-hub-foot">
        <span className="peek-common-pill">
          <SparkIcon /> Find a Common Time
        </span>
        <span className="peek-privacy-note">
          <LockIcon /> Friends see “Busy” — never titles or rooms.
        </span>
      </div>
    </div>
  )
}

/* ---------- Main view ---------- */

/**
 * Public Landing, Device-Aware PWA Install Guide & Releases View (WBS 3.5.2).
 * - `isModal === false`: unauthenticated first-visit landing page (never interrupts returning signed-in users).
 * - `isModal === true`: `popstate`-hooked About / Install / Releases dialog reachable anytime from Settings or footer.
 * - Uses low-glare tinted surfaces derived from `tokens.css` plus a live theme switcher pill (`Sage`, `Slate`, `Sand`, `Night`).
 */
export default function WelcomeLandingView({
  isModal = false,
  user = null,
  appVersion = '0.4.3',
  canUseCloud = true,
  theme = null,
  onThemeChange,
  onGetStarted,
  onSignIn,
  onContinueOffline,
  onClose,
  onShowToast,
}) {
  const { canPromptInstall, isInstalled, platform, triggerInstallPrompt } = usePwaInstall()
  const [installTab, setInstallTab] = useState(() => platform || 'android')
  const [installing, setInstalling] = useState(false)
  const [previewTab, setPreviewTab] = useState('today')
  const [localTheme, setLocalTheme] = useState(() => readInitialTheme(theme))
  const activeTheme =
    theme && THEME_OPTIONS.some((t) => t.id === theme) ? theme : localTheme

  const titleId = useId()
  const previewPanelId = useId()
  const primaryBtnRef = useRef(null)
  const heroRef = useRef(null)
  const installRef = useRef(null)
  const privacyRef = useRef(null)
  const releasesRef = useRef(null)

  const overlayKey = 'welcome-about-guide'
  const requestClose = useBackToClose(isModal, onClose, overlayKey)
  useOverlayBehavior(requestClose, primaryBtnRef, overlayKey, isModal)

  const handleSelectTheme = (nextTheme) => {
    setLocalTheme(nextTheme)
    if (typeof document !== 'undefined') {
      document.documentElement.dataset.theme = nextTheme
      const themeColor = getComputedStyle(document.documentElement)
        .getPropertyValue('--theme-color')
        .trim()
      document
        .querySelector('meta[name="theme-color"]')
        ?.setAttribute('content', themeColor || '#2e6f40')
    }
    onThemeChange?.(nextTheme)
  }

  const scrollToSection = (ref) => {
    ref.current?.scrollIntoView({
      behavior: prefersReducedMotion() ? 'auto' : 'smooth',
      block: 'start',
    })
  }

  const handlePromptInstall = async () => {
    if (!canPromptInstall || installing) return
    setInstalling(true)
    try {
      const result = await triggerInstallPrompt()
      if (result.outcome === 'accepted') {
        onShowToast?.('Huddle installed — open it anytime from your home screen.')
      }
    } finally {
      setInstalling(false)
    }
  }

  const handleTopInstall = () => {
    if (canPromptInstall) {
      handlePromptInstall()
      return
    }
    setInstallTab(platform || 'android')
    scrollToSection(installRef)
  }

  const handleGetStarted = () => {
    if (isModal) onClose?.()
    onGetStarted?.()
  }

  const handleSignIn = () => {
    if (isModal) onClose?.()
    onSignIn?.()
  }

  const handleContinueOffline = () => {
    if (isModal) {
      requestClose()
    } else {
      onContinueOffline?.()
    }
  }

  const detectedPlatformLabel =
    platform === 'ios' ? 'iOS' : platform === 'android' ? 'Android' : 'Desktop'

  const activePreview = PREVIEW_TABS.find((tab) => tab.id === previewTab) ?? PREVIEW_TABS[0]

  const content = (
    <>
      {/* 2. Balanced Centered Editorial Hero */}
      <section ref={heroRef} className="wl-hero wl-anchor" aria-labelledby={titleId}>
        <span className="wl-pill-tag">
          <LockIcon /> Private-by-Default Planning for Students & Friends
        </span>
        <h1 id={titleId} className="wl-headline">
          Personal calm planning + private-by-default group schedules.
        </h1>
        <p className="wl-subtitle">
          Plan classes, deadlines, and 15-minute starter steps in <strong>My Planner</strong>, then find
          group free time in <strong>Hub</strong> — with zero spying and full offline resilience.
        </p>

        {user ? (
          <div className="wl-cta-row">
            <span className="badge badge-confirmed">
              <CheckIcon /> Signed in as {user.email}
            </span>
          </div>
        ) : (
          <div className="wl-cta-row">
            {canUseCloud && (
              <button
                ref={!isModal ? primaryBtnRef : undefined}
                type="button"
                className="btn btn-primary wl-cta-btn"
                onClick={handleGetStarted}
              >
                Sign in / Get started
              </button>
            )}
            <button
              type="button"
              className={`btn ${canUseCloud ? 'btn-secondary' : 'btn-primary'} wl-cta-btn`}
              onClick={handleContinueOffline}
            >
              Continue offline
            </button>
          </div>
        )}
        <p className="wl-micro-note">
          Free forever · No app store required · Syncs when you’re ready
        </p>
      </section>

      {/* 3. Interactive "Peek Inside Huddle" Preview */}
      <section className="wl-section wl-section-peek" aria-labelledby={`${titleId}-peek`}>
        <div className="wl-section-head">
          <p className="wl-eyebrow">Peek inside Huddle</p>
          <h2 id={`${titleId}-peek`} className="wl-section-title">
            See what your week looks like
          </h2>
          <p className="wl-section-lead">
            Tap through sample screens. Everything here is read-only example data.
          </p>
        </div>

        <div className="segmented segmented-3 peek-tabs" role="tablist" aria-label="Sample screens">
          {PREVIEW_TABS.map((tab) => {
            const TabIcon = tab.Icon
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                className="segmented-btn"
                aria-selected={previewTab === tab.id}
                aria-controls={previewPanelId}
                onClick={() => setPreviewTab(tab.id)}
              >
                <TabIcon /> {tab.label}
              </button>
            )
          })}
        </div>

        <div className="peek-frame">
          <div className="peek-windowbar" aria-hidden="true">
            <span className="peek-window-dots">
              <span />
              <span />
              <span />
            </span>
            <span className="peek-url">huddle.app · {activePreview.label}</span>
            <span className="peek-sample-tag">Sample</span>
          </div>

          <div className="peek-body">
            <div className="peek-rail" aria-hidden="true">
              <span className="peek-rail-brand">
                <BrandMarkIcon /> Huddle
              </span>
              <span className="peek-rail-add">+ Add</span>
              {PREVIEW_TABS.map((tab) => {
                const RailIcon = tab.Icon
                return (
                  <span
                    key={tab.id}
                    className={`peek-rail-item${previewTab === tab.id ? ' is-active' : ''}`}
                  >
                    <RailIcon /> {tab.label}
                  </span>
                )
              })}
            </div>

            <div
              id={previewPanelId}
              role="tabpanel"
              aria-label={`Sample ${activePreview.label} screen`}
              className="peek-panel"
              key={previewTab}
            >
              {previewTab === 'today' && <PreviewToday />}
              {previewTab === 'planner' && <PreviewPlanner />}
              {previewTab === 'hub' && <PreviewHub />}
            </div>
          </div>
        </div>
      </section>

      {/* 4. Feature Cards with Mini Visual Strips */}
      <section className="wl-section" aria-labelledby={`${titleId}-features`}>
        <div className="wl-section-head">
          <p className="wl-eyebrow">How it helps</p>
          <h2 id={`${titleId}-features`} className="wl-section-title">
            Less planning friction, more calm
          </h2>
        </div>

        <div className="wl-features">
          <article className="wl-feature-card">
            <div className="wl-feature-visual" aria-hidden="true">
              <div className="wl-mini-input">
                <span>Lab report due Fri 5pm</span>
                <span className="wl-mini-send" />
              </div>
              <div className="wl-mini-chip-row">
                <span className="wl-mini-chip">
                  <CalendarIcon /> Fri · 5:00 PM
                </span>
                <span className="wl-mini-chip wl-mini-chip-muted">45m</span>
              </div>
            </div>
            <div className="wl-feature-copy">
              <h3 className="wl-feature-title">
                <SparkIcon /> Quick Add & Smart Paste
              </h3>
              <p className="wl-feature-body">
                Type just a title — dates are picked up offline. Paste announcements or scan screenshots to
                extract a reviewable plan.
              </p>
            </div>
          </article>

          <article className="wl-feature-card">
            <div className="wl-feature-visual" aria-hidden="true">
              <div className="wl-mini-bars">
                <span className="wl-mini-bar wl-mini-bar-class">
                  <span>CS 101 Lecture</span>
                  <span>1:00</span>
                </span>
                <span className="wl-mini-bar wl-mini-bar-focus">
                  <span>Focus · 25m</span>
                  <span>2:40</span>
                </span>
                <span className="wl-mini-bar wl-mini-bar-break">
                  <span>Breather</span>
                  <span>3:05</span>
                </span>
              </div>
            </div>
            <div className="wl-feature-copy">
              <h3 className="wl-feature-title">
                <ClockIcon /> Conflict-Free Auto-Scheduler
              </h3>
              <p className="wl-feature-body">
                Fits short focus blocks around classes and sleep, with gentle workload guardrails and a
                5-second Undo.
              </p>
            </div>
          </article>

          <article className="wl-feature-card">
            <div className="wl-feature-visual" aria-hidden="true">
              <div className="wl-mini-compare">
                <span className="wl-mini-compare-label">You see</span>
                <span className="peek-vis peek-vis-private">
                  <LockIcon /> CS 101 Lecture
                </span>
                <span className="wl-mini-compare-label">Friends see</span>
                <span className="peek-vis peek-vis-busy">
                  <ClockIcon /> Busy
                </span>
                <span className="wl-mini-compare-label">Group event</span>
                <span className="peek-vis peek-vis-details">
                  <UsersIcon /> Shared · Study
                </span>
              </div>
            </div>
            <div className="wl-feature-copy">
              <h3 className="wl-feature-title">
                <LockIcon /> Zero-Spying Shared Spaces
              </h3>
              <p className="wl-feature-body">
                Everything starts Private. Share anonymous Busy blocks or group events — personal titles
                never leave your planner.
              </p>
            </div>
          </article>
        </div>
      </section>

      {/* 5. Device-Aware Install Card (2-col on desktop) */}
      <section
        ref={installRef}
        className="wl-install-card wl-anchor"
        aria-labelledby={`${titleId}-install`}
      >
        <div className="wl-install-left">
          <p className="wl-eyebrow wl-eyebrow-left">Install Huddle</p>
          <h2 id={`${titleId}-install`} className="wl-install-title">
            Add Huddle to your home screen or desktop
          </h2>

          {isInstalled ? (
            <div className="wl-installed-note" role="status">
              <CheckIcon />
              <span>Installed on this device — your planner is cached for offline use.</span>
            </div>
          ) : canPromptInstall ? (
            <button
              type="button"
              className="btn btn-primary wl-install-btn"
              onClick={handlePromptInstall}
              disabled={installing}
            >
              <DownloadIcon /> {installing ? 'Opening install prompt…' : 'Install Huddle App'}
            </button>
          ) : (
            <span className="badge wl-detected-badge">Detected: {detectedPlatformLabel}</span>
          )}

          <p className="wl-install-note">
            Huddle is a fast, offline-ready Progressive Web App. It updates itself over HTTPS — no app store
            and no <code>.apk</code> downloads.
          </p>
        </div>

        <div className="wl-install-right">
          <div className="segmented segmented-3" role="tablist" aria-label="Install steps by device">
            {PLATFORM_TABS.map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                className="segmented-btn"
                aria-selected={installTab === tab.id}
                onClick={() => setInstallTab(tab.id)}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {installTab === 'android' && (
            <>
              <ol className="wl-steps">
                <li>
                  Open Huddle in <strong>Chrome</strong> (or Edge / Brave).
                </li>
                <li>
                  Tap <strong>Install Huddle App</strong>, or open the menu (<strong>⋮</strong>) and choose{' '}
                  <strong>Install app</strong> / <strong>Add to Home screen</strong>.
                </li>
                <li>Launch Huddle from your home screen — Back gestures and offline mode work natively.</li>
              </ol>
              <p className="wl-tip">
                <strong>Tip:</strong> If opened from Messenger/Facebook, tap ⋮ → Open in Chrome first.
              </p>
            </>
          )}

          {installTab === 'ios' && (
            <ol className="wl-steps">
              <li>
                Open Huddle in <strong>Safari</strong> on iPhone or iPad.
              </li>
              <li>
                Tap <strong>Share</strong> <IosShareIcon /> in Safari’s toolbar.
              </li>
              <li>
                Choose <strong>Add to Home Screen</strong>, then tap <strong>Add</strong>.
              </li>
            </ol>
          )}

          {installTab === 'desktop' && (
            <ol className="wl-steps">
              <li>
                In <strong>Chrome</strong> or <strong>Edge</strong>, click <strong>Install Huddle App</strong>{' '}
                or the install icon in the address bar.
              </li>
              <li>
                In <strong>Safari on macOS</strong>, choose <strong>File → Add to Dock</strong>.
              </li>
              <li>
                Press <kbd className="wl-kbd">Q</kbd> for Quick Add and <kbd className="wl-kbd">Esc</kbd> to
                close dialogs.
              </li>
            </ol>
          )}
        </div>
      </section>

      {/* 6. Privacy Pledge + Releases */}
      <div className="wl-info-grid">
        <section
          ref={privacyRef}
          className="wl-info-card wl-anchor"
          aria-labelledby={`${titleId}-privacy`}
        >
          <p className="wl-eyebrow wl-eyebrow-left">Privacy pledge</p>
          <h2 id={`${titleId}-privacy`} className="wl-info-title">
            Your plans stay yours
          </h2>
          <ul className="wl-pledge-list">
            <li className="wl-pledge-item">
              <span className="wl-pledge-icon" aria-hidden="true">
                <LockIcon />
              </span>
              <span>Every task starts Private. You choose what to share, one item at a time.</span>
            </li>
            <li className="wl-pledge-item">
              <span className="wl-pledge-icon" aria-hidden="true">
                <ClockIcon />
              </span>
              <span>Busy Only blocks hide titles, courses, and notes — enforced in the database, not just the app.</span>
            </li>
            <li className="wl-pledge-item">
              <span className="wl-pledge-icon" aria-hidden="true">
                <UsersIcon />
              </span>
              <span>Space Admins never see your private items or pasted messages.</span>
            </li>
          </ul>
        </section>

        <section
          ref={releasesRef}
          className="wl-info-card wl-anchor"
          aria-labelledby={`${titleId}-releases`}
        >
          <div className="wl-info-head">
            <div>
              <p className="wl-eyebrow wl-eyebrow-left">Releases & changelog</p>
              <h2 id={`${titleId}-releases`} className="wl-info-title">
                Current build · v{appVersion}
              </h2>
            </div>
            <span className="badge badge-confirmed">
              <CheckIcon /> PWA auto-update
            </span>
          </div>
          <ul className="wl-release-list">
            {RELEASE_NOTES.map((rel, index) => (
              <li key={rel.version} className="wl-release-item">
                <div className="wl-release-head">
                  <span className="badge">v{index === 0 ? appVersion : rel.version}</span>
                  <span className="wl-release-title">{rel.title}</span>
                </div>
                <p className="wl-release-body">{rel.highlights}</p>
              </li>
            ))}
          </ul>
        </section>
      </div>

      {/* Compact Footer */}
      <footer className="wl-footer">
        <p className="wl-footer-build">
          <span className="wl-footer-brand">
            <BrandMarkIcon /> Huddle
          </span>
          <span>v{appVersion}</span>
          <span aria-hidden="true">·</span>
          <span>PWA auto-update</span>
        </p>
        <nav className="wl-footer-links" aria-label="Landing page sections">
          <button type="button" className="wl-footer-link" onClick={() => scrollToSection(heroRef)}>
            About
          </button>
          <button type="button" className="wl-footer-link" onClick={() => scrollToSection(privacyRef)}>
            Privacy Pledge
          </button>
          <button type="button" className="wl-footer-link" onClick={() => scrollToSection(installRef)}>
            Install Guide
          </button>
          <button type="button" className="wl-footer-link" onClick={() => scrollToSection(releasesRef)}>
            Releases / Changelog
          </button>
        </nav>
      </footer>
    </>
  )

  if (isModal) {
    return (
      <div className="sheet-root">
        <div className="sheet-backdrop" onClick={requestClose} aria-hidden="true" />
        <section
          className="sheet sheet-wide welcome-modal-sheet"
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
        >
          <div className="sheet-handle" aria-hidden="true" />
          <header className="wl-modal-head">
            <span className="wl-brand">
              <span className="wl-brand-mark" aria-hidden="true">
                <BrandMarkIcon />
              </span>
              <span className="wl-brand-name">Huddle</span>
              <span className="wl-version">v{appVersion}</span>
            </span>
            <div className="wl-modal-head-actions">
              <ThemeDotsPill activeTheme={activeTheme} onSelectTheme={handleSelectTheme} />
              <button
                ref={primaryBtnRef}
                type="button"
                className="icon-btn close-with-kbd"
                onClick={requestClose}
                aria-label="Close About and Install guide"
                title="Close (Esc)"
              >
                <kbd className="kbd-hint" aria-hidden="true">
                  Esc
                </kbd>
                <CloseIcon />
              </button>
            </div>
          </header>
          <div className="welcome-main wl-modal-body">{content}</div>
        </section>
      </div>
    )
  }

  return (
    <div className="welcome-shell">
      {/* 1. Clean Sticky Top Bar */}
      <header className="wl-topbar">
        <div className="wl-topbar-inner">
          <span className="wl-brand">
            <span className="wl-brand-mark" aria-hidden="true">
              <BrandMarkIcon />
            </span>
            <span className="wl-brand-name">Huddle</span>
            <span className="wl-version">v{appVersion}</span>
          </span>

          <div className="wl-topbar-actions">
            <ThemeDotsPill activeTheme={activeTheme} onSelectTheme={handleSelectTheme} />
            {isInstalled ? (
              <span className="badge badge-confirmed wl-topbar-installed">
                <CheckIcon /> <span className="wl-label-full">Installed</span>
              </span>
            ) : (
              <button
                type="button"
                className="btn btn-secondary wl-topbar-btn"
                onClick={handleTopInstall}
                aria-label="Install Huddle App"
              >
                <DownloadIcon />
                <span className="wl-label-short">Install</span>
                <span className="wl-label-full">Install App</span>
              </button>
            )}
            {canUseCloud && (
              <button
                type="button"
                className="btn btn-primary wl-topbar-btn"
                onClick={handleSignIn}
                aria-label="Sign in or get started"
              >
                <span className="wl-label-short">Sign in</span>
                <span className="wl-label-full">Sign in / Get started</span>
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="welcome-main" id="main">
        {content}
      </main>
    </div>
  )
}
