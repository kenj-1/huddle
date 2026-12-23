import { useId, useMemo, useRef, useState } from 'react'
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

const DEVICE_TABS = [
  { id: 'desktop', label: 'Desktop' },
  { id: 'android', label: 'Android' },
  { id: 'iphone', label: 'iPhone' },
]

/* ---------- Deterministic parallax starfield generator (Night theme only) ---------- */

function generateStarShadows(count, seed, maxSize = 2000, color = '#FFF') {
  let s = seed >>> 0
  const nextRand = () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
  const shadows = []
  for (let i = 0; i < count; i += 1) {
    const x = Math.floor(nextRand() * maxSize)
    const y = Math.floor(nextRand() * maxSize)
    shadows.push(`${x}px ${y}px ${color}`)
  }
  return shadows.join(', ')
}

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

function defaultDeviceFor(platform) {
  if (platform === 'ios') return 'iphone'
  if (platform === 'android') return 'android'
  return 'desktop'
}

/* ---------- Compact theme switcher pill & GitHub mark ---------- */

function GitHubIcon() {
  return (
    <svg
      className="ui-icon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.85"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M15 22v-4a4.8 4.8 0 0 0-1-3.5c3 0 6-2 6-5.5.08-1.25-.27-2.48-1-3.5.28-1.15.28-2.35 0-3.5 0 0-1 0-3 1.5-2.64-.5-5.36-.5-8 0C6 2 5 2 5 2c-.3 1.15-.3 2.35 0 3.5A5.4 5.4 0 0 0 4 9c0 3.5 3 5.5 6 5.5-.39.49-.68 1.05-.85 1.65-.17.6-.22 1.23-.15 1.85v4" />
      <path d="M9 18c-4.51 2-5-2-7-2" />
    </svg>
  )
}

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
 * - Features a deterministic parallax starfield on `data-theme="night"`, scalable Desktop/Android/iPhone
 *   interactive previews, compact Privacy Pledge strip, collapsible changelog, and theme-matched `.btn-bubble` CTAs.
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
  const [deviceMode, setDeviceMode] = useState(() => defaultDeviceFor(platform))
  const [changelogOpen, setChangelogOpen] = useState(false)
  const [localTheme, setLocalTheme] = useState(() => readInitialTheme(theme))
  const activeTheme =
    theme && THEME_OPTIONS.some((t) => t.id === theme) ? theme : localTheme

  // Deterministic star coordinates (no giant static CSS blocks).
  const starLayers = useMemo(
    () => ({
      s1: generateStarShadows(220, 101, 2000, 'rgba(232, 240, 235, 0.85)'),
      s2: generateStarShadows(100, 202, 2000, 'rgba(195, 224, 205, 0.72)'),
      s3: generateStarShadows(45, 303, 2000, 'rgba(168, 220, 182, 0.65)'),
    }),
    [],
  )

  const titleId = useId()
  const previewPanelId = useId()
  const changelogId = useId()
  const primaryBtnRef = useRef(null)
  const heroRef = useRef(null)
  const installRef = useRef(null)
  const privacyRef = useRef(null)
  const footerRef = useRef(null)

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

  const handleOpenChangelogFromFooter = () => {
    setChangelogOpen(true)
    scrollToSection(footerRef)
  }

  const detectedPlatformLabel =
    platform === 'ios' ? 'iOS' : platform === 'android' ? 'Android' : 'Desktop'

  const activePreview = PREVIEW_TABS.find((tab) => tab.id === previewTab) ?? PREVIEW_TABS[0]

  const renderSampleScreen = () => {
    if (previewTab === 'planner') return <PreviewPlanner />
    if (previewTab === 'hub') return <PreviewHub />
    return <PreviewToday />
  }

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
                className="btn btn-primary btn-bubble wl-cta-btn"
                onClick={handleGetStarted}
              >
                Sign in / Get started
              </button>
            )}
            <button
              type="button"
              className={`btn ${canUseCloud ? 'btn-secondary' : 'btn-primary btn-bubble'} wl-cta-btn`}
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

      {/* 3. Interactive "See what your week looks like" Preview with Device Toggle */}
      <section className="wl-section wl-section-peek" aria-labelledby={`${titleId}-peek`}>
        <div className="wl-section-head">
          <p className="wl-eyebrow">Peek inside Huddle</p>
          <h2 id={`${titleId}-peek`} className="wl-section-title">
            See what your week looks like
          </h2>
          <p className="wl-section-lead">
            Switch screens or preview on Desktop, Android, and iPhone. Read-only sample data.
          </p>
        </div>

        <div className="peek-controls">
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

          <div className="segmented segmented-3 peek-device-tabs" role="group" aria-label="Preview device">
            {DEVICE_TABS.map((dev) => (
              <button
                key={dev.id}
                type="button"
                className="segmented-btn"
                aria-pressed={deviceMode === dev.id}
                onClick={() => setDeviceMode(dev.id)}
              >
                {dev.label}
              </button>
            ))}
          </div>
        </div>

        {deviceMode === 'desktop' ? (
          <div className="peek-frame" key="frame-desktop">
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
                aria-label={`Sample ${activePreview.label} screen on Desktop`}
                className="peek-panel"
                key={`desktop-${previewTab}`}
              >
                {renderSampleScreen()}
              </div>
            </div>
          </div>
        ) : (
          <div className={`peek-phone-bezel is-${deviceMode}`} key={`frame-${deviceMode}`}>
            {deviceMode === 'iphone' ? (
              <div className="peek-phone-notch-row" aria-hidden="true">
                <span className="peek-phone-time">9:41</span>
                <span className="peek-dynamic-island" />
                <span className="peek-phone-signal">5G</span>
              </div>
            ) : (
              <div className="peek-phone-notch-row" aria-hidden="true">
                <span className="peek-phone-time">9:41</span>
                <span className="peek-punch-hole" />
                <span className="peek-phone-signal">LTE</span>
              </div>
            )}

            <div
              id={previewPanelId}
              role="tabpanel"
              aria-label={`Sample ${activePreview.label} screen on ${deviceMode === 'iphone' ? 'iPhone' : 'Android'}`}
              className="peek-phone-screen"
              key={`${deviceMode}-${previewTab}`}
            >
              {renderSampleScreen()}
            </div>

            <div className="peek-phone-bottom-nav" aria-label="Sample mobile navigation">
              {PREVIEW_TABS.map((tab) => {
                const NavIcon = tab.Icon
                return (
                  <button
                    key={tab.id}
                    type="button"
                    className={`peek-phone-nav-btn${previewTab === tab.id ? ' is-active' : ''}`}
                    onClick={() => setPreviewTab(tab.id)}
                  >
                    <NavIcon />
                    <span>{tab.label}</span>
                  </button>
                )
              })}
              <span className="peek-phone-nav-add" aria-hidden="true">
                <span className="peek-phone-add-pill">+</span>
                <span>Add</span>
              </span>
            </div>

            <div className="peek-gesture-wrap" aria-hidden="true">
              <span className={deviceMode === 'iphone' ? 'peek-home-indicator' : 'peek-gesture-pill'} />
            </div>
          </div>
        )}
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

      {/* 5. Device-Aware Install Card (2-Column Split on Desktop) */}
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
              <span>Installed on this device — cached for offline use.</span>
            </div>
          ) : canPromptInstall ? (
            <button
              type="button"
              className="btn btn-primary btn-bubble wl-install-btn"
              onClick={handlePromptInstall}
              disabled={installing}
            >
              <DownloadIcon /> {installing ? 'Opening install prompt…' : 'Install Huddle App'}
            </button>
          ) : (
            <span className="badge wl-detected-badge">Detected: {detectedPlatformLabel}</span>
          )}

          <p className="wl-install-note">
            Fast, offline-ready Progressive Web App that updates over HTTPS — no app store and no{' '}
            <code>.apk</code> downloads.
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
                <li>Launch from your home screen — Back gestures and offline mode work natively.</li>
              </ol>
              <p className="wl-tip">
                <strong>Tip:</strong> Opened from Messenger/Facebook? Tap ⋮ → Open in Chrome first, then
                Install app.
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
                Tap <strong>Add to Home Screen</strong>, then tap <strong>Add</strong>.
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

      {/* 6. Compact Inline Privacy Pledge Row */}
      <section ref={privacyRef} className="wl-pledge-strip wl-anchor" aria-label="Privacy pledge">
        <div className="wl-pledge-inline-item">
          <LockIcon />
          <span>Every task starts Private by default.</span>
        </div>
        <div className="wl-pledge-inline-item">
          <ClockIcon />
          <span>Busy Only hides titles & rooms via RLS.</span>
        </div>
        <div className="wl-pledge-inline-item">
          <UsersIcon />
          <span>Admins never see your private items.</span>
        </div>
      </section>

      {/* 7. Editorial Creator Masthead (Colophon) */}
      <section
        className="wl-masthead"
        aria-labelledby={`${titleId}-masthead`}
      >
        <div className="wl-masthead-main">
          <span className="wl-masthead-monogram" aria-hidden="true">
            DKB
          </span>
          <div className="wl-masthead-copy">
            <p className="wl-masthead-eyebrow">Designed & Built By</p>
            <div className="wl-masthead-identity">
              <h2 id={`${titleId}-masthead`} className="wl-masthead-name">
                Dirk Kenji Balili
              </h2>
              <span className="wl-masthead-role">Lead Developer · Product & UI</span>
            </div>
            <p className="wl-masthead-note">
              Built calm and free for students & friend groups — private by default, zero ads.
            </p>
          </div>
        </div>

        <div className="wl-masthead-pills">
          <a
            href="https://github.com/kenj-1/huddle"
            target="_blank"
            rel="noopener noreferrer"
            className="wl-masthead-pill wl-masthead-link"
          >
            <GitHubIcon />
            <span>GitHub (kenj-1/huddle)</span>
          </a>
          <span className="wl-masthead-pill" aria-label={`Build version ${appVersion}`}>
            <BrandMarkIcon />
            <span>v{appVersion}</span>
          </span>
          <button
            type="button"
            className="wl-masthead-pill wl-masthead-btn"
            aria-expanded={changelogOpen}
            aria-controls={changelogId}
            onClick={() => {
              setChangelogOpen((prev) => !prev)
              if (!changelogOpen) handleOpenChangelogFromFooter()
            }}
          >
            <span>{changelogOpen ? 'Hide changelog' : 'View changelog'}</span>
          </button>
        </div>
      </section>

      {/* Compact Footer with On-Click Releases / Changelog */}
      <footer ref={footerRef} className="wl-footer wl-anchor">
        <div className="wl-footer-row">
          <div className="wl-footer-meta">
            <p className="wl-footer-build">
              <span className="wl-footer-brand">
                <BrandMarkIcon /> Huddle
              </span>
              <span>Current build: v{appVersion}</span>
              <span aria-hidden="true">·</span>
              <span>PWA auto-update</span>
            </p>
            <p className="wl-footer-byline">© 2026 Huddle · Dirk Kenji Balili</p>
          </div>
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
            <button
              type="button"
              className="wl-footer-link wl-footer-changelog-btn"
              aria-expanded={changelogOpen}
              aria-controls={changelogId}
              onClick={() => {
                setChangelogOpen((prev) => !prev)
                if (!changelogOpen) handleOpenChangelogFromFooter()
              }}
            >
              {changelogOpen ? 'Hide changelog' : 'View changelog'}
            </button>
          </nav>
        </div>

        {changelogOpen && (
          <div id={changelogId} className="wl-changelog-drawer" role="region" aria-label="Release changelog">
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
          </div>
        )}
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
      {/* Parallax Starfield Background (visible only on Night theme) */}
      <div className="wl-starfield" aria-hidden="true">
        <div className="wl-stars wl-stars-1" style={{ boxShadow: starLayers.s1 }} />
        <div className="wl-stars wl-stars-1 wl-stars-clone" style={{ boxShadow: starLayers.s1 }} />
        <div className="wl-stars wl-stars-2" style={{ boxShadow: starLayers.s2 }} />
        <div className="wl-stars wl-stars-2 wl-stars-clone" style={{ boxShadow: starLayers.s2 }} />
        <div className="wl-stars wl-stars-3" style={{ boxShadow: starLayers.s3 }} />
        <div className="wl-stars wl-stars-3 wl-stars-clone" style={{ boxShadow: starLayers.s3 }} />
      </div>

      <div className="wl-foreground">
        {/* 1. Ultra-Clean Sticky Top Bar */}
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
              {canUseCloud && (
                <button
                  type="button"
                  className="btn btn-primary wl-topbar-btn"
                  onClick={handleSignIn}
                  aria-label="Sign in"
                >
                  Sign in
                </button>
              )}
            </div>
          </div>
        </header>

        <main className="welcome-main" id="main">
          {content}
        </main>
      </div>
    </div>
  )
}
