import { useCallback, useEffect, useRef, useState } from 'react'
import AuthSheet from './components/AuthSheet'
import QuickAddSheet from './components/QuickAddSheet'
import UndoToast from './components/UndoToast'
import MyPlannerScreen from './screens/MyPlannerScreen'
import SettingsScreen from './screens/SettingsScreen'
import TodayScreen from './screens/TodayScreen'
import {
  deleteRemoteCommitment,
  deleteRemoteSubtask,
  deleteRemoteTask,
  ensureProfile,
  fetchAppConfig,
  fetchMyCommitments,
  fetchMySubtasks,
  fetchMyTasks,
  flushSyncQueue,
  getSessionUser,
  isNeonConfigured,
  signOutUser,
  updateRemoteProfile,
  upsertRemoteCommitment,
  upsertRemoteSubtask,
  upsertRemoteTask,
} from './services/neonClient'
import { DEFAULT_PROFILE, normalizeProfile } from './utils/profileModel'
import {
  enqueueSync,
  hasPendingProfileSync,
  pendingIdsFor,
  readJSON,
  readSyncQueue,
  replaceSyncQueue,
  STORAGE_KEYS,
  writeJSON,
} from './utils/storage'
import {
  createEndowedBreakdown,
  createLocalCommitment,
  createLocalSubtask,
  createLocalTask,
  mergeEntities,
  normalizeRemoteCommitment,
  normalizeRemoteSubtask,
  normalizeRemoteTask,
  subtasksForTask,
} from './utils/taskModel'

const FALLBACK_VERSION = import.meta.env.VITE_APP_VERSION || '0.1.0'
const REQUEST_TIMEOUT_MS = 10000
const FOCUS_SYNC_COOLDOWN_MS = 15000

function readCachedArray(key) {
  const cached = readJSON(key, [])
  return Array.isArray(cached) ? cached : []
}

function readCachedProfile() {
  const saved = readJSON(STORAGE_KEYS.profile, null)
  return saved ? normalizeProfile(saved) : { ...DEFAULT_PROFILE }
}

function canReachCloud() {
  return isNeonConfigured() && navigator.onLine
}

function withTimeout(promise, ms = REQUEST_TIMEOUT_MS) {
  let timer
  const timeout = new Promise((_, reject) => {
    timer = window.setTimeout(() => reject(new Error('This is taking longer than usual.')), ms)
  })
  return Promise.race([promise, timeout]).finally(() => window.clearTimeout(timer))
}

function shortTitle(title, max = 38) {
  const text = String(title || '')
  return text.length > max ? `${text.slice(0, max - 1)}…` : text
}

function isTruthyFlag(value) {
  if (typeof value === 'boolean') return value
  if (typeof value === 'number') return value === 1
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase()
    return normalized === 'true' || normalized === '1' || normalized === 'yes' || normalized === 'on'
  }
  return false
}

export default function App() {
  const [activeTab, setActiveTab] = useState('today')
  const [tasks, setTasks] = useState(() => readCachedArray(STORAGE_KEYS.tasks))
  const [subtasks, setSubtasks] = useState(() => readCachedArray(STORAGE_KEYS.subtasks))
  const [commitments, setCommitments] = useState(() => readCachedArray(STORAGE_KEYS.commitments))
  const [profile, setProfile] = useState(readCachedProfile)
  const [user, setUser] = useState(null)
  const [localPreviewDismissed, setLocalPreviewDismissed] = useState(() =>
    Boolean(readJSON(STORAGE_KEYS.localPreview, false)),
  )

  const [loadState, setLoadState] = useState(() => ({
    status:
      canReachCloud() &&
      readCachedArray(STORAGE_KEYS.tasks).length === 0 &&
      readCachedArray(STORAGE_KEYS.commitments).length === 0
        ? 'loading'
        : 'ready',
    error: null,
  }))
  const [isOnline, setIsOnline] = useState(() => navigator.onLine)
  const [quickAddOpen, setQuickAddOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [authModal, setAuthModal] = useState(null) // null | 'signin' | 'signup'
  const [toast, setToast] = useState(null)
  const [appConfig, setAppConfig] = useState(() => readJSON(STORAGE_KEYS.appConfig, {}) ?? {})
  const [dismissedBanner, setDismissedBanner] = useState(() =>
    readJSON(STORAGE_KEYS.dismissedBanner, ''),
  )
  const [checkingMaintenance, setCheckingMaintenance] = useState(false)
  const [pendingCount, setPendingCount] = useState(() => readSyncQueue().length)

  const lastSyncAtRef = useRef(0)
  const syncingRef = useRef(false)
  const profileRef = useRef(profile)
  useEffect(() => {
    profileRef.current = profile
  }, [profile])

  // Persist local caches immediately for offline resilience.
  useEffect(() => {
    writeJSON(STORAGE_KEYS.tasks, tasks)
  }, [tasks])

  useEffect(() => {
    writeJSON(STORAGE_KEYS.subtasks, subtasks)
  }, [subtasks])

  useEffect(() => {
    writeJSON(STORAGE_KEYS.commitments, commitments)
  }, [commitments])

  useEffect(() => {
    writeJSON(STORAGE_KEYS.profile, profile)
    document.documentElement.dataset.theme = profile.theme
    document.documentElement.dataset.density = profile.layoutDensity
    const themeColor = getComputedStyle(document.documentElement)
      .getPropertyValue('--theme-color')
      .trim()
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute('content', themeColor || '#2e6f40')
  }, [profile])

  const queueMutation = useCallback((operation) => {
    enqueueSync(operation)
    setPendingCount(readSyncQueue().length)
  }, [])

  const pushOrQueue = useCallback(
    async (currentUser, operation, remoteCall) => {
      if (!currentUser || !navigator.onLine || !isNeonConfigured()) {
        queueMutation(operation)
        return
      }
      try {
        await remoteCall(currentUser.id)
      } catch {
        queueMutation(operation)
      }
    },
    [queueMutation],
  )

  /**
   * Event-driven cloud sync (mount, sign-in, focus/visibility, online, manual retry).
   * Never runs on a background timer or polling interval.
   */
  const syncFromCloud = useCallback(async (explicitUser = undefined) => {
    if (!canReachCloud() || syncingRef.current) return
    syncingRef.current = true
    lastSyncAtRef.current = Date.now()

    try {
      const sessionUser =
        explicitUser !== undefined ? explicitUser : await withTimeout(getSessionUser())
      setUser(sessionUser)

      const config = await withTimeout(fetchAppConfig()).catch(() => null)
      if (config && Object.keys(config).length > 0) {
        setAppConfig(config)
        writeJSON(STORAGE_KEYS.appConfig, config)
      }

      if (sessionUser) {
        const remoteProfileRow = await withTimeout(
          ensureProfile(sessionUser, profileRef.current),
        )

        // Flush any queued local-preview / offline edits first.
        const queued = readSyncQueue()
        if (queued.length > 0) {
          const remaining = await withTimeout(flushSyncQueue(sessionUser.id, queued))
          replaceSyncQueue(remaining)
          setPendingCount(remaining.length)
        }

        if (remoteProfileRow && !hasPendingProfileSync()) {
          setProfile(normalizeProfile(remoteProfileRow))
        }

        const [taskRows, subtaskRows, commitmentRows] = await withTimeout(
          Promise.all([
            fetchMyTasks(sessionUser.id),
            fetchMySubtasks(sessionUser.id),
            fetchMyCommitments(sessionUser.id),
          ]),
        )

        const remoteTasks = taskRows.map(normalizeRemoteTask)
        const remoteSubtasks = subtaskRows.map(normalizeRemoteSubtask)
        const remoteCommitments = commitmentRows.map(normalizeRemoteCommitment)

        setTasks((local) => mergeEntities(local, remoteTasks, pendingIdsFor('task')))
        setSubtasks((local) => mergeEntities(local, remoteSubtasks, pendingIdsFor('subtask')))
        setCommitments((local) =>
          mergeEntities(local, remoteCommitments, pendingIdsFor('commitment')),
        )
      }

      setLoadState({ status: 'ready', error: null })
    } catch (error) {
      setLoadState({
        status: 'error',
        error: `${error?.message || 'Something went wrong.'} Your saved plan on this device is safe.`,
      })
    } finally {
      syncingRef.current = false
    }
  }, [])

  // Initial load + focus/online listeners (no polling).
  useEffect(() => {
    if (canReachCloud()) {
      Promise.resolve().then(() => {
        syncFromCloud()
      })
    }

    const handleOnline = () => {
      setIsOnline(true)
      if (isNeonConfigured()) syncFromCloud()
    }
    const handleOffline = () => setIsOnline(false)
    const handleFocusSync = () => {
      if (
        document.visibilityState === 'visible' &&
        canReachCloud() &&
        Date.now() - lastSyncAtRef.current > FOCUS_SYNC_COOLDOWN_MS
      ) {
        syncFromCloud()
      }
    }

    window.addEventListener('online', handleOnline)
    window.addEventListener('offline', handleOffline)
    window.addEventListener('focus', handleFocusSync)
    document.addEventListener('visibilitychange', handleFocusSync)
    return () => {
      window.removeEventListener('online', handleOnline)
      window.removeEventListener('offline', handleOffline)
      window.removeEventListener('focus', handleFocusSync)
      document.removeEventListener('visibilitychange', handleFocusSync)
    }
  }, [syncFromCloud])

  const dismissToast = useCallback(() => setToast(null), [])
  const showUndo = useCallback((message, undo) => {
    setToast({ id: `${Date.now()}-${Math.random()}`, message, undo })
  }, [])

  const handleRetry = () => {
    if (!navigator.onLine) {
      setLoadState({
        status: 'error',
        error: 'You’re still offline. Your saved plan is shown below.',
      })
      return
    }
    if (!isNeonConfigured()) {
      setLoadState({ status: 'ready', error: null })
      return
    }
    setLoadState({
      status: tasks.length > 0 || commitments.length > 0 ? 'ready' : 'loading',
      error: null,
    })
    syncFromCloud()
  }

  /* ---------- Auth Callbacks ---------- */

  const handleAuthenticated = async (signedUser, mode) => {
    setUser(signedUser)
    setLocalPreviewDismissed(true)
    writeJSON(STORAGE_KEYS.localPreview, true)
    await syncFromCloud(signedUser)
    showUndo(
      mode === 'signup'
        ? `Welcome, ${signedUser.name || signedUser.email}! Cloud sync is active.`
        : `Signed in as ${signedUser.email}.`,
    )
  }

  const handleContinueLocal = () => {
    setLocalPreviewDismissed(true)
    writeJSON(STORAGE_KEYS.localPreview, true)
  }

  const handleSignOut = async () => {
    await signOutUser().catch(() => null)
    setUser(null)
    showUndo('Signed out. Local preview stays active on this device.')
  }

  /* ---------- Profile Mutations (Immediate Save + 5s Undo) ---------- */

  const handleUpdateProfile = (patch, message) => {
    const previous = profile
    const next = normalizeProfile({ ...profile, ...patch })
    setProfile(next)
    pushOrQueue(user, { entity: 'profile', action: 'upsert', payload: next }, (uid) =>
      updateRemoteProfile(uid, next),
    )
    showUndo(message || 'Updated My Place.', () => {
      setProfile(previous)
      pushOrQueue(user, { entity: 'profile', action: 'upsert', payload: previous }, (uid) =>
        updateRemoteProfile(uid, previous),
      )
    })
  }

  /* ---------- Task Mutations (Local-First + Neon Sync + 5s Undo) ---------- */

  const applyTaskPatch = (taskId, patch, message) => {
    const previous = tasks.find((t) => t.id === taskId)
    if (!previous) return
    const next = { ...previous, ...patch, updatedAt: new Date().toISOString() }
    setTasks((current) => current.map((t) => (t.id === taskId ? next : t)))
    pushOrQueue(
      user,
      { entity: 'task', action: 'upsert', recordId: next.id, payload: next },
      (uid) => upsertRemoteTask(uid, next),
    )
    showUndo(message, () => {
      setTasks((current) => current.map((t) => (t.id === taskId ? previous : t)))
      pushOrQueue(
        user,
        { entity: 'task', action: 'upsert', recordId: previous.id, payload: previous },
        (uid) => upsertRemoteTask(uid, previous),
      )
    })
  }

  const findTask = (taskId) => tasks.find((t) => t.id === taskId)

  const taskActions = {
    done: (taskId) => {
      const task = findTask(taskId)
      if (task) {
        applyTaskPatch(
          taskId,
          { status: 'done', completedAt: new Date().toISOString() },
          `Done: “${shortTitle(task.title)}”. Nice work.`,
        )
      }
    },
    start: (taskId) => {
      const task = findTask(taskId)
      if (task) {
        applyTaskPatch(
          taskId,
          { status: 'started' },
          'Started — just 15 minutes. You’ve got this.',
        )
      }
    },
    move: (taskId, { dueAt, hasTime, label }) => {
      const task = findTask(taskId)
      if (task) {
        applyTaskPatch(taskId, { dueAt, hasTime, status: 'open' }, `Moved to ${label}.`)
      }
    },
    drop: (taskId) => {
      const task = findTask(taskId)
      if (task) {
        applyTaskPatch(
          taskId,
          { status: 'dropped' },
          `Let go of “${shortTitle(task.title)}”. That’s a valid choice.`,
        )
      }
    },
    toggleCertainty: (taskId) => {
      const task = findTask(taskId)
      if (!task) return
      const certainty = task.certainty === 'maybe' ? 'confirmed' : 'maybe'
      applyTaskPatch(
        taskId,
        { certainty },
        certainty === 'maybe' ? 'Marked as Maybe.' : 'Marked as Confirmed.',
      )
    },
    edit: (taskId, fields) => {
      const task = findTask(taskId)
      if (task) {
        applyTaskPatch(taskId, fields, `Updated “${shortTitle(fields.title || task.title)}”.`)
      }
    },
  }

  const handleQuickAddSave = (fields) => {
    const task = createLocalTask({
      ...fields,
      estimatedMinutes: fields.estimatedMinutes || profile.preferredSessionMinutes,
      visibility: fields.visibility || profile.defaultVisibility,
    })
    setTasks((current) => [task, ...current])
    pushOrQueue(
      user,
      { entity: 'task', action: 'upsert', recordId: task.id, payload: task },
      (uid) => upsertRemoteTask(uid, task),
    )
    showUndo(`Added “${shortTitle(task.title)}”.`, () => {
      setTasks((current) => current.filter((item) => item.id !== task.id))
      pushOrQueue(user, { entity: 'task', action: 'delete', recordId: task.id }, () =>
        deleteRemoteTask(task.id),
      )
    })
  }

  /* ---------- Subtask Mutations (Endowed Progress + 5s Undo) ---------- */

  const subtaskActions = {
    add: (taskId, stepTitle) => {
      const existing = subtasksForTask(subtasks, taskId)
      if (existing.length === 0) {
        // Endowed Progress rule: pre-check Step 1 ("Plan captured") before custom step!
        const createdSteps = createEndowedBreakdown(taskId, [stepTitle])
        const createdIds = new Set(createdSteps.map((s) => s.id))
        setSubtasks((current) => [...current, ...createdSteps])
        for (const step of createdSteps) {
          pushOrQueue(
            user,
            { entity: 'subtask', action: 'upsert', recordId: step.id, payload: step },
            (uid) => upsertRemoteSubtask(uid, step),
          )
        }
        showUndo('Step 1 “Plan captured” checked off — 1 of 2 steps done!', () => {
          setSubtasks((current) => current.filter((s) => !createdIds.has(s.id)))
          for (const step of createdSteps) {
            pushOrQueue(user, { entity: 'subtask', action: 'delete', recordId: step.id }, () =>
              deleteRemoteSubtask(step.id),
            )
          }
        })
      } else {
        const nextOrder = existing[existing.length - 1].sortOrder + 1
        const step = createLocalSubtask({ taskId, title: stepTitle, sortOrder: nextOrder })
        setSubtasks((current) => [...current, step])
        pushOrQueue(
          user,
          { entity: 'subtask', action: 'upsert', recordId: step.id, payload: step },
          (uid) => upsertRemoteSubtask(uid, step),
        )
        showUndo(`Added step “${shortTitle(step.title, 28)}”.`, () => {
          setSubtasks((current) => current.filter((s) => s.id !== step.id))
          pushOrQueue(user, { entity: 'subtask', action: 'delete', recordId: step.id }, () =>
            deleteRemoteSubtask(step.id),
          )
        })
      }
    },

    toggle: (subtaskId) => {
      const previous = subtasks.find((s) => s.id === subtaskId)
      if (!previous) return
      const next = { ...previous, completed: !previous.completed }
      setSubtasks((current) => current.map((s) => (s.id === subtaskId ? next : s)))
      pushOrQueue(
        user,
        { entity: 'subtask', action: 'upsert', recordId: next.id, payload: next },
        (uid) => upsertRemoteSubtask(uid, next),
      )
      showUndo(next.completed ? 'Step checked off.' : 'Step marked unfinished.', () => {
        setSubtasks((current) => current.map((s) => (s.id === subtaskId ? previous : s)))
        pushOrQueue(
          user,
          { entity: 'subtask', action: 'upsert', recordId: previous.id, payload: previous },
          (uid) => upsertRemoteSubtask(uid, previous),
        )
      })
    },

    remove: (subtaskId) => {
      const removed = subtasks.find((s) => s.id === subtaskId)
      if (!removed) return
      setSubtasks((current) => current.filter((s) => s.id !== subtaskId))
      pushOrQueue(user, { entity: 'subtask', action: 'delete', recordId: removed.id }, () =>
        deleteRemoteSubtask(removed.id),
      )
      showUndo(`Removed step “${shortTitle(removed.title, 28)}”.`, () => {
        setSubtasks((current) => [...current, removed])
        pushOrQueue(
          user,
          { entity: 'subtask', action: 'upsert', recordId: removed.id, payload: removed },
          (uid) => upsertRemoteSubtask(uid, removed),
        )
      })
    },
  }

  /* ---------- Recurring Commitment Mutations (WBS 1.3.2 + 5s Undo) ---------- */

  const commitmentActions = {
    save: ({ id, title, category, courseCode, days, startTime, endTime, location, visibility }) => {
      if (id) {
        const previous = commitments.find((c) => c.id === id)
        if (!previous) return
        const next = {
          ...previous,
          title,
          category,
          courseCode,
          dayOfWeek: Number(days[0] ?? previous.dayOfWeek),
          startTime,
          endTime,
          location,
          visibility,
          updatedAt: new Date().toISOString(),
        }
        setCommitments((current) => current.map((c) => (c.id === id ? next : c)))
        pushOrQueue(
          user,
          { entity: 'commitment', action: 'upsert', recordId: next.id, payload: next },
          (uid) => upsertRemoteCommitment(uid, next),
        )
        showUndo(`Updated “${shortTitle(title, 30)}”.`, () => {
          setCommitments((current) => current.map((c) => (c.id === id ? previous : c)))
          pushOrQueue(
            user,
            { entity: 'commitment', action: 'upsert', recordId: previous.id, payload: previous },
            (uid) => upsertRemoteCommitment(uid, previous),
          )
        })
      } else {
        const created = days.map((dayOfWeek) =>
          createLocalCommitment({
            title,
            category,
            courseCode,
            dayOfWeek,
            startTime,
            endTime,
            location,
            visibility,
          }),
        )
        const createdIds = new Set(created.map((c) => c.id))
        setCommitments((current) => [...current, ...created])
        for (const item of created) {
          pushOrQueue(
            user,
            { entity: 'commitment', action: 'upsert', recordId: item.id, payload: item },
            (uid) => upsertRemoteCommitment(uid, item),
          )
        }
        showUndo(
          created.length > 1
            ? `Added “${shortTitle(title, 26)}” to ${created.length} days.`
            : `Added “${shortTitle(title, 30)}”.`,
          () => {
            setCommitments((current) => current.filter((c) => !createdIds.has(c.id)))
            for (const item of created) {
              pushOrQueue(
                user,
                { entity: 'commitment', action: 'delete', recordId: item.id },
                () => deleteRemoteCommitment(item.id),
              )
            }
          },
        )
      }
    },

    toggleActive: (commitmentId) => {
      const previous = commitments.find((c) => c.id === commitmentId)
      if (!previous) return
      const next = {
        ...previous,
        isActive: !previous.isActive,
        updatedAt: new Date().toISOString(),
      }
      setCommitments((current) => current.map((c) => (c.id === commitmentId ? next : c)))
      pushOrQueue(
        user,
        { entity: 'commitment', action: 'upsert', recordId: next.id, payload: next },
        (uid) => upsertRemoteCommitment(uid, next),
      )
      showUndo(
        next.isActive
          ? `Activated “${shortTitle(next.title, 28)}”.`
          : `Paused “${shortTitle(next.title, 28)}”.`,
        () => {
          setCommitments((current) => current.map((c) => (c.id === commitmentId ? previous : c)))
          pushOrQueue(
            user,
            { entity: 'commitment', action: 'upsert', recordId: previous.id, payload: previous },
            (uid) => upsertRemoteCommitment(uid, previous),
          )
        },
      )
    },

    remove: (commitmentId) => {
      const removed = commitments.find((c) => c.id === commitmentId)
      if (!removed) return
      setCommitments((current) => current.filter((c) => c.id !== commitmentId))
      pushOrQueue(
        user,
        { entity: 'commitment', action: 'delete', recordId: removed.id },
        () => deleteRemoteCommitment(removed.id),
      )
      showUndo(`Deleted “${shortTitle(removed.title, 28)}”.`, () => {
        setCommitments((current) => [...current, removed])
        pushOrQueue(
          user,
          { entity: 'commitment', action: 'upsert', recordId: removed.id, payload: removed },
          (uid) => upsertRemoteCommitment(uid, removed),
        )
      })
    },
  }

  const openQuickAdd = () => setQuickAddOpen(true)
  const closeQuickAdd = useCallback(() => setQuickAddOpen(false), [])
  const closeSettings = useCallback(() => setSettingsOpen(false), [])
  const closeAuth = useCallback(() => setAuthModal(null), [])

  const appVersion = String(appConfig.app_version ?? appConfig.appVersion ?? FALLBACK_VERSION)
  const maintenanceMode = isTruthyFlag(
    appConfig.maintenance_mode ?? appConfig.maintenanceMode ?? false,
  )
  const rawAnnouncement = appConfig.announcement_banner ?? appConfig.announcementBanner ?? ''
  const announcementBanner = typeof rawAnnouncement === 'string' ? rawAnnouncement.trim() : ''
  const showAnnouncement = Boolean(announcementBanner) && dismissedBanner !== announcementBanner

  const handleDismissBanner = () => {
    setDismissedBanner(announcementBanner)
    writeJSON(STORAGE_KEYS.dismissedBanner, announcementBanner)
  }

  const handleCheckMaintenanceAgain = async () => {
    if (!canReachCloud() || checkingMaintenance) return
    setCheckingMaintenance(true)
    try {
      const latestConfig = await withTimeout(fetchAppConfig()).catch(() => null)
      if (latestConfig && Object.keys(latestConfig).length > 0) {
        setAppConfig(latestConfig)
        writeJSON(STORAGE_KEYS.appConfig, latestConfig)
      }
    } finally {
      setCheckingMaintenance(false)
    }
  }

  if (maintenanceMode) {
    return (
      <div className="app-shell maintenance-shell">
        <section className="card empty-state" aria-labelledby="maintenance-heading">
          <span className="empty-illustration" aria-hidden="true">
            🌿
          </span>
          <h1 id="maintenance-heading" className="empty-title">
            Huddle is taking a quick breather
          </h1>
          <p className="empty-body">
            {announcementBanner ||
              'We’re running brief scheduled maintenance right now. Any tasks and settings saved on this device stay safe.'}
          </p>
          <button
            type="button"
            className="btn btn-primary"
            onClick={handleCheckMaintenanceAgain}
            disabled={checkingMaintenance || !isOnline}
          >
            {checkingMaintenance ? 'Checking…' : 'Check again'}
          </button>
        </section>
        <footer className="app-footer">
          <span className="version-badge" aria-label={`Huddle version ${appVersion}`}>
            <span aria-hidden="true">●</span> Huddle v{appVersion}
          </span>
        </footer>
      </div>
    )
  }

  return (
    <div className="app-shell">
      {showAnnouncement && (
        <div className="announcement-banner" role="region" aria-label="Announcement">
          <p className="announcement-copy">
            <span aria-hidden="true">📣</span>
            <span>{announcementBanner}</span>
          </p>
          <button
            type="button"
            className="icon-btn"
            onClick={handleDismissBanner}
            aria-label="Dismiss announcement"
          >
            <span aria-hidden="true">✕</span>
          </button>
        </div>
      )}

      {/* Top Bar: Active Space Plate badge + Sync/Sign-in status + Settings gear icon */}
      <header className="top-bar">
        <button
          type="button"
          className="place-chip"
          onClick={() => setSettingsOpen(true)}
          aria-label={`Open ${profile.placeName} settings`}
        >
          <span aria-hidden="true">{profile.plateEmoji}</span>
          <span className="place-chip-name">{profile.placeName}</span>
        </button>

        <div className="top-bar-actions">
          {user ? (
            <button
              type="button"
              className="sync-pill is-signed-in"
              onClick={() => setSettingsOpen(true)}
              aria-label="Cloud sync active — open account settings"
            >
              <span aria-hidden="true">☁︎</span>
              <span>{ isOnline ? 'Synced' : 'Offline' }</span>
            </button>
          ) : (
            <button
              type="button"
              className="sync-pill"
              onClick={() => setAuthModal('signin')}
            >
              Sign in
            </button>
          )}

          <button
            type="button"
            className="gear-btn"
            onClick={() => setSettingsOpen(true)}
            aria-label="Open My Place settings"
          >
            <GearIcon />
          </button>
        </div>
      </header>

      <main className="app-main" id="main">
        {activeTab === 'today' && (
          <TodayScreen
            status={loadState.status}
            errorMessage={loadState.error}
            tasks={tasks}
            subtasks={subtasks}
            commitments={commitments}
            maxDailyMinutes={profile.maxDailyWorkloadMinutes}
            isOnline={isOnline}
            showAuthBanner={!user && !localPreviewDismissed && isNeonConfigured()}
            onOpenAuth={(mode) => setAuthModal(mode || 'signin')}
            onDismissAuthBanner={handleContinueLocal}
            onOpenSchedule={() => setActiveTab('planner')}
            onRetry={handleRetry}
            onAdd={openQuickAdd}
            actions={taskActions}
            subtaskActions={subtaskActions}
          />
        )}

        {activeTab === 'planner' && (
          <MyPlannerScreen
            status={loadState.status}
            errorMessage={loadState.error}
            isOnline={isOnline}
            tasks={tasks}
            subtasks={subtasks}
            commitments={commitments}
            defaultVisibility={profile.defaultVisibility}
            onRetry={handleRetry}
            onAddTask={openQuickAdd}
            taskActions={taskActions}
            subtaskActions={subtaskActions}
            commitmentActions={commitmentActions}
          />
        )}

        {activeTab === 'hub' && (
          <HubPlaceholderScreen
            status={loadState.status}
            errorMessage={loadState.error}
            isOnline={isOnline}
            defaultVisibility={profile.defaultVisibility}
            onRetry={handleRetry}
            onOpenSettings={() => setSettingsOpen(true)}
          />
        )}

        <footer className="app-footer">
          <span className="version-badge" aria-label={`Huddle version ${appVersion}`}>
            <span aria-hidden="true">●</span> Huddle v{appVersion}
          </span>
        </footer>
      </main>

      <UndoToast toast={toast} onDismiss={dismissToast} />

      {/* Strictly 4 labeled thumb-zone bottom tabs */}
      <nav className="bottom-nav" aria-label="Main">
        <div className="bottom-nav-inner">
          <NavButton
            label="Today"
            icon={<TodayIcon />}
            active={activeTab === 'today'}
            onClick={() => setActiveTab('today')}
          />
          <NavButton
            label="My Planner"
            icon={<PlannerIcon />}
            active={activeTab === 'planner'}
            onClick={() => setActiveTab('planner')}
          />
          <NavButton
            label="Hub"
            icon={<HubIcon />}
            active={activeTab === 'hub'}
            onClick={() => setActiveTab('hub')}
          />
          <button
            type="button"
            className="nav-item nav-item-add"
            onClick={openQuickAdd}
            aria-haspopup="dialog"
            aria-label="Add a task"
          >
            <span className="nav-icon">
              <AddIcon />
            </span>
            <span aria-hidden="true">+ Add</span>
          </button>
        </div>
      </nav>

      {quickAddOpen && (
        <QuickAddSheet
          defaultMinutes={profile.preferredSessionMinutes}
          defaultVisibility={profile.defaultVisibility}
          onClose={closeQuickAdd}
          onSave={handleQuickAddSave}
        />
      )}

      {settingsOpen && (
        <SettingsScreen
          status={loadState.status}
          errorMessage={loadState.error}
          isOnline={isOnline}
          profile={profile}
          user={user}
          pendingSyncCount={pendingCount}
          appVersion={appVersion}
          onClose={closeSettings}
          onRetry={handleRetry}
          onUpdateProfile={handleUpdateProfile}
          onOpenAuth={(mode) => setAuthModal(mode || 'signin')}
          onSignOut={handleSignOut}
        />
      )}

      {authModal && (
        <AuthSheet
          initialMode={authModal}
          onClose={closeAuth}
          onAuthenticated={handleAuthenticated}
          onContinueLocal={handleContinueLocal}
        />
      )}
    </div>
  )
}

function NavButton({ label, icon, active, onClick }) {
  return (
    <button
      type="button"
      className={`nav-item${active ? ' is-active' : ''}`}
      aria-current={active ? 'page' : undefined}
      onClick={onClick}
    >
      <span className="nav-icon">{icon}</span>
      <span>{label}</span>
    </button>
  )
}

function HubPlaceholderScreen({
  status,
  errorMessage,
  isOnline,
  defaultVisibility,
  onRetry,
  onOpenSettings,
}) {
  if (status === 'loading') {
    return (
      <div className="screen" aria-busy="true">
        <header className="screen-header">
          <div>
            <p className="screen-date">Shared Spaces</p>
            <h1 className="screen-title">Hub</h1>
          </div>
        </header>
        <p className="visually-hidden" role="status">
          Loading Hub…
        </p>
        <div className="skeleton skeleton-card" aria-hidden="true" />
      </div>
    )
  }

  return (
    <div className="screen">
      <header className="screen-header">
        <div>
          <p className="screen-date">Shared Spaces</p>
          <h1 className="screen-title">Hub</h1>
        </div>
      </header>

      {!isOnline && (
        <div className="notice notice-offline" role="status">
          <span className="notice-icon" aria-hidden="true">
            ☁︎
          </span>
          <div>
            <p className="notice-title">You’re offline</p>
            <p>Shared Hub Spaces will refresh when your connection returns.</p>
          </div>
        </div>
      )}

      {status === 'error' && (
        <div className="notice notice-error" role="alert">
          <span className="notice-icon" aria-hidden="true">
            ⟳
          </span>
          <div>
            <p className="notice-title">Couldn’t reach Hub right now</p>
            <p>{errorMessage || 'Try again once connected.'}</p>
            <button type="button" className="btn btn-secondary btn-sm" onClick={onRetry}>
              Try again
            </button>
          </div>
        </div>
      )}

      <section className="card placeholder-card">
        <span className="placeholder-icon" aria-hidden="true">
          <HubIcon />
        </span>
        <h2 className="empty-title">No Shared Spaces joined yet</h2>
        <p className="empty-body">
          Coordinate project meetings and group availability with blockmates in Phase 2 — without exposing private task titles.
        </p>
        <p className="placeholder-meta">
          Default sharing in My Place:{' '}
          <strong>
            {defaultVisibility === 'private'
              ? '🔒 Private'
              : defaultVisibility === 'details'
                ? '👁 Details'
                : '🕒 Busy Only'}
          </strong>
        </p>
        <button type="button" className="btn btn-secondary btn-block" onClick={onOpenSettings}>
          Review sharing defaults in My Place
        </button>
      </section>
    </div>
  )
}

const iconProps = {
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 2,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
}

function GearIcon() {
  return (
    <svg {...iconProps}>
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.09a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.09a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
    </svg>
  )
}

function TodayIcon() {
  return (
    <svg {...iconProps}>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
    </svg>
  )
}

function PlannerIcon() {
  return (
    <svg {...iconProps}>
      <rect x="3" y="5" width="18" height="16" rx="2" />
      <path d="M16 3v4M8 3v4M3 10h18M8 14h3M8 17h6" />
    </svg>
  )
}

function HubIcon() {
  return (
    <svg {...iconProps}>
      <circle cx="12" cy="8" r="3" />
      <circle cx="5" cy="11" r="2" />
      <circle cx="19" cy="11" r="2" />
      <path d="M7 20c.8-3 2.8-5 5-5s4.2 2 5 5M2 19c.4-1.8 1.5-3 3-3M22 19c-.4-1.8-1.5-3-3-3" />
    </svg>
  )
}

function AddIcon() {
  return (
    <svg {...iconProps} strokeWidth={2.4}>
      <path d="M12 5v14M5 12h14" />
    </svg>
  )
}
