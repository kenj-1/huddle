import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import AiParseBanner from './components/AiParseBanner'
import AiReviewPreviewSheet from './components/AiReviewPreviewSheet'
import AuthSheet from './components/AuthSheet'
import AutoScheduleSheet from './components/AutoScheduleSheet'
import { BrandMarkIcon, CheckIcon, CloseIcon, CloudIcon } from './components/Icons'
import JoinSpaceSheet from './components/JoinSpaceSheet'
import QuickAddSheet from './components/QuickAddSheet'
import ReminderBanner from './components/ReminderBanner'
import SmartPasteSheet from './components/SmartPasteSheet'
import UndoToast from './components/UndoToast'
import WelcomeLandingView from './components/WelcomeLandingView'
import { useAiParseQueue } from './hooks/useAiParseQueue'
import { hasActiveOverlay, replaceOverlayInHistory } from './hooks/useBackToClose'
import HubScreen from './screens/HubScreen'
import MyPlannerScreen from './screens/MyPlannerScreen'
import SettingsScreen from './screens/SettingsScreen'
import TodayScreen from './screens/TodayScreen'
import {
  removeAiDraft,
  restoreAiDraft,
  updateAiDraft,
} from './services/aiParseQueue'
import {
  clearMutationQueue,
  enqueueMutation,
  flushMutationQueue,
  getJustSyncedCount,
  getPendingCount,
  hasPendingFor,
  installMutationQueueAutoFlush,
  isFlushing,
  pendingIdsFor,
  runOrEnqueue,
  setMutationQueueUser,
  subscribeMutationQueue,
} from './services/mutationQueue'
import {
  buildCoreSyncExecutors,
  deleteRemoteCommitment,
  deleteRemoteSubtask,
  deleteRemoteTask,
  ensureProfile,
  fetchAppConfig,
  fetchMyCommitments,
  fetchMySubtasks,
  fetchMyTasks,
  getSessionUser,
  isNeonConfigured,
  signOutUser,
  updateRemoteProfile,
  upsertRemoteCommitment,
  upsertRemoteSubtask,
  upsertRemoteTask,
} from './services/neonClient'
import {
  buildSpaceSyncExecutors,
  createSpace,
  deleteSpace,
  joinSpaceByCode,
  listMySpaces,
  readSpacesCache,
  removeMemberOrLeave,
  rotateInviteCode,
  setMemberRole,
  setSpaceSessionUser,
  updateMySpaceMembership,
  updateSpaceSettings,
  writeSpacesCache,
} from './services/spaceService'
import {
  clearCategoryMemory,
  setCategoryMemoryUser,
} from './utils/categoryMemory'
import {
  clearDurationCalibration,
  recordActualDuration,
  setDurationCalibrationUser,
} from './utils/durationCalibration'
import { addDays, startOfDay } from './utils/dates'
import { DEFAULT_PROFILE, normalizeProfile } from './utils/profileModel'
import {
  canSendNotification,
  clearReminderHistory,
  formatReminderCopy,
  isInQuietOrBusyWindow,
  readReminderHistory,
  recordReminderDismissed,
  recordReminderSent,
  setReminderHistoryUser,
  tryShowLocalNotification,
} from './utils/reminderPolicy'
import {
  cleanInviteCode,
  describeShare,
  isValidInviteCode,
  normalizeShare,
  sameShare,
} from './utils/spaceModel'
import { readJSON, removeKey, STORAGE_KEYS, writeJSON } from './utils/storage'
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

/** Reads `?join=XXXXXX` once on load, cleans the URL bar, and stores the code for resume-after-auth. */
function consumeInitialJoinDeepLink() {
  if (typeof window === 'undefined') return { open: false, code: '', error: '', isDeepLink: false }
  try {
    const url = new URL(window.location.href)
    const rawJoin = url.searchParams.get('join')
    if (rawJoin != null) {
      const cleaned = cleanInviteCode(rawJoin)
      url.searchParams.delete('join')
      const nextHref = `${url.pathname}${url.search}${url.hash}`
      window.history.replaceState(window.history.state, '', nextHref)
      if (cleaned) writeJSON(STORAGE_KEYS.pendingJoin, cleaned)
      return { open: true, code: cleaned, error: '', isDeepLink: true }
    }
  } catch {
    /* ignore malformed URLs */
  }
  return { open: false, code: '', error: '', isDeepLink: false }
}

function buildAllExecutors(userId) {
  if (!userId || !isNeonConfigured()) return null
  return {
    ...buildCoreSyncExecutors(userId),
    ...buildSpaceSyncExecutors(),
  }
}

export default function App() {
  const [profile, setProfile] = useState(readCachedProfile)
  // Respect `profiles.default_landing_view` ('today' vs. 'calendar') on initial launch (WBS 1.1.3).
  const [activeTab, setActiveTab] = useState(() =>
    readCachedProfile().defaultLandingView === 'calendar' ? 'planner' : 'today',
  )
  const [plannerInitialSubView, setPlannerInitialSubView] = useState(() =>
    readCachedProfile().defaultLandingView === 'calendar' ? 'schedule' : 'courses',
  )
  const [tasks, setTasks] = useState(() => readCachedArray(STORAGE_KEYS.tasks))
  const [subtasks, setSubtasks] = useState(() => readCachedArray(STORAGE_KEYS.subtasks))
  const [commitments, setCommitments] = useState(() => readCachedArray(STORAGE_KEYS.commitments))
  const [spaces, setSpaces] = useState(() => readSpacesCache(null))
  const [spacesState, setSpacesState] = useState({ status: 'ready', error: null })
  const [user, setUser] = useState(null)
  const [authResolved, setAuthResolved] = useState(() => !canReachCloud())
  const [localPreviewDismissed, setLocalPreviewDismissed] = useState(() =>
    Boolean(readJSON(STORAGE_KEYS.localPreview, false)),
  )
  const [welcomeDismissed, setWelcomeDismissed] = useState(() =>
    Boolean(
      readJSON(STORAGE_KEYS.welcomeSeen, false) || readJSON(STORAGE_KEYS.localPreview, false),
    ),
  )
  const [aboutModalOpen, setAboutModalOpen] = useState(false)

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
  const [quickAddModal, setQuickAddModal] = useState({ open: false, prefill: null })
  const [smartPasteModal, setSmartPasteModal] = useState({ open: false, draftId: null })
  const [reviewDraftId, setReviewDraftId] = useState(null)
  const [autoScheduleModal, setAutoScheduleModal] = useState({
    open: false,
    daysCount: 3,
    startDate: null,
  })
  const [settingsModal, setSettingsModal] = useState(null) // null | { section: 'my_place' | 'shared_spaces', spaceId?: string }
  const [authModal, setAuthModal] = useState(null) // null | 'signin' | 'signup'
  const [joinPrompt, setJoinPrompt] = useState(consumeInitialJoinDeepLink)
  const [toast, setToast] = useState(null)
  const [calibrationPrompt, setCalibrationPrompt] = useState(null)
  const aiQueue = useAiParseQueue()
  const [appConfig, setAppConfig] = useState(() => readJSON(STORAGE_KEYS.appConfig, {}) ?? {})
  const [dismissedBanner, setDismissedBanner] = useState(() =>
    readJSON(STORAGE_KEYS.dismissedBanner, ''),
  )
  const [activeReminderTaskId, setActiveReminderTaskId] = useState(null)
  const [checkingMaintenance, setCheckingMaintenance] = useState(false)
  const [queueSnapshot, setQueueSnapshot] = useState(() => ({
    pending: getPendingCount(),
    flushing: isFlushing() ? getPendingCount() : 0,
    justSynced: getJustSyncedCount(),
  }))

  const lastSyncAtRef = useRef(0)
  const syncingRef = useRef(false)
  const userSwitchedTabRef = useRef(false)
  const profileRef = useRef(profile)
  const userRef = useRef(user)

  useEffect(() => {
    profileRef.current = profile
  }, [profile])

  useEffect(() => {
    userRef.current = user
    setSpaceSessionUser(user)
    setCategoryMemoryUser(user)
    setReminderHistoryUser(user)
    setDurationCalibrationUser(user)
    setMutationQueueUser(user?.id ?? null)
  }, [user])

  // Auto-dismiss optional actual-duration chip bar after 9 seconds.
  useEffect(() => {
    if (!calibrationPrompt?.id) return undefined
    const timer = window.setTimeout(() => setCalibrationPrompt(null), 9000)
    return () => window.clearTimeout(timer)
  }, [calibrationPrompt?.id])

  // Opt-in gentle reminder check (never fires without explicit opt-in or during quiet/busy hours).
  useEffect(() => {
    if (!profile.remindersEnabled || profile.roughnessLevel === 0) return undefined
    const timer = window.setTimeout(() => {
      const now = new Date()
      if (isInQuietOrBusyWindow(now, profile, commitments, tasks)) return
      const history = readReminderHistory()
      const candidate = tasks.find((task) =>
        canSendNotification({
          task,
          history,
          maxDaily: profile.dailyNudgeCap,
          profileRoughness: profile.roughnessLevel,
          now,
        }),
      )
      if (!candidate) return
      recordReminderSent(candidate.id, now)
      setActiveReminderTaskId(candidate.id)
      const copy = formatReminderCopy(candidate)
      tryShowLocalNotification(copy.title, copy.body, `huddle-task-${candidate.id}`)
    }, 1200)
    return () => window.clearTimeout(timer)
  }, [profile, tasks, commitments])

  // Subscribe to mutationQueue status & install automatic online/load flush (zero polling).
  useEffect(() => {
    const unsubscribe = subscribeMutationQueue((snap) => setQueueSnapshot(snap))
    const cleanupAutoFlush = installMutationQueueAutoFlush(() =>
      buildAllExecutors(userRef.current?.id),
    )
    return () => {
      unsubscribe()
      cleanupAutoFlush()
    }
  }, [])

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

  const switchTab = useCallback((nextTab, subView = null) => {
    userSwitchedTabRef.current = true
    if (subView) setPlannerInitialSubView(subView)
    setActiveTab(nextTab)
  }, [])

  const pushPersonalOrQueue = useCallback((currentUser, item, remoteCall) => {
    if (!currentUser || !isNeonConfigured()) {
      enqueueMutation(item)
      return
    }
    runOrEnqueue(item, () => withTimeout(remoteCall(currentUser.id))).catch(() => null)
  }, [])

  const refreshSpaces = useCallback(async (explicitUser = userRef.current) => {
    setSpaceSessionUser(explicitUser)
    const cached = readSpacesCache(explicitUser?.id ?? null)
    if (cached.length === 0 && explicitUser && canReachCloud()) {
      setSpacesState({ status: 'loading', error: null })
    }
    try {
      const nextSpaces = await withTimeout(listMySpaces())
      setSpaces(nextSpaces)
      setSpacesState({ status: 'ready', error: null })
      return nextSpaces
    } catch (error) {
      if (cached.length > 0) setSpaces(cached)
      setSpacesState({
        status: 'error',
        error: error?.message || 'We couldn’t load your Shared Spaces right now.',
      })
      return cached
    }
  }, [])

  /**
   * Event-driven cloud sync (mount, sign-in, focus/visibility, online, manual retry).
   * Never runs on a background timer or polling interval.
   */
  const syncFromCloud = useCallback(
    async (explicitUser = undefined) => {
      if (!canReachCloud() || syncingRef.current) return
      syncingRef.current = true
      lastSyncAtRef.current = Date.now()

      try {
        const sessionUser =
          explicitUser !== undefined ? explicitUser : await withTimeout(getSessionUser())
        setSpaceSessionUser(sessionUser)
        setUser(sessionUser)
        setAuthResolved(true)

        const config = await withTimeout(fetchAppConfig()).catch(() => null)
        if (config && Object.keys(config).length > 0) {
          setAppConfig(config)
          writeJSON(STORAGE_KEYS.appConfig, config)
        }

        if (sessionUser) {
          const remoteProfileRow = await withTimeout(
            ensureProfile(sessionUser, profileRef.current),
          )

          // Flush any queued offline edits first via mutationQueue.
          const executors = buildAllExecutors(sessionUser.id)
          if (executors) {
            await withTimeout(flushMutationQueue(executors)).catch(() => null)
          }

          if (remoteProfileRow && !hasPendingFor('profile')) {
            const normalizedRemoteProfile = normalizeProfile(remoteProfileRow)
            setProfile(normalizedRemoteProfile)
            if (!userSwitchedTabRef.current) {
              if (normalizedRemoteProfile.defaultLandingView === 'calendar') {
                setPlannerInitialSubView('schedule')
                setActiveTab('planner')
              } else {
                setActiveTab('today')
              }
            }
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

          await refreshSpaces(sessionUser)
        } else {
          setSpaces(readSpacesCache(null))
          setSpacesState({ status: 'ready', error: null })
        }

        setLoadState({ status: 'ready', error: null })
      } catch (error) {
        setLoadState({
          status: 'error',
          error: `${error?.message || 'Something went wrong.'} Your saved plan on this device is safe.`,
        })
      } finally {
        setAuthResolved(true)
        syncingRef.current = false
      }
    },
    [refreshSpaces],
  )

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

  /* ---------- Shared Spaces Actions (WBS 2.1.1) ---------- */

  const clearSpaceFromLocalTasks = useCallback((spaceId) => {
    const sid = String(spaceId)
    setTasks((current) =>
      current.map((task) =>
        task.sharedSpaceId === sid
          ? { ...task, sharedSpaceId: null, visibility: 'private' }
          : task,
      ),
    )
  }, [])

  const spaceActions = useMemo(
    () => ({
      rememberPendingJoin: (code) => {
        const cleaned = cleanInviteCode(code)
        if (cleaned) writeJSON(STORAGE_KEYS.pendingJoin, cleaned)
      },

      syncMemberCount: (spaceId, count) => {
        if (!spaceId || !count) return
        setSpaces((current) => {
          const changed = current.some(
            (s) => s.id === spaceId && s.memberCount !== count,
          )
          if (!changed) return current
          const next = current.map((s) =>
            s.id === spaceId ? { ...s, memberCount: count } : s,
          )
          writeSpacesCache(next, userRef.current?.id ?? null)
          return next
        })
      },

      create: async (fields) => {
        const created = await createSpace(fields)
        const nextSpaces = await listMySpaces().catch(() => readSpacesCache())
        setSpaces(
          nextSpaces.some((s) => s.id === created.id)
            ? nextSpaces
            : [...nextSpaces, created],
        )
        setSpacesState({ status: 'ready', error: null })
        showUndo(`Created “${shortTitle(created.name, 28)}” — invite code ready.`)
        return created
      },

      join: async (code) => {
        const joined = await joinSpaceByCode(code)
        removeKey(STORAGE_KEYS.pendingJoin)
        const nextSpaces = await listMySpaces().catch(() => readSpacesCache())
        setSpaces(nextSpaces)
        setSpacesState({ status: 'ready', error: null })
        const matched =
          (joined?.id && nextSpaces.find((s) => s.id === joined.id)) || joined
        showUndo(
          `Joined “${shortTitle(matched?.name || 'Shared Space', 28)}”.`,
          matched?.id && !matched?.isCreator
            ? () => {
                removeMemberOrLeave(matched.id)
                  .then(() => refreshSpaces())
                  .catch(() => null)
              }
            : undefined,
        )
        return matched
      },

      updateSettings: (spaceId, patch, message) => {
        const previous = spaces.find((s) => s.id === spaceId)
        if (!previous) return
        const nextSpace = { ...previous, ...patch }
        setSpaces((current) => {
          const updated = current.map((s) => (s.id === spaceId ? nextSpace : s))
          writeSpacesCache(updated, userRef.current?.id ?? null)
          return updated
        })

        const persist = (targetPatch) => {
          if (previous.localOnly || !userRef.current || !isNeonConfigured()) {
            updateSpaceSettings(spaceId, targetPatch).catch(() => null)
            return
          }
          runOrEnqueue(
            {
              entity: 'space',
              action: 'update',
              recordId: spaceId,
              payload: { spaceId, patch: targetPatch },
            },
            () => withTimeout(updateSpaceSettings(spaceId, targetPatch)),
          ).catch((error) => {
            setSpaces((current) =>
              current.map((s) => (s.id === spaceId ? previous : s)),
            )
            showUndo(error?.message || 'Only Space Admins can change these settings.')
          })
        }

        persist(patch)
        showUndo(message || 'Updated Space settings.', () => {
          const revertPatch = {}
          for (const key of Object.keys(patch)) revertPatch[key] = previous[key]
          setSpaces((current) => {
            const reverted = current.map((s) => (s.id === spaceId ? previous : s))
            writeSpacesCache(reverted, userRef.current?.id ?? null)
            return reverted
          })
          persist(revertPatch)
        })
      },

      toggleAutoBusy: (spaceId, nextVal) => {
        const previous = spaces.find((s) => s.id === spaceId)
        if (!previous) return
        const prevVal = previous.autoBusyClasses
        setSpaces((current) => {
          const updated = current.map((s) =>
            s.id === spaceId ? { ...s, autoBusyClasses: nextVal } : s,
          )
          writeSpacesCache(updated, userRef.current?.id ?? null)
          return updated
        })

        const persist = (flag) => {
          if (previous.localOnly || !userRef.current || !isNeonConfigured()) {
            updateMySpaceMembership(spaceId, { auto_busy_classes: flag }).catch(() => null)
            return
          }
          runOrEnqueue(
            {
              entity: 'space_member',
              action: 'update',
              recordId: spaceId,
              payload: { spaceId, patch: { auto_busy_classes: flag } },
            },
            () => withTimeout(updateMySpaceMembership(spaceId, { auto_busy_classes: flag })),
          ).catch(() => null)
        }

        persist(nextVal)
        showUndo(
          nextVal
            ? `Auto-Busy Class Sync turned on in “${shortTitle(previous.name, 24)}”.`
            : `Auto-Busy Class Sync paused in “${shortTitle(previous.name, 24)}”.`,
          () => {
            setSpaces((current) => {
              const reverted = current.map((s) =>
                s.id === spaceId ? { ...s, autoBusyClasses: prevVal } : s,
              )
              writeSpacesCache(reverted, userRef.current?.id ?? null)
              return reverted
            })
            persist(prevVal)
          },
        )
      },

      rotateCode: async (spaceId, revoke) => {
        try {
          const updated = await rotateInviteCode(spaceId, revoke)
          setSpaces((current) => {
            const next = current.map((s) =>
              s.id === spaceId
                ? {
                    ...s,
                    inviteCode: revoke ? updated.inviteCode : (updated.inviteCode ?? s.inviteCode),
                    inviteRevoked: updated.inviteRevoked,
                  }
                : s,
            )
            writeSpacesCache(next, userRef.current?.id ?? null)
            return next
          })
          showUndo(
            revoke
              ? 'Invite code revoked — new joins are paused.'
              : `New invite code ready${updated.inviteCode ? `: ${updated.inviteCode}` : '.'}`,
            revoke
              ? () => {
                  rotateInviteCode(spaceId, false)
                    .then(() => refreshSpaces())
                    .catch(() => null)
                }
              : undefined,
          )
        } catch (error) {
          showUndo(error?.message || 'We couldn’t update the invite code right now.')
        }
      },

      changeRole: async (spaceId, member, nextRole) => {
        const previousRole = member.role
        try {
          await setMemberRole(spaceId, member.userId, nextRole)
          showUndo(
            nextRole === 'admin'
              ? `Promoted ${member.displayName} to Co-Admin.`
              : `Changed ${member.displayName} to Member.`,
            () => {
              setMemberRole(spaceId, member.userId, previousRole).catch(() => null)
            },
          )
        } catch (error) {
          showUndo(error?.message || 'We couldn’t update that member’s role.')
          throw error
        }
      },

      removeMember: async (spaceId, member) => {
        try {
          await removeMemberOrLeave(spaceId, member.userId)
          setSpaces((current) =>
            current.map((s) =>
              s.id === spaceId
                ? { ...s, memberCount: Math.max(1, (s.memberCount || 1) - 1) }
                : s,
            ),
          )
          showUndo(`Removed ${member.displayName} from the Space.`)
        } catch (error) {
          showUndo(error?.message || 'We couldn’t remove that member right now.')
          throw error
        }
      },

      leave: async (spaceId) => {
        const leaving = spaces.find((s) => s.id === spaceId)
        try {
          await removeMemberOrLeave(spaceId)
          setSpaces((current) => current.filter((s) => s.id !== spaceId))
          clearSpaceFromLocalTasks(spaceId)
          showUndo(
            `Left “${shortTitle(leaving?.name || 'Space', 28)}”. Personal tasks stay in My Planner.`,
          )
        } catch (error) {
          showUndo(error?.message || 'We couldn’t leave that Space right now.')
          throw error
        }
      },

      removeSpace: async (spaceId) => {
        const deleting = spaces.find((s) => s.id === spaceId)
        try {
          await deleteSpace(spaceId)
          setSpaces((current) => current.filter((s) => s.id !== spaceId))
          clearSpaceFromLocalTasks(spaceId)
          showUndo(`Deleted “${shortTitle(deleting?.name || 'Space', 28)}”.`)
        } catch (error) {
          showUndo(error?.message || 'We couldn’t delete that Space right now.')
          throw error
        }
      },
    }),
    [spaces, showUndo, refreshSpaces, clearSpaceFromLocalTasks],
  )

  /* ---------- Auth Callbacks (+ Resume Pending Deep-Link Join) ---------- */

  const handleAuthenticated = async (signedUser, mode) => {
    setSpaceSessionUser(signedUser)
    setUser(signedUser)
    setAuthResolved(true)
    setLocalPreviewDismissed(true)
    setWelcomeDismissed(true)
    writeJSON(STORAGE_KEYS.localPreview, true)
    writeJSON(STORAGE_KEYS.welcomeSeen, true)
    await syncFromCloud(signedUser)

    const pendingCode = cleanInviteCode(readJSON(STORAGE_KEYS.pendingJoin, ''))
    if (pendingCode) {
      if (isValidInviteCode(pendingCode)) {
        try {
          const joined = await spaceActions.join(pendingCode)
          setJoinPrompt({ open: false, code: '', error: '', isDeepLink: false })
          setSettingsModal({
            section: 'shared_spaces',
            spaceId: joined?.id ?? null,
          })
          return
        } catch (error) {
          removeKey(STORAGE_KEYS.pendingJoin)
          setJoinPrompt({
            open: true,
            code: pendingCode,
            error: error?.message || 'We couldn’t join with that code.',
            isDeepLink: true,
          })
          return
        }
      } else {
        setJoinPrompt({ open: true, code: pendingCode, error: '', isDeepLink: true })
        return
      }
    }

    showUndo(
      mode === 'signup'
        ? `Welcome, ${signedUser.name || signedUser.email}! Cloud sync is active.`
        : `Signed in as ${signedUser.email}.`,
    )
  }

  const handleContinueLocal = () => {
    setLocalPreviewDismissed(true)
    setWelcomeDismissed(true)
    writeJSON(STORAGE_KEYS.localPreview, true)
    writeJSON(STORAGE_KEYS.welcomeSeen, true)
  }

  const handleSignOut = async () => {
    const signedOutUid = user?.id ?? null
    await signOutUser().catch(() => null)
    clearCategoryMemory(signedOutUid)
    clearReminderHistory(signedOutUid)
    clearDurationCalibration(signedOutUid)
    clearMutationQueue()
    setCategoryMemoryUser(null)
    setReminderHistoryUser(null)
    setActiveReminderTaskId(null)
    setDurationCalibrationUser(null)
    setMutationQueueUser(null)
    setSpaceSessionUser(null)
    // Clear user-specific local caches so shared browsers never flash a previous account's data.
    removeKey(STORAGE_KEYS.tasks)
    removeKey(STORAGE_KEYS.subtasks)
    removeKey(STORAGE_KEYS.commitments)
    removeKey(STORAGE_KEYS.rosterCache)
    removeKey(STORAGE_KEYS.hubFeedCache)
    removeKey(STORAGE_KEYS.hubBusyCache)
    removeKey(STORAGE_KEYS.quickAddDraft)
    removeKey(STORAGE_KEYS.smartPasteDraft)
    setTasks([])
    setSubtasks([])
    setCommitments([])
    setCalibrationPrompt(null)
    setUser(null)
    setSpaces(readSpacesCache(null))
    showUndo('Signed out and cleared cached data on this device.')
  }

  /* ---------- Profile Mutations (Immediate Save + 5s Undo) ---------- */

  const handleUpdateProfile = (patch, message) => {
    const previous = profile
    const next = normalizeProfile({ ...profile, ...patch })
    setProfile(next)
    pushPersonalOrQueue(user, { entity: 'profile', action: 'upsert', payload: next }, (uid) =>
      updateRemoteProfile(uid, next),
    )
    showUndo(message || 'Updated My Place.', () => {
      setProfile(previous)
      pushPersonalOrQueue(user, { entity: 'profile', action: 'upsert', payload: previous }, (uid) =>
        updateRemoteProfile(uid, previous),
      )
    })
  }

  /* ---------- Task Mutations (Single-Record Local-First + Neon Sync + 5s Undo) ---------- */

  const applyTaskPatch = (taskId, patch, message) => {
    const previous = tasks.find((t) => t.id === taskId)
    if (!previous) return
    const merged = { ...previous, ...patch }
    const normalizedShare = normalizeShare({
      visibility: merged.visibility,
      sharedSpaceId: merged.sharedSpaceId,
    })
    const next = {
      ...merged,
      visibility: normalizedShare.visibility,
      sharedSpaceId: normalizedShare.sharedSpaceId,
      updatedAt: new Date().toISOString(),
    }
    setTasks((current) => current.map((t) => (t.id === taskId ? next : t)))
    pushPersonalOrQueue(
      user,
      { entity: 'task', action: 'upsert', recordId: next.id, payload: next },
      (uid) => upsertRemoteTask(uid, next),
    )
    showUndo(message, () => {
      setTasks((current) => current.map((t) => (t.id === taskId ? previous : t)))
      pushPersonalOrQueue(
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
        setCalibrationPrompt({
          id: `${Date.now()}-${task.id}`,
          taskId: task.id,
          course: task.course || '',
          category: task.category || 'task',
          estimatedMinutes: task.estimatedMinutes || profile.preferredSessionMinutes || 25,
        })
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
        applyTaskPatch(
          taskId,
          { dueAt, hasTime, scheduledStart: null, scheduledEnd: null, status: 'open' },
          `Moved to ${label}.`,
        )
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
    updateShare: (taskId, choice) => {
      const task = findTask(taskId)
      if (!task) return
      const nextShare = normalizeShare(choice)
      if (sameShare(task, nextShare)) return
      const meta = describeShare(nextShare, spaces)
      const message =
        nextShare.visibility === 'private'
          ? `Set “${shortTitle(task.title, 26)}” to Private.`
          : nextShare.visibility === 'details'
            ? `Shared details with “${meta.spaceName}”.`
            : `Shared Busy block in “${meta.spaceName}”.`
      applyTaskPatch(taskId, nextShare, message)
    },
    edit: (taskId, fields) => {
      const task = findTask(taskId)
      if (task) {
        applyTaskPatch(taskId, fields, `Updated “${shortTitle(fields.title || task.title)}”.`)
      }
    },
  }

  const handleQuickAddSave = (fields) => {
    const share = normalizeShare({
      visibility: fields.visibility ?? 'private',
      sharedSpaceId: fields.sharedSpaceId ?? null,
    })
    const task = createLocalTask({
      ...fields,
      estimatedMinutes: fields.estimatedMinutes || profile.preferredSessionMinutes,
      visibility: share.visibility,
      sharedSpaceId: share.sharedSpaceId,
    })
    setTasks((current) => [task, ...current])
    pushPersonalOrQueue(
      user,
      { entity: 'task', action: 'upsert', recordId: task.id, payload: task },
      (uid) => upsertRemoteTask(uid, task),
    )
    const shareMeta = describeShare(task, spaces)
    const addedMsg =
      task.visibility === 'private'
        ? `Added “${shortTitle(task.title)}”.`
        : `Added “${shortTitle(task.title, 24)}” · ${shareMeta.label}.`
    showUndo(addedMsg, () => {
      setTasks((current) => current.filter((item) => item.id !== task.id))
      pushPersonalOrQueue(user, { entity: 'task', action: 'delete', recordId: task.id }, () =>
        deleteRemoteTask(task.id),
      )
    })
  }

  /* ---------- Auto-Scheduler Batch Apply & Relief Actions (WBS 2.3.1 & 2.3.2 + 5s Undo) ---------- */

  const openAutoSchedule = useCallback((daysCount = 3, startDate = null) => {
    setAutoScheduleModal({
      open: true,
      daysCount: Number(daysCount) || 3,
      startDate: startDate || null,
    })
  }, [])

  const closeAutoSchedule = useCallback(() => {
    setAutoScheduleModal((prev) => (prev.open ? { ...prev, open: false } : prev))
  }, [])

  const handleApplyAutoSchedule = (taskUpdates = []) => {
    if (!Array.isArray(taskUpdates) || taskUpdates.length === 0) return

    const updateById = new Map(
      taskUpdates.map((entry) => [String(entry.taskId), entry]),
    )
    const stamp = new Date().toISOString()
    const previousById = new Map()
    const nextById = new Map()

    for (const task of tasks) {
      const patch = updateById.get(String(task.id))
      if (!patch) continue
      previousById.set(task.id, task)
      // Preserve visibility & sharedSpaceId strictly untouched (`Private` stays `Private`).
      nextById.set(task.id, {
        ...task,
        scheduledStart: patch.scheduledStart,
        scheduledEnd: patch.scheduledEnd,
        updatedAt: stamp,
      })
    }

    if (nextById.size === 0) return

    setTasks((current) =>
      current.map((task) => nextById.get(task.id) ?? task),
    )

    for (const nextTask of nextById.values()) {
      pushPersonalOrQueue(
        user,
        { entity: 'task', action: 'upsert', recordId: nextTask.id, payload: nextTask },
        (uid) => upsertRemoteTask(uid, nextTask),
      )
    }

    const count = nextById.size
    showUndo(
      `Scheduled ${count} focus ${count === 1 ? 'task' : 'tasks'}.`,
      () => {
        setTasks((current) =>
          current.map((task) => previousById.get(task.id) ?? task),
        )
        for (const prevTask of previousById.values()) {
          pushPersonalOrQueue(
            user,
            { entity: 'task', action: 'upsert', recordId: prevTask.id, payload: prevTask },
            (uid) => upsertRemoteTask(uid, prevTask),
          )
        }
      },
    )
  }

  const handleShiftTaskToTomorrow = (taskId) => {
    const tomorrowIso = addDays(startOfDay(new Date()), 1).toISOString()
    taskActions.move(taskId, {
      dueAt: tomorrowIso,
      hasTime: false,
      label: 'Tomorrow',
    })
  }

  /* ---------- AI Review Batch Save & Discard (WBS 2.2.1 & 2.2.3 + 5s Undo) ---------- */

  const handleDiscardAiDraft = useCallback(
    (draftId) => {
      const removedSnapshot = removeAiDraft(draftId)
      if (!removedSnapshot) return
      showUndo('Discarded extracted draft.', () => {
        restoreAiDraft(removedSnapshot)
      })
    },
    [showUndo],
  )

  const handleApproveAiReviewSave = (draft, approvedPayloads = [], approvedCommitments = []) => {
    const safeTasks = Array.isArray(approvedPayloads) ? approvedPayloads : []
    const safeCommitments = Array.isArray(approvedCommitments) ? approvedCommitments : []
    if (safeTasks.length === 0 && safeCommitments.length === 0) return

    const removedSnapshot = draft?.id ? removeAiDraft(draft.id) : null
    const createdTasks = []
    const createdSubtasks = []
    const createdCommitments = []
    const stepsByTaskId = new Map()

    for (const payload of safeTasks) {
      const share = normalizeShare({
        visibility: payload.visibility ?? 'private',
        sharedSpaceId: payload.sharedSpaceId ?? null,
      })
      const task = createLocalTask({
        title: payload.title,
        category: payload.category || null,
        course: payload.course,
        dueAt: payload.dueAt,
        hasTime: payload.hasTime,
        estimatedMinutes: payload.estimatedMinutes || profile.preferredSessionMinutes,
        certainty: payload.certainty,
        starterStepText: payload.starterStepText || '',
        notes: payload.notes || '',
        visibility: share.visibility,
        sharedSpaceId: share.sharedSpaceId,
      })
      createdTasks.push(task)

      if (Array.isArray(payload.subtasks) && payload.subtasks.length > 0) {
        const endowedSteps = createEndowedBreakdown(task.id, payload.subtasks)
        createdSubtasks.push(...endowedSteps)
        stepsByTaskId.set(task.id, endowedSteps)
      }
    }

    for (const item of safeCommitments) {
      const commitment = createLocalCommitment({
        title: item.title,
        courseCode: item.courseCode || null,
        category: item.category || 'class',
        dayOfWeek: item.dayOfWeek,
        startTime: item.startTime,
        endTime: item.endTime,
        location: item.location || null,
        isActive: true,
        visibility: 'busy_only',
      })
      createdCommitments.push(commitment)
    }

    if (createdTasks.length > 0) {
      setTasks((current) => [...createdTasks, ...current])
    }
    if (createdSubtasks.length > 0) {
      setSubtasks((current) => [...current, ...createdSubtasks])
    }
    if (createdCommitments.length > 0) {
      setCommitments((current) => [...createdCommitments, ...current])
    }

    const syncTaskThenSubtasks = async (currentUser, task, steps) => {
      const taskMutation = {
        entity: 'task',
        action: 'upsert',
        recordId: task.id,
        payload: task,
      }
      if (!currentUser || !isNeonConfigured()) {
        enqueueMutation(taskMutation)
        for (const step of steps) {
          enqueueMutation({
            entity: 'subtask',
            action: 'upsert',
            recordId: step.id,
            payload: step,
          })
        }
        return
      }

      const taskResult = await runOrEnqueue(taskMutation, () =>
        withTimeout(upsertRemoteTask(currentUser.id, task)),
      ).catch(() => ({ queued: true }))

      for (const step of steps) {
        const stepMutation = {
          entity: 'subtask',
          action: 'upsert',
          recordId: step.id,
          payload: step,
        }
        if (taskResult?.queued) {
          enqueueMutation(stepMutation)
        } else {
          await runOrEnqueue(stepMutation, () =>
            withTimeout(upsertRemoteSubtask(currentUser.id, step)),
          ).catch(() => null)
        }
      }
    }

    for (const task of createdTasks) {
      const steps = stepsByTaskId.get(task.id) || []
      syncTaskThenSubtasks(user, task, steps)
    }

    for (const commitment of createdCommitments) {
      pushPersonalOrQueue(
        user,
        { entity: 'commitment', action: 'upsert', recordId: commitment.id, payload: commitment },
        (uid) => upsertRemoteCommitment(uid, commitment),
      )
    }

    const createdTaskIds = new Set(createdTasks.map((t) => t.id))
    const createdSubtaskIds = new Set(createdSubtasks.map((s) => s.id))
    const createdCommitmentIds = new Set(createdCommitments.map((c) => c.id))
    const summaryParts = []
    if (createdCommitments.length > 0) {
      summaryParts.push(
        `${createdCommitments.length} weekly ${createdCommitments.length === 1 ? 'item' : 'items'}`,
      )
    }
    if (createdTasks.length > 0) {
      summaryParts.push(
        `${createdTasks.length} ${createdTasks.length === 1 ? 'task' : 'tasks'}`,
      )
    }
    const toastMessage =
      createdCommitments.length === 0 && createdTasks.length === 1
        ? `Added “${shortTitle(createdTasks[0].title, 28)}” from scan/paste.`
        : `Added ${summaryParts.join(' & ')} to your planner.`

    showUndo(toastMessage, () => {
      if (createdTaskIds.size > 0) {
        setTasks((current) => current.filter((t) => !createdTaskIds.has(t.id)))
      }
      if (createdSubtaskIds.size > 0) {
        setSubtasks((current) => current.filter((s) => !createdSubtaskIds.has(s.id)))
      }
      if (createdCommitmentIds.size > 0) {
        setCommitments((current) => current.filter((c) => !createdCommitmentIds.has(c.id)))
      }
      for (const step of createdSubtasks) {
        pushPersonalOrQueue(
          user,
          { entity: 'subtask', action: 'delete', recordId: step.id },
          () => deleteRemoteSubtask(step.id),
        )
      }
      for (const task of createdTasks) {
        pushPersonalOrQueue(
          user,
          { entity: 'task', action: 'delete', recordId: task.id },
          () => deleteRemoteTask(task.id),
        )
      }
      for (const commitment of createdCommitments) {
        pushPersonalOrQueue(
          user,
          { entity: 'commitment', action: 'delete', recordId: commitment.id },
          () => deleteRemoteCommitment(commitment.id),
        )
      }
      if (removedSnapshot) {
        restoreAiDraft(removedSnapshot)
      }
    })
  }

  /* ---------- Subtask Mutations (Endowed Progress + 5s Undo) ---------- */

  const subtaskActions = {
    add: (taskId, stepTitle) => {
      const existing = subtasksForTask(subtasks, taskId)
      if (existing.length === 0) {
        const createdSteps = createEndowedBreakdown(taskId, [stepTitle])
        const createdIds = new Set(createdSteps.map((s) => s.id))
        setSubtasks((current) => [...current, ...createdSteps])
        for (const step of createdSteps) {
          pushPersonalOrQueue(
            user,
            { entity: 'subtask', action: 'upsert', recordId: step.id, payload: step },
            (uid) => upsertRemoteSubtask(uid, step),
          )
        }
        showUndo('Step 1 “Plan captured” checked off — 1 of 2 steps done!', () => {
          setSubtasks((current) => current.filter((s) => !createdIds.has(s.id)))
          for (const step of createdSteps) {
            pushPersonalOrQueue(
              user,
              { entity: 'subtask', action: 'delete', recordId: step.id },
              () => deleteRemoteSubtask(step.id),
            )
          }
        })
      } else {
        const nextOrder = existing[existing.length - 1].sortOrder + 1
        const step = createLocalSubtask({ taskId, title: stepTitle, sortOrder: nextOrder })
        setSubtasks((current) => [...current, step])
        pushPersonalOrQueue(
          user,
          { entity: 'subtask', action: 'upsert', recordId: step.id, payload: step },
          (uid) => upsertRemoteSubtask(uid, step),
        )
        showUndo(`Added step “${shortTitle(step.title, 28)}”.`, () => {
          setSubtasks((current) => current.filter((s) => s.id !== step.id))
          pushPersonalOrQueue(
            user,
            { entity: 'subtask', action: 'delete', recordId: step.id },
            () => deleteRemoteSubtask(step.id),
          )
        })
      }
    },

    toggle: (subtaskId) => {
      const previous = subtasks.find((s) => s.id === subtaskId)
      if (!previous) return
      const next = { ...previous, completed: !previous.completed }
      setSubtasks((current) => current.map((s) => (s.id === subtaskId ? next : s)))
      pushPersonalOrQueue(
        user,
        { entity: 'subtask', action: 'upsert', recordId: next.id, payload: next },
        (uid) => upsertRemoteSubtask(uid, next),
      )
      showUndo(next.completed ? 'Step checked off.' : 'Step marked unfinished.', () => {
        setSubtasks((current) => current.map((s) => (s.id === subtaskId ? previous : s)))
        pushPersonalOrQueue(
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
      pushPersonalOrQueue(user, { entity: 'subtask', action: 'delete', recordId: removed.id }, () =>
        deleteRemoteSubtask(removed.id),
      )
      showUndo(`Removed step “${shortTitle(removed.title, 28)}”.`, () => {
        setSubtasks((current) => [...current, removed])
        pushPersonalOrQueue(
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
        pushPersonalOrQueue(
          user,
          { entity: 'commitment', action: 'upsert', recordId: next.id, payload: next },
          (uid) => upsertRemoteCommitment(uid, next),
        )
        showUndo(`Updated “${shortTitle(title, 30)}”.`, () => {
          setCommitments((current) => current.map((c) => (c.id === id ? previous : c)))
          pushPersonalOrQueue(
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
          pushPersonalOrQueue(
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
              pushPersonalOrQueue(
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
      pushPersonalOrQueue(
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
          pushPersonalOrQueue(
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
      pushPersonalOrQueue(
        user,
        { entity: 'commitment', action: 'delete', recordId: removed.id },
        () => deleteRemoteCommitment(removed.id),
      )
      showUndo(`Deleted “${shortTitle(removed.title, 28)}”.`, () => {
        setCommitments((current) => [...current, removed])
        pushPersonalOrQueue(
          user,
          { entity: 'commitment', action: 'upsert', recordId: removed.id, payload: removed },
          (uid) => upsertRemoteCommitment(uid, removed),
        )
      })
    },
  }

  const openQuickAdd = useCallback((prefillOrEvent = null) => {
    const isPlainPrefill =
      prefillOrEvent &&
      typeof prefillOrEvent === 'object' &&
      !('nativeEvent' in prefillOrEvent) &&
      !('target' in prefillOrEvent)
    setQuickAddModal({ open: true, prefill: isPlainPrefill ? prefillOrEvent : null })
  }, [])
  const closeQuickAdd = useCallback(() => setQuickAddModal({ open: false, prefill: null }), [])

  const showUnauthenticatedWelcome =
    authResolved &&
    !user &&
    !welcomeDismissed &&
    !localPreviewDismissed &&
    tasks.length === 0 &&
    commitments.length === 0 &&
    !joinPrompt.open

  // Light desktop keyboard shortcuts: `q` / `n` opens Quick Add when no form field or modal is active.
  useEffect(() => {
    const handleGlobalKeyDown = (event) => {
      if (showUnauthenticatedWelcome || aboutModalOpen) return
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return
      const target = event.target
      if (
        target instanceof HTMLElement &&
        (target.isContentEditable || target.closest('input, textarea, select, [contenteditable="true"]'))
      ) {
        return
      }
      if (event.key === 'q' || event.key === 'Q' || event.key === 'n' || event.key === 'N') {
        if (quickAddModal.open || hasActiveOverlay()) return
        event.preventDefault()
        openQuickAdd()
      }
    }
    window.addEventListener('keydown', handleGlobalKeyDown)
    return () => window.removeEventListener('keydown', handleGlobalKeyDown)
  }, [openQuickAdd, quickAddModal.open, showUnauthenticatedWelcome, aboutModalOpen])
  const openSmartPaste = useCallback(
    (draftId = null) => setSmartPasteModal({ open: true, draftId }),
    [],
  )
  const closeSmartPaste = useCallback(
    () => setSmartPasteModal({ open: false, draftId: null }),
    [],
  )
  const openAiReview = useCallback((draftId) => setReviewDraftId(draftId), [])
  const closeAiReview = useCallback(() => setReviewDraftId(null), [])

  const switchQuickAddToSmartPaste = useCallback(() => {
    replaceOverlayInHistory('quick-add', 'smart-paste')
    setQuickAddModal({ open: false, prefill: null })
    setSmartPasteModal({ open: true, draftId: null })
  }, [])

  const switchQuickAddToReadyReview = useCallback(() => {
    const target =
      aiQueue.readyDrafts.find((d) => d.items.length > 0) ?? aiQueue.readyDrafts[0] ?? null
    if (!target) return
    if (target.items.length === 0) {
      replaceOverlayInHistory('quick-add', 'smart-paste')
      setQuickAddModal({ open: false, prefill: null })
      setSmartPasteModal({ open: true, draftId: target.id })
      return
    }
    replaceOverlayInHistory('quick-add', 'ai-review-preview')
    setQuickAddModal({ open: false, prefill: null })
    setReviewDraftId(target.id)
  }, [aiQueue.readyDrafts])

  const switchSmartPasteToReview = useCallback((draftId) => {
    replaceOverlayInHistory('smart-paste', 'ai-review-preview')
    setSmartPasteModal({ open: false, draftId: null })
    setReviewDraftId(draftId)
  }, [])

  const switchSmartPasteToQuickAdd = useCallback(() => {
    replaceOverlayInHistory('smart-paste', 'quick-add')
    setSmartPasteModal({ open: false, draftId: null })
    setQuickAddModal({ open: true, prefill: null })
  }, [])

  const activeReviewDraft = useMemo(
    () => (reviewDraftId ? aiQueue.drafts.find((d) => d.id === reviewDraftId) ?? null : null),
    [reviewDraftId, aiQueue.drafts],
  )
  const openSettings = useCallback(
    (section = 'my_place', spaceId = null) => setSettingsModal({ section, spaceId }),
    [],
  )
  const openSpacesSettings = useCallback(
    () => setSettingsModal({ section: 'shared_spaces', spaceId: null }),
    [],
  )
  const closeSettings = useCallback(() => setSettingsModal(null), [])
  const closeAuth = useCallback(() => setAuthModal(null), [])
  const closeJoinPrompt = useCallback(() => {
    removeKey(STORAGE_KEYS.pendingJoin)
    setJoinPrompt({ open: false, code: '', error: '', isDeepLink: false })
  }, [])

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

  const showQueuePill =
    queueSnapshot.flushing > 0 ||
    (queueSnapshot.pending > 0 && (Boolean(user) || !isOnline)) ||
    queueSnapshot.justSynced > 0

  if (maintenanceMode) {
    return (
      <div className="app-shell maintenance-shell">
        <section className="card empty-state" aria-labelledby="maintenance-heading">
          <span className="empty-illustration" aria-hidden="true">
            <BrandMarkIcon />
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

  if (showUnauthenticatedWelcome) {
    return (
      <>
        <WelcomeLandingView
          isModal={false}
          user={null}
          appVersion={appVersion}
          canUseCloud={isNeonConfigured()}
          theme={profile.theme}
          onThemeChange={(nextTheme) =>
            setProfile((current) => normalizeProfile({ ...current, theme: nextTheme }))
          }
          onGetStarted={() => setAuthModal('signup')}
          onSignIn={() => setAuthModal('signin')}
          onContinueOffline={handleContinueLocal}
          onShowToast={showUndo}
        />
        <UndoToast toast={toast} onDismiss={dismissToast} />
        {authModal && (
          <AuthSheet
            initialMode={authModal}
            onClose={closeAuth}
            onAuthenticated={handleAuthenticated}
            onContinueLocal={handleContinueLocal}
          />
        )}
      </>
    )
  }

  return (
    <div className="app-shell">
      {/* Persistent Desktop Left Navigation Rail (>=768px / >=1024px, WBS 3.5.1) */}
      <aside className="desktop-rail" aria-label="Desktop navigation">
        <div className="rail-top">
          <div className="rail-brand">
            <span className="rail-brand-mark" aria-hidden="true">
              <BrandMarkIcon />
            </span>
            <div className="rail-brand-copy">
              <span className="rail-brand-name">Huddle</span>
              <span className="rail-brand-place">
                {profile.plateEmoji ? `${profile.plateEmoji} ` : ''}
                {profile.placeName}
              </span>
            </div>
          </div>

          <button
            type="button"
            className="rail-add-btn"
            onClick={openQuickAdd}
            aria-haspopup="dialog"
            aria-label="Add a task (Shortcut: Q)"
            title="Quick add task (Q or N)"
          >
            <span className="rail-add-label">
              <AddIcon />
              <span>Add</span>
            </span>
            <kbd className="kbd-hint kbd-hint-on-primary" aria-hidden="true">
              Q
            </kbd>
          </button>

          <nav className="rail-nav" aria-label="Primary sections">
            <RailNavButton
              label="Today"
              icon={<TodayIcon />}
              active={activeTab === 'today'}
              onClick={() => switchTab('today')}
            />
            <RailNavButton
              label="My Planner"
              icon={<PlannerIcon />}
              active={activeTab === 'planner'}
              onClick={() => switchTab('planner')}
            />
            <RailNavButton
              label="Hub"
              icon={<HubIcon />}
              active={activeTab === 'hub'}
              onClick={() => switchTab('hub')}
            />
          </nav>
        </div>

        <div className="rail-footer">
          {user ? (
            <button
              type="button"
              className="rail-sync-btn is-signed-in"
              onClick={() => openSettings('my_place')}
              aria-label="Cloud sync active — open account settings"
            >
              <CloudIcon />
              <span>{isOnline ? 'Cloud synced' : 'Offline mode'}</span>
            </button>
          ) : (
            <button
              type="button"
              className="rail-sync-btn"
              onClick={() => setAuthModal('signin')}
            >
              <CloudIcon />
              <span>Sign in to sync</span>
            </button>
          )}

          <button
            type="button"
            className={`rail-nav-item${settingsModal ? ' is-active' : ''}`}
            onClick={() => openSettings('my_place')}
          >
            <span className="rail-nav-icon">
              <GearIcon />
            </span>
            <span>Settings</span>
          </button>
        </div>
      </aside>

      <div className="app-workspace">
      {showAnnouncement && (
        <div className="announcement-banner" role="region" aria-label="Announcement">
          <p className="announcement-copy">
            <span>{announcementBanner}</span>
          </p>
          <button
            type="button"
            className="icon-btn"
            onClick={handleDismissBanner}
            aria-label="Dismiss announcement"
          >
            <CloseIcon />
          </button>
        </div>
      )}

      {/* Top Bar: Active Space Plate badge + Sync/Sign-in status + Settings gear icon */}
      <header className="top-bar">
        <button
          type="button"
          className="place-chip"
          onClick={() => openSettings('my_place')}
          aria-label={`Open ${profile.placeName} settings`}
        >
          {profile.plateEmoji && <span aria-hidden="true">{profile.plateEmoji}</span>}
          <span className="place-chip-name">{profile.placeName}</span>
        </button>

        <div className="top-bar-actions">
          {user ? (
            <button
              type="button"
              className="sync-pill is-signed-in"
              onClick={() => openSettings('my_place')}
              aria-label="Cloud sync active — open account settings"
            >
              <CloudIcon />
              <span>{isOnline ? 'Synced' : 'Offline'}</span>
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
            onClick={() => openSettings('my_place')}
            aria-label="Open settings"
          >
            <GearIcon />
          </button>
        </div>
      </header>

      {/* Subtle non-blocking mutation queue pill (WBS 3.1.3) */}
      {showQueuePill && (
        <div className="queue-pill-wrap" role="status" aria-live="polite">
          <div
            className={`queue-pill${
              queueSnapshot.flushing === 0 && queueSnapshot.pending === 0 && queueSnapshot.justSynced > 0
                ? ' is-synced'
                : ''
            }`}
          >
            <span aria-hidden="true">
              {queueSnapshot.flushing > 0 ? (
                '⟳'
              ) : queueSnapshot.pending === 0 && queueSnapshot.justSynced > 0 ? (
                <CheckIcon />
              ) : (
                <CloudIcon />
              )}
            </span>
            <span>
              {queueSnapshot.flushing > 0
                ? `Syncing ${queueSnapshot.flushing} ${
                    queueSnapshot.flushing === 1 ? 'change' : 'changes'
                  }...`
                : queueSnapshot.pending > 0
                  ? `${queueSnapshot.pending} queued offline`
                  : 'All changes synced'}
            </span>
          </div>
          {isOnline && queueSnapshot.flushing === 0 && queueSnapshot.pending > 0 && (
            <button
              type="button"
              className="btn btn-quiet btn-sm"
              onClick={() => {
                const executors = buildAllExecutors(user?.id)
                if (executors) flushMutationQueue(executors, { force: true }).catch(() => null)
              }}
            >
              Sync now
            </button>
          )}
        </div>
      )}

      {/* Subtle opt-in transition reminder card (WBS 3.2.1) */}
      {(() => {
        const reminderTask =
          profile.remindersEnabled && activeReminderTaskId
            ? tasks.find(
                (t) =>
                  t.id === activeReminderTaskId &&
                  t.status !== 'done' &&
                  t.status !== 'dropped',
              ) ?? null
            : null
        if (!reminderTask) return null
        return (
          <ReminderBanner
            task={reminderTask}
            onStart={(task) => {
              setActiveReminderTaskId(null)
              taskActions.start(task.id)
            }}
            onMoveLater={(task) => {
              setActiveReminderTaskId(null)
              handleShiftTaskToTomorrow(task.id)
            }}
            onDrop={(task) => {
              setActiveReminderTaskId(null)
              taskActions.drop(task.id)
            }}
            onDismiss={(task) => {
              setActiveReminderTaskId(null)
              recordReminderDismissed(task.id)
              setTasks((current) =>
                current.map((t) =>
                  t.id === task.id
                    ? { ...t, ignoredPingCount: (Number(t.ignoredPingCount) || 0) + 1 }
                    : t,
                ),
              )
            }}
          />
        )
      })()}

      {/* Calm, non-blocking background AI parse status banner (WBS 2.2.1) */}
      {!smartPasteModal.open && !reviewDraftId && aiQueue.primaryDraft && (
        <AiParseBanner
          primaryDraft={aiQueue.primaryDraft}
          parsingCount={aiQueue.parsingDrafts.length}
          readyCount={aiQueue.readyDrafts.length}
          onOpenSmartPaste={openSmartPaste}
          onOpenReview={openAiReview}
          onDismissDraft={handleDiscardAiDraft}
        />
      )}

      <main className="app-main" id="main">
        {activeTab === 'today' && (
          <TodayScreen
            status={loadState.status}
            errorMessage={loadState.error}
            tasks={tasks}
            subtasks={subtasks}
            commitments={commitments}
            spaces={spaces}
            profile={profile}
            maxDailyMinutes={profile.maxDailyWorkloadMinutes}
            isOnline={isOnline}
            showAuthBanner={!user && !localPreviewDismissed && isNeonConfigured()}
            onOpenAuth={(mode) => setAuthModal(mode || 'signin')}
            onDismissAuthBanner={handleContinueLocal}
            onOpenSchedule={() => switchTab('planner', 'schedule')}
            onOpenAutoSchedule={openAutoSchedule}
            onOpenSpacesSettings={openSpacesSettings}
            onRetry={handleRetry}
            onAdd={openQuickAdd}
            actions={taskActions}
            subtaskActions={subtaskActions}
          />
        )}

        {activeTab === 'planner' && (
          <MyPlannerScreen
            key={plannerInitialSubView}
            initialSubView={plannerInitialSubView}
            status={loadState.status}
            errorMessage={loadState.error}
            isOnline={isOnline}
            tasks={tasks}
            subtasks={subtasks}
            commitments={commitments}
            spaces={spaces}
            defaultVisibility={profile.defaultVisibility}
            onRetry={handleRetry}
            onAddTask={openQuickAdd}
            onOpenAutoSchedule={openAutoSchedule}
            onOpenSpacesSettings={openSpacesSettings}
            taskActions={taskActions}
            subtaskActions={subtaskActions}
            commitmentActions={commitmentActions}
          />
        )}

        {activeTab === 'hub' && (
          <HubScreen
            appStatus={loadState.status}
            isOnline={isOnline}
            user={user}
            profile={profile}
            spaces={spaces}
            spacesStatus={spacesState.status}
            spacesError={spacesState.error}
            myTasks={tasks}
            myCommitments={commitments}
            spaceActions={spaceActions}
            taskActions={taskActions}
            onOpenSpaces={(spaceId) => openSettings('shared_spaces', spaceId)}
            onOpenAuth={(mode) => setAuthModal(mode || 'signin')}
            onOpenQuickAdd={openQuickAdd}
            onShowToast={showUndo}
            onRefreshSpaces={() => refreshSpaces()}
          />
        )}

        <footer className="app-footer">
          <button
            type="button"
            className="version-badge version-badge-btn"
            onClick={() => setAboutModalOpen(true)}
            aria-label={`About, Install & Releases — Huddle version ${appVersion}`}
          >
            <span aria-hidden="true">●</span> About & Install · v{appVersion}
          </button>
        </footer>
      </main>
      </div>

      {/* Optional, non-blocking actual-duration chip bar for completion calibration (WBS 3.3.1) */}
      {calibrationPrompt && (
        <div
          className="calibration-bar"
          role="region"
          aria-label="Log actual task duration (optional)"
        >
          <span className="calibration-label">Took ~</span>
          <div className="calibration-chips">
            {[15, 25, 45].map((minutes) => (
              <button
                key={minutes}
                type="button"
                className="calibration-chip"
                onClick={() => {
                  recordActualDuration({
                    course: calibrationPrompt.course,
                    category: calibrationPrompt.category,
                    estimatedMinutes: calibrationPrompt.estimatedMinutes,
                    actualMinutes: minutes,
                  })
                  setCalibrationPrompt(null)
                  showUndo(`Noted ~${minutes}m for future estimates.`)
                }}
              >
                {minutes}m
              </button>
            ))}
            <button
              type="button"
              className="calibration-chip is-skip"
              onClick={() => setCalibrationPrompt(null)}
            >
              Skip
            </button>
          </div>
        </div>
      )}

      <UndoToast toast={toast} onDismiss={dismissToast} />

      {/* Strictly 4 labeled thumb-zone bottom tabs */}
      <nav className="bottom-nav" aria-label="Main">
        <div className="bottom-nav-inner">
          <NavButton
            label="Today"
            icon={<TodayIcon />}
            active={activeTab === 'today'}
            onClick={() => switchTab('today')}
          />
          <NavButton
            label="My Planner"
            icon={<PlannerIcon />}
            active={activeTab === 'planner'}
            onClick={() => switchTab('planner')}
          />
          <NavButton
            label="Hub"
            icon={<HubIcon />}
            active={activeTab === 'hub'}
            onClick={() => switchTab('hub')}
          />
          <button
            type="button"
            className="nav-item nav-item-add"
            onClick={openQuickAdd}
            aria-haspopup="dialog"
            aria-label="Add a task"
            title="Add a task (Q)"
          >
            <span className="nav-icon">
              <AddIcon />
            </span>
            <span aria-hidden="true">Add</span>
          </button>
        </div>
      </nav>

      {quickAddModal.open && (
        <QuickAddSheet
          defaultMinutes={profile.preferredSessionMinutes}
          spaces={spaces}
          existingTasks={tasks}
          existingClasses={commitments}
          prefill={quickAddModal.prefill}
          readyAiDraftCount={aiQueue.readyDrafts.length}
          onClose={closeQuickAdd}
          onSave={handleQuickAddSave}
          onOpenSmartPaste={switchQuickAddToSmartPaste}
          onOpenReadyReview={switchQuickAddToReadyReview}
          onOpenSpacesSettings={openSpacesSettings}
        />
      )}

      {smartPasteModal.open && (
        <SmartPasteSheet
          isOnline={isOnline}
          defaultMinutes={profile.preferredSessionMinutes}
          initialDraftId={smartPasteModal.draftId}
          onClose={closeSmartPaste}
          onOpenReview={switchSmartPasteToReview}
          onSwitchToQuickAdd={switchSmartPasteToQuickAdd}
        />
      )}

      {autoScheduleModal.open && (
        <AutoScheduleSheet
          tasks={tasks}
          commitments={commitments}
          profile={profile}
          initialDaysCount={autoScheduleModal.daysCount}
          startDate={autoScheduleModal.startDate}
          onApplyPlan={handleApplyAutoSchedule}
          onShiftTaskToTomorrow={handleShiftTaskToTomorrow}
          onClose={closeAutoSchedule}
        />
      )}

      {reviewDraftId && (
        <AiReviewPreviewSheet
          draft={activeReviewDraft}
          spaces={spaces}
          existingCommitments={commitments}
          defaultMinutes={profile.preferredSessionMinutes}
          onUpdateDraft={updateAiDraft}
          onApproveSave={handleApproveAiReviewSave}
          onDiscardDraft={handleDiscardAiDraft}
          onOpenSpacesSettings={openSpacesSettings}
          onClose={closeAiReview}
        />
      )}

      {settingsModal && (
        <SettingsScreen
          initialSection={settingsModal.section}
          initialSelectedSpaceId={settingsModal.spaceId}
          status={loadState.status}
          errorMessage={loadState.error}
          isOnline={isOnline}
          profile={profile}
          user={user}
          pendingSyncCount={queueSnapshot.pending}
          appVersion={appVersion}
          spaces={spaces}
          spacesStatus={spacesState.status}
          spacesError={spacesState.error}
          tasks={tasks}
          commitments={commitments}
          spaceActions={spaceActions}
          onShowToast={showUndo}
          onClose={closeSettings}
          onRetry={handleRetry}
          onRefreshSpaces={() => refreshSpaces()}
          onUpdateProfile={handleUpdateProfile}
          onOpenAuth={(mode) => setAuthModal(mode || 'signin')}
          onOpenAbout={() => setAboutModalOpen(true)}
          onSignOut={handleSignOut}
        />
      )}

      {aboutModalOpen && (
        <WelcomeLandingView
          isModal
          user={user}
          appVersion={appVersion}
          canUseCloud={isNeonConfigured()}
          theme={profile.theme}
          onThemeChange={(nextTheme) =>
            setProfile((current) => normalizeProfile({ ...current, theme: nextTheme }))
          }
          onGetStarted={() => setAuthModal('signup')}
          onSignIn={() => setAuthModal('signin')}
          onContinueOffline={handleContinueLocal}
          onClose={() => setAboutModalOpen(false)}
          onShowToast={showUndo}
        />
      )}

      {joinPrompt.open && (
        <JoinSpaceSheet
          initialCode={joinPrompt.code}
          initialError={joinPrompt.error}
          isDeepLink={joinPrompt.isDeepLink}
          user={user}
          isOnline={isOnline}
          onClose={closeJoinPrompt}
          onJoin={async (code) => {
            const joined = await spaceActions.join(code)
            setJoinPrompt({ open: false, code: '', error: '', isDeepLink: false })
            setSettingsModal({
              section: 'shared_spaces',
              spaceId: joined?.id ?? null,
            })
          }}
          onRequireAuth={(code) => {
            spaceActions.rememberPendingJoin(code)
            setJoinPrompt((prev) => ({ ...prev, open: false, code }))
            setAuthModal('signin')
          }}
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

function RailNavButton({ label, icon, active, onClick }) {
  return (
    <button
      type="button"
      className={`rail-nav-item${active ? ' is-active' : ''}`}
      aria-current={active ? 'page' : undefined}
      onClick={onClick}
    >
      <span className="rail-nav-icon">{icon}</span>
      <span>{label}</span>
    </button>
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
