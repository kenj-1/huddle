import { useId, useRef, useState } from 'react'
import {
  BrandMarkIcon,
  CheckIcon,
  ClockIcon,
  CloseIcon,
  DownloadIcon,
  IosShareIcon,
  LockIcon,
  SparkIcon,
} from './Icons'
import { useBackToClose, useOverlayBehavior } from '../hooks/useBackToClose'
import { usePwaInstall } from '../hooks/usePwaInstall'

const VALUE_PILLARS = [
  {
    id: 'capture',
    title: 'Quick Add & Smart Paste',
    description:
      'Capture tasks with a title alone using offline natural-language date chips, or extract schedules from pasted announcements and screenshots.',
    Icon: SparkIcon,
  },
  {
    id: 'scheduler',
    title: 'Conflict-Free Auto-Scheduler',
    description:
      'Fit 25-minute starter blocks around your classes and sleep hours with gentle workload guardrails, zero overdue shame, and 5-second Undo.',
    Icon: ClockIcon,
  },
  {
    id: 'privacy',
    title: 'Zero-Spying Shared Spaces',
    description:
      'Keep everything Private by default, or share anonymous Busy blocks and group events to find common free time without exposing personal titles.',
    Icon: LockIcon,
  },
]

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

/**
 * Public Landing, Device-Aware PWA Install Guide & Releases View (WBS 3.5.2).
 * - `isModal === false`: unauthenticated first-visit Welcome screen (never interrupts returning signed-in users).
 * - `isModal === true`: `popstate`-hooked About / Install / Releases dialog reachable anytime from Settings or footer.
 */
export default function WelcomeLandingView({
  isModal = false,
  user = null,
  appVersion = '0.4.3',
  canUseCloud = true,
  onGetStarted,
  onSignIn,
  onContinueOffline,
  onClose,
  onShowToast,
}) {
  const { canPromptInstall, isInstalled, platform, triggerInstallPrompt } = usePwaInstall()
  const [installTab, setInstallTab] = useState(() => platform || 'android')
  const [installing, setInstalling] = useState(false)

  const titleId = useId()
  const primaryBtnRef = useRef(null)

  const overlayKey = 'welcome-about-guide'
  const requestClose = useBackToClose(isModal, onClose, overlayKey)
  useOverlayBehavior(requestClose, primaryBtnRef, overlayKey, isModal)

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

  const content = (
    <div className="welcome-stack">
      {/* Hero Card */}
      <section className="card welcome-hero" aria-labelledby={titleId}>
        <div className="welcome-hero-top">
          <div className="welcome-brand-row">
            <span className="welcome-brand-mark" aria-hidden="true">
              <BrandMarkIcon />
            </span>
            <div>
              <span className="welcome-brand-name">Huddle</span>
              <span className="welcome-version-pill">
                v{appVersion} · Installable Web App
              </span>
            </div>
          </div>

          {isModal && (
            <button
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
          )}
        </div>

        <h1 id={titleId} className="welcome-headline">
          Personal calm planning + private-by-default group schedules.
        </h1>
        <p className="welcome-lead">
          Manage your classes, starter steps, and deadlines in <strong>My Planner</strong> while coordinating group free time in <strong>Hub</strong> — with zero spying and full offline resilience.
        </p>

        {user ? (
          <div className="welcome-cta-row">
            <span className="badge badge-confirmed">
              <CheckIcon /> Signed in as {user.email}
            </span>
            {isModal && (
              <button
                ref={primaryBtnRef}
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={requestClose}
              >
                Back to planner
              </button>
            )}
          </div>
        ) : (
          <div className="welcome-cta-grid">
            {canUseCloud && (
              <button
                ref={primaryBtnRef}
                type="button"
                className="btn btn-primary"
                onClick={() => {
                  if (isModal) onClose?.()
                  onGetStarted?.()
                }}
              >
                Sign in / Get started
              </button>
            )}
            <button
              ref={!canUseCloud ? primaryBtnRef : undefined}
              type="button"
              className={canUseCloud ? 'btn btn-secondary' : 'btn btn-primary'}
              onClick={() => {
                if (isModal) {
                  requestClose()
                } else {
                  onContinueOffline?.()
                }
              }}
            >
              Continue offline
            </button>
          </div>
        )}

        {!user && canUseCloud && (
          <p className="qa-hint" style={{ marginTop: 0 }}>
            Already have an account?{' '}
            <button
              type="button"
              className="welcome-inline-link"
              onClick={() => {
                if (isModal) onClose?.()
                onSignIn?.()
              }}
            >
              Sign in here
            </button>
            {' '}— or start offline first and sync later.
          </p>
        )}
      </section>

      {/* 3-Pillar Value Summary */}
      <section className="welcome-pillars" aria-label="How Huddle works">
        {VALUE_PILLARS.map((pillar) => {
          const PillarIcon = pillar.Icon
          return (
            <article key={pillar.id} className="card welcome-pillar-card">
              <div className="welcome-pillar-head">
                <span className="welcome-pillar-icon" aria-hidden="true">
                  <PillarIcon />
                </span>
                <h2 className="welcome-pillar-title">{pillar.title}</h2>
              </div>
              <p className="welcome-pillar-body">{pillar.description}</p>
            </article>
          )
        })}
      </section>

      {/* Device-Aware PWA Install Guide */}
      <section className="card welcome-section" aria-labelledby={`${titleId}-install`}>
        <div className="section-head">
          <div>
            <p className="eyebrow">Install Huddle</p>
            <h2 id={`${titleId}-install`} className="section-title">
              Add to your home screen or desktop
            </h2>
          </div>
          {isInstalled ? (
            <span className="badge badge-confirmed">
              <CheckIcon /> Installed
            </span>
          ) : (
            <span className="badge">
              Detected:{' '}
              {platform === 'ios'
                ? 'iOS'
                : platform === 'android'
                  ? 'Android'
                  : 'Desktop'}
            </span>
          )}
        </div>

        <p className="switch-desc">
          Huddle runs as an installable Progressive Web App (PWA) — fast on campus Wi-Fi, works offline in dead zones, and requires zero app-store or <code>.apk</code> downloads.
        </p>

        {isInstalled && (
          <div className="welcome-installed-note" role="status">
            <CheckIcon />
            <span>
              Huddle is installed on this device and caches your planner automatically for offline use.
            </span>
          </div>
        )}

        {canPromptInstall && !isInstalled && (
          <button
            type="button"
            className="btn btn-primary btn-block"
            onClick={handlePromptInstall}
            disabled={installing}
          >
            <DownloadIcon /> {installing ? 'Opening install prompt…' : 'Install Huddle App'}
          </button>
        )}

        <div className="segmented segmented-3" role="tablist" aria-label="Install instructions by device">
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
          <ol className="welcome-steps-list">
            <li>
              Open Huddle in <strong>Chrome</strong> (or Edge / Brave) on Android.
            </li>
            <li>
              Tap <strong>Install Huddle App</strong> above when prompted, or open the browser menu (<strong>⋮</strong>) and tap <strong>Install app</strong> / <strong>Add to Home screen</strong>.
            </li>
            <li>
              Launch Huddle from your home screen — Android Back gestures and offline caching work natively.
            </li>
          </ol>
        )}

        {installTab === 'ios' && (
          <ol className="welcome-steps-list">
            <li>
              Open Huddle in <strong>Safari</strong> on iPhone or iPad.
            </li>
            <li>
              Tap the <strong>Share</strong> button <IosShareIcon /> in Safari’s bottom or top bar.
            </li>
            <li>
              Scroll down, tap <strong>Add to Home Screen</strong>, then tap <strong>Add</strong>.
            </li>
          </ol>
        )}

        {installTab === 'desktop' && (
          <ol className="welcome-steps-list">
            <li>
              In <strong>Chrome</strong> or <strong>Edge</strong>, click <strong>Install Huddle App</strong> above or the install icon in the right side of the address bar.
            </li>
            <li>
              In <strong>Safari on macOS</strong>, choose <strong>File → Add to Dock</strong>.
            </li>
            <li>
              Use keyboard shortcuts like <kbd className="welcome-kbd">Q</kbd> for Quick Add and <kbd className="welcome-kbd">Esc</kbd> to close dialogs.
            </li>
          </ol>
        )}
      </section>

      {/* Releases & Changelog Section */}
      <section className="card welcome-section" aria-labelledby={`${titleId}-releases`}>
        <div className="section-head">
          <div>
            <p className="eyebrow">Releases & Changelog</p>
            <h2 id={`${titleId}-releases`} className="section-title">
              Current build · v{appVersion}
            </h2>
          </div>
          <span className="badge badge-confirmed">
            <CheckIcon /> PWA auto-update
          </span>
        </div>

        <p className="qa-hint" style={{ marginTop: 0 }}>
          Updates ship directly over HTTPS via Service Worker precaching — no manual store updates or <code>.apk</code> packages needed.
        </p>

        <ul className="welcome-release-list">
          {RELEASE_NOTES.map((rel, index) => (
            <li key={rel.version} className="welcome-release-item">
              <div className="welcome-release-head">
                <span className="badge">
                  v{index === 0 ? appVersion : rel.version}
                </span>
                <span className="welcome-release-title">{rel.title}</span>
              </div>
              <p className="welcome-release-body">{rel.highlights}</p>
            </li>
          ))}
        </ul>
      </section>
    </div>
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
          {content}
        </section>
      </div>
    )
  }

  return (
    <div className="welcome-shell">
      <main className="welcome-main" id="main">
        {content}
      </main>
    </div>
  )
}
