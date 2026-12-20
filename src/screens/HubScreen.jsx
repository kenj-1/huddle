import { useCallback, useEffect, useMemo, useState } from 'react'
import CommonTimeSheet from '../components/CommonTimeSheet'
import CreateSpaceSheet from '../components/CreateSpaceSheet'
import HubBlockDetailSheet from '../components/HubBlockDetailSheet'
import HubWeekGrid from '../components/HubWeekGrid'
import JoinSpaceSheet from '../components/JoinSpaceSheet'
import MobileCalendarView from '../components/MobileCalendarView'
import ShareVisibilitySheet, { ShareVisibilityPill } from '../components/ShareVisibilitySheet'
import {
  getHubBusyClasses,
  getHubFeed,
  getSpaceRoster,
  readRosterCache,
  togglePinTask,
} from '../services/spaceService'
import { findCommonFreeWindows } from '../utils/commonTimeFinder'
import {
  buildMemberLaneMap,
  getMemberLane,
  startOfWeekSunday,
} from '../utils/hubGridHelpers'
import {
  addDays,
  clockToMinutes,
  formatDayLabel,
  formatDue,
  formatLongDate,
  formatMinutes,
  formatTime,
  formatTimeRange,
  isSameDay,
  normalizeClockTime,
  startOfDay,
  toDateKey,
} from '../utils/dates'
import { ROLE_META, themeSwatch } from '../utils/spaceModel'
import { readJSON, STORAGE_KEYS, writeJSON } from '../utils/storage'
import { DEFAULT_ESTIMATE_MINUTES } from '../utils/taskModel'

function normalizeHubStatus(raw) {
  const status = String(raw ?? '').toLowerCase()
  if (['done', 'completed', 'complete'].includes(status)) return 'done'
  if (['dropped', 'not_doing', 'cancelled', 'canceled', 'archived'].includes(status)) {
    return 'dropped'
  }
  if (['started', 'in_progress', 'doing'].includes(status)) return 'started'
  return 'open'
}

function normalizeHubFeedItem(row, { currentUserId, rosterMap, localTaskMap, pinOverrides }) {
  const id = String(row.id ?? row.task_id ?? '')
  const ownerId = String(row.owner_id ?? row.ownerId ?? row.user_id ?? '')
  const isMine =
    typeof row.is_mine === 'boolean'
      ? row.is_mine
      : Boolean(currentUserId && ownerId && ownerId === String(currentUserId))
  const localTask = isMine ? localTaskMap.get(id) : null
  const member = rosterMap.get(ownerId)

  const visibility =
    (localTask?.visibility ?? row.visibility) === 'details' ? 'details' : 'busy_only'
  const status = localTask ? localTask.status : normalizeHubStatus(row.status)
  const certainty = (localTask?.certainty ?? row.certainty) === 'maybe' ? 'maybe' : 'confirmed'

  const dueAt = localTask ? localTask.dueAt : (row.due_at ?? row.due_date ?? null)
  const schedStart = localTask
    ? localTask.scheduledStart
    : (row.scheduled_start ?? row.scheduledStart ?? null)
  const schedEnd = localTask
    ? localTask.scheduledEnd
    : (row.scheduled_end ?? row.scheduledEnd ?? null)
  const estimatedMinutes =
    Number(localTask?.estimatedMinutes ?? row.estimated_minutes ?? row.estimatedMinutes) ||
    DEFAULT_ESTIMATE_MINUTES

  let hasTime = false
  if (localTask) {
    hasTime = Boolean(localTask.hasTime || localTask.scheduledStart)
  } else if (typeof row.has_time === 'boolean') {
    hasTime = row.has_time
  } else if (schedStart) {
    hasTime = true
  } else if (dueAt) {
    const parsed = new Date(dueAt)
    hasTime = !Number.isNaN(parsed.getTime()) && (parsed.getHours() !== 0 || parsed.getMinutes() !== 0)
  }

  // SECURITY.md §1: Never expose private titles, courses, or details on non-owned `busy_only` blocks.
  const rawTitle = localTask?.title ?? row.display_title ?? row.title ?? ''
  const displayTitle =
    visibility === 'details'
      ? String(rawTitle || 'Shared plan')
      : isMine && localTask?.title
        ? localTask.title
        : 'Busy'

  const rawCourse =
    visibility === 'details'
      ? (localTask?.course ?? row.course_or_subject ?? row.course_or_tag ?? row.course ?? null)
      : null

  const basePinned = Boolean(row.is_pinned ?? row.isPinned ?? localTask?.isPinned)
  const isPinned =
    visibility === 'details'
      ? (pinOverrides[id] !== undefined ? pinOverrides[id] : basePinned)
      : false

  const anchorRaw = schedStart || dueAt || null
  const anchorDate = anchorRaw ? new Date(anchorRaw) : null
  const validAnchor = anchorDate && !Number.isNaN(anchorDate.getTime()) ? anchorDate : null

  let sortMinutes = 24 * 60 + 30
  if (schedStart && validAnchor) {
    sortMinutes = validAnchor.getHours() * 60 + validAnchor.getMinutes()
  } else if (hasTime && validAnchor) {
    sortMinutes = validAnchor.getHours() * 60 + validAnchor.getMinutes()
  }

  return {
    kind: 'task',
    id,
    ownerId,
    ownerName:
      String(
        row.owner_name ??
          row.display_name ??
          row.author_name ??
          member?.displayName ??
          (isMine ? 'You' : 'Member'),
      ).trim() || 'Member',
    ownerEmoji:
      String(
        row.owner_emoji ?? row.plate_emoji ?? row.emoji ?? member?.emoji ?? '🙂',
      ).trim() || '🙂',
    isMine,
    visibility,
    displayTitle,
    course: typeof rawCourse === 'string' && rawCourse.trim() ? rawCourse.trim() : null,
    status,
    certainty,
    isPinned,
    dueAt,
    hasTime,
    estimatedMinutes,
    scheduledStart: schedStart,
    scheduledEnd: schedEnd,
    dateKey: validAnchor ? toDateKey(validAnchor) : '',
    sortMinutes,
  }
}

function normalizeBusyClassItem(row, { currentUserId, rosterMap, localCommitmentMap }) {
  const id = String(row.id ?? row.commitment_id ?? `${row.owner_id}-${row.day_of_week}-${row.start_time}`)
  const ownerId = String(row.owner_id ?? row.ownerId ?? row.user_id ?? row.member_id ?? '')
  const isMine =
    typeof row.is_mine === 'boolean'
      ? row.is_mine
      : Boolean(currentUserId && ownerId && ownerId === String(currentUserId))
  const member = rosterMap.get(ownerId)
  const localItem = isMine ? localCommitmentMap.get(id) : null

  const startTime = normalizeClockTime(row.start_time ?? row.startTime, '09:00')
  const endTime = normalizeClockTime(row.end_time ?? row.endTime, '10:30')

  return {
    kind: 'busy_class',
    id: `class:${id}`,
    rawId: id,
    ownerId,
    ownerName:
      String(
        row.owner_name ??
          row.display_name ??
          member?.displayName ??
          (isMine ? 'You' : 'Member'),
      ).trim() || 'Member',
    ownerEmoji:
      String(
        row.owner_emoji ?? row.plate_emoji ?? row.emoji ?? member?.emoji ?? '🙂',
      ).trim() || '🙂',
    isMine,
    dayOfWeek: Math.min(6, Math.max(0, Number(row.day_of_week ?? row.dayOfWeek ?? 0))),
    startTime,
    endTime,
    ownTitle: isMine && localItem?.title ? localItem.title : null,
    ownCourseCode: isMine && localItem?.courseCode ? localItem.courseCode : null,
    ownLocation: isMine && localItem?.location ? localItem.location : null,
    sortMinutes: clockToMinutes(startTime, 9 * 60),
  }
}

/**
 * Live Hub Planner Screen (WBS 2.1.1, 2.1.3 & 2.1.4).
 * - Space Switcher Header with emoji, name, member count, theme accent, manual Refresh, and ⚙️ Manage Space.
 * - Horizontal Member Strip showing role & Auto-Busy cue + calm 1-tap Auto-Busy prompt if user has classes.
 * - Pinned Group Events Banner + Space Admin 1-tap Pin / Unpin toggle (optimistic + 5s Undo toast).
 * - Centralized `[ Week | Month ]` `MobileCalendarView` + Selected Day Agenda with strict privacy separation
 *   (`Share Details` vs. anonymous `🕒 Busy` / `📚 Busy (Class)`).
 * - Filter pill bar (`All`, `Shared Events`, `Busy Blocks`, or specific member) + `✨ Find a Common Time`.
 * - Implements all 5 mandatory UI states (Empty spaces, Empty day, Loading skeleton, Offline cached, Error + Retry).
 */
export default function HubScreen({
  appStatus = 'ready',
  isOnline,
  user,
  profile,
  spaces = [],
  spacesStatus = 'ready',
  spacesError = null,
  myTasks = [],
  myCommitments = [],
  spaceActions,
  taskActions,
  onOpenSpaces,
  onOpenAuth,
  onOpenQuickAdd,
  onShowToast,
  onRefreshSpaces,
}) {
  const [selectedSpaceId, setSelectedSpaceId] = useState(
    () => readJSON(STORAGE_KEYS.selectedSpaceId, null) || spaces[0]?.id || null,
  )
  const [selectedDate, setSelectedDate] = useState(() => startOfDay(new Date()))
  const [viewMode, setViewMode] = useState('week') // 'week' | 'month' | 'agenda'
  const [showCommonFree, setShowCommonFree] = useState(false)
  const [selectedBlock, setSelectedBlock] = useState(null)
  const [filterMode, setFilterMode] = useState('all') // 'all' | 'events' | 'busy' | `member:${id}`
  const [hubBySpace, setHubBySpace] = useState({})
  const [pinOverrides, setPinOverrides] = useState({})
  const [refreshing, setRefreshing] = useState(false)
  const [commonTimeOpen, setCommonTimeOpen] = useState(false)
  const [createSheetOpen, setCreateSheetOpen] = useState(false)
  const [joinSheetOpen, setJoinSheetOpen] = useState(false)
  const [shareTargetId, setShareTargetId] = useState(null)

  const now = useMemo(() => new Date(), [])
  const activeSpace =
    spaces.find((space) => space.id === selectedSpaceId) ?? spaces[0] ?? null

  useEffect(() => {
    if (activeSpace?.id) {
      writeJSON(STORAGE_KEYS.selectedSpaceId, activeSpace.id)
    }
  }, [activeSpace?.id])

  const fetchHubDataForSpace = useCallback(
    async (spaceId) => {
      const [roster, feed, busyClasses] = await Promise.all([
        getSpaceRoster(spaceId),
        getHubFeed(spaceId),
        getHubBusyClasses(spaceId),
      ])
      spaceActions?.syncMemberCount?.(spaceId, roster.length)
      return { roster, feed, busyClasses }
    },
    [spaceActions],
  )

  const activeSpaceId = activeSpace?.id ?? null
  const hasLoadedActiveHub = Boolean(activeSpaceId && hubBySpace[activeSpaceId])

  // Fetch only on mount or space switch (zero background polling).
  useEffect(() => {
    if (!activeSpaceId || hasLoadedActiveHub) return undefined
    let cancelled = false
    ;(async () => {
      try {
        const payload = await fetchHubDataForSpace(activeSpaceId)
        if (cancelled) return
        setHubBySpace((prev) => ({
          ...prev,
          [activeSpaceId]: { status: 'ready', ...payload, error: '' },
        }))
      } catch (error) {
        if (cancelled) return
        setHubBySpace((prev) => ({
          ...prev,
          [activeSpaceId]: {
            status: 'error',
            roster: readRosterCache(activeSpaceId) ?? [],
            feed: [],
            busyClasses: [],
            error: error?.message || 'We couldn’t refresh this Hub right now.',
          },
        }))
      }
    })()
    return () => {
      cancelled = true
    }
  }, [activeSpaceId, hasLoadedActiveHub, fetchHubDataForSpace])

  const handleManualRefresh = async () => {
    if (!activeSpaceId || refreshing) return
    setRefreshing(true)
    try {
      await onRefreshSpaces?.()
      const payload = await fetchHubDataForSpace(activeSpaceId)
      setHubBySpace((prev) => ({
        ...prev,
        [activeSpaceId]: { status: 'ready', ...payload, error: '' },
      }))
    } catch (error) {
      setHubBySpace((prev) => ({
        ...prev,
        [activeSpaceId]: {
          status: 'error',
          roster: prev[activeSpaceId]?.roster ?? readRosterCache(activeSpaceId) ?? [],
          feed: prev[activeSpaceId]?.feed ?? [],
          busyClasses: prev[activeSpaceId]?.busyClasses ?? [],
          error: error?.message || 'We couldn’t refresh this Hub right now.',
        },
      }))
    } finally {
      setRefreshing(false)
    }
  }

  const currentUserId = user?.id ? String(user.id) : 'local-preview'
  const activeHubEntry = activeSpaceId
    ? (hubBySpace[activeSpaceId] ?? {
        status: 'loading',
        roster: readRosterCache(activeSpaceId) ?? [],
        feed: [],
        busyClasses: [],
        error: '',
      })
    : { status: 'ready', roster: [], feed: [], busyClasses: [], error: '' }

  // Ensure current user has a roster chip with their My Place sleep guardrails if roster cache is empty offline.
  const effectiveRoster = useMemo(() => {
    if (!activeSpace) return []
    const base = activeHubEntry.roster || []
    if (base.length > 0) {
      return base.map((m) =>
        m.isMe
          ? {
              ...m,
              sleepStart: profile?.sleepStart || m.sleepStart || '23:00',
              sleepEnd: profile?.sleepEnd || m.sleepEnd || '07:00',
              autoBusyClasses: activeSpace.autoBusyClasses,
            }
          : m,
      )
    }
    return [
      {
        userId: currentUserId,
        displayName: user?.name || user?.email?.split('@')[0] || profile?.placeName || 'You',
        emoji: profile?.plateEmoji || '🌿',
        role: activeSpace.myRole || 'member',
        autoBusyClasses: activeSpace.autoBusyClasses,
        sleepStart: profile?.sleepStart || '23:00',
        sleepEnd: profile?.sleepEnd || '07:00',
        isMe: true,
      },
    ]
  }, [activeSpace, activeHubEntry.roster, currentUserId, user, profile])

  const rosterMap = useMemo(
    () => new Map(effectiveRoster.map((m) => [String(m.userId), m])),
    [effectiveRoster],
  )

  const localTaskMap = useMemo(
    () => new Map(myTasks.map((t) => [String(t.id), t])),
    [myTasks],
  )

  const localCommitmentMap = useMemo(
    () => new Map(myCommitments.map((c) => [String(c.id), c])),
    [myCommitments],
  )

  // Merge remote Hub feed with optimistic local tasks shared to this Space (zero duplicates).
  const mergedHubTasks = useMemo(() => {
    if (!activeSpace) return []
    const byId = new Map()

    for (const rawRow of activeHubEntry.feed || []) {
      const normalized = normalizeHubFeedItem(rawRow, {
        currentUserId,
        rosterMap,
        localTaskMap,
        pinOverrides,
      })
      // If user switched their own task back to private or another space locally, honor optimistic state immediately.
      if (normalized.isMine && localTaskMap.has(normalized.id)) {
        const local = localTaskMap.get(normalized.id)
        if (local.visibility === 'private' || local.sharedSpaceId !== activeSpace.id) {
          continue
        }
      }
      if (normalized.status !== 'dropped') byId.set(normalized.id, normalized)
    }

    // Add any local tasks newly shared to this space that haven't round-tripped to the RPC yet.
    for (const local of myTasks) {
      if (
        local.sharedSpaceId === activeSpace.id &&
        local.visibility !== 'private' &&
        local.status !== 'dropped' &&
        !byId.has(String(local.id))
      ) {
        const item = normalizeHubFeedItem(
          {
            id: local.id,
            owner_id: currentUserId,
            is_mine: true,
            visibility: local.visibility,
            display_title: local.title,
            course_or_subject: local.course,
            status: local.status,
            certainty: local.certainty,
            is_pinned: local.isPinned,
            due_at: local.dueAt,
            has_time: local.hasTime,
            estimated_minutes: local.estimatedMinutes,
            scheduled_start: local.scheduledStart,
            scheduled_end: local.scheduledEnd,
          },
          { currentUserId, rosterMap, localTaskMap, pinOverrides },
        )
        byId.set(item.id, item)
      }
    }

    return Array.from(byId.values())
  }, [activeSpace, activeHubEntry.feed, currentUserId, rosterMap, localTaskMap, myTasks, pinOverrides])

  // Merge remote Auto-Busy classes with optimistic own active commitments when Auto-Busy is enabled for this Space.
  const mergedBusyClasses = useMemo(() => {
    if (!activeSpace) return []
    const byId = new Map()

    for (const raw of activeHubEntry.busyClasses || []) {
      const normalized = normalizeBusyClassItem(raw, {
        currentUserId,
        rosterMap,
        localCommitmentMap,
      })
      if (normalized.isMine && !activeSpace.autoBusyClasses) continue
      byId.set(normalized.rawId, normalized)
    }

    if (activeSpace.autoBusyClasses) {
      for (const local of myCommitments) {
        if (!local.isActive) continue
        if (local.visibility === 'private') continue
        const key = String(local.id)
        if (!byId.has(key)) {
          byId.set(
            key,
            normalizeBusyClassItem(
              {
                id: local.id,
                owner_id: currentUserId,
                is_mine: true,
                day_of_week: local.dayOfWeek,
                start_time: local.startTime,
                end_time: local.endTime,
              },
              { currentUserId, rosterMap, localCommitmentMap },
            ),
          )
        }
      }
    }

    return Array.from(byId.values())
  }, [activeSpace, activeHubEntry.busyClasses, currentUserId, rosterMap, localCommitmentMap, myCommitments])

  const pinnedEvents = useMemo(
    () =>
      mergedHubTasks.filter(
        (item) => item.visibility === 'details' && item.isPinned && item.status !== 'done',
      ),
    [mergedHubTasks],
  )

  // Calendar bucketing for fast O(1) day summaries.
  const tasksByDateKey = useMemo(() => {
    const map = new Map()
    for (const item of mergedHubTasks) {
      if (!item.dateKey) continue
      if (!map.has(item.dateKey)) map.set(item.dateKey, [])
      map.get(item.dateKey).push(item)
    }
    return map
  }, [mergedHubTasks])

  const busyClassesByDow = useMemo(() => {
    const map = new Map()
    for (let d = 0; d < 7; d += 1) map.set(d, [])
    for (const cls of mergedBusyClasses) {
      map.get(cls.dayOfWeek)?.push(cls)
    }
    return map
  }, [mergedBusyClasses])

  const activeMemberFilterId = filterMode.startsWith('member:')
    ? filterMode.slice('member:'.length)
    : null

  const laneMap = useMemo(
    () => buildMemberLaneMap(effectiveRoster),
    [effectiveRoster],
  )

  const visibleRoster = useMemo(
    () =>
      activeMemberFilterId
        ? effectiveRoster.filter((m) => String(m.userId) === activeMemberFilterId)
        : effectiveRoster,
    [effectiveRoster, activeMemberFilterId],
  )

  // Live member availability status at current clock time (multi-cue legend badge).
  const memberLiveStatus = useMemo(() => {
    const map = new Map()
    const todayKey = toDateKey(now)
    const todayDow = now.getDay()
    const nowMin = now.getHours() * 60 + now.getMinutes()

    for (const member of effectiveRoster) {
      const uid = String(member.userId)
      const inClassNow = mergedBusyClasses.some((cls) => {
        if (String(cls.ownerId) !== uid || cls.dayOfWeek !== todayDow) return false
        const s = clockToMinutes(cls.startTime, 0)
        const e = clockToMinutes(cls.endTime, 0)
        return nowMin >= s && nowMin < e
      })
      if (inClassNow) {
        map.set(uid, 'In Class')
        continue
      }
      const busyTaskNow = mergedHubTasks.some((t) => {
        if (String(t.ownerId) !== uid || t.dateKey !== todayKey || t.status === 'done') return false
        if (t.scheduledStart && t.scheduledEnd) {
          const s = new Date(t.scheduledStart)
          const e = new Date(t.scheduledEnd)
          return now >= s && now < e
        }
        return false
      })
      map.set(uid, busyTaskNow ? 'Busy' : 'Free')
    }
    return map
  }, [effectiveRoster, mergedBusyClasses, mergedHubTasks, now])

  // Optional Common Free Windows overlay on Week Grid (pure client-side via commonTimeFinder.js).
  const commonWeekWindows = useMemo(() => {
    if (!showCommonFree || viewMode !== 'week') return []
    const weekStart = startOfWeekSunday(selectedDate)
    const result = findCommonFreeWindows({
      roster: visibleRoster,
      hubTasks: mergedHubTasks,
      busyClasses: mergedBusyClasses,
      startDate: weekStart,
      daysCount: 7,
      minDurationMinutes: 30,
      now,
    })
    return result.windows || []
  }, [showCommonFree, viewMode, selectedDate, visibleRoster, mergedHubTasks, mergedBusyClasses, now])

  const matchesActiveFilter = useCallback(
    (item) => {
      if (activeMemberFilterId && item.ownerId !== activeMemberFilterId) return false
      if (filterMode === 'events') return item.kind === 'task' && item.visibility === 'details'
      if (filterMode === 'busy') {
        return item.kind === 'busy_class' || item.visibility === 'busy_only'
      }
      return true
    },
    [activeMemberFilterId, filterMode],
  )

  const getCalendarDaySummary = useCallback(
    (day, dateKey) => {
      const dayTasks = (tasksByDateKey.get(dateKey) || []).filter(matchesActiveFilter)
      const dayClasses = (busyClassesByDow.get(day.getDay()) || []).filter(matchesActiveFilter)
      const detailCount = dayTasks.filter((t) => t.visibility === 'details').length
      const busyTaskCount = dayTasks.filter((t) => t.visibility === 'busy_only').length
      const busyCount = busyTaskCount + dayClasses.length
      return {
        detailCount,
        busyCount,
        totalCount: detailCount + busyCount,
        hasPinned: dayTasks.some((t) => t.isPinned),
      }
    },
    [tasksByDateKey, busyClassesByDow, matchesActiveFilter],
  )

  const selectedDateKey = toDateKey(selectedDate)
  const selectedAgendaItems = useMemo(() => {
    const tasksOnDay = (tasksByDateKey.get(selectedDateKey) || []).filter(matchesActiveFilter)
    const classesOnDay = (busyClassesByDow.get(selectedDate.getDay()) || []).filter(
      matchesActiveFilter,
    )
    const combined = [...tasksOnDay, ...classesOnDay]
    combined.sort((a, b) => {
      if (a.isPinned && !b.isPinned) return -1
      if (!a.isPinned && b.isPinned) return 1
      return a.sortMinutes - b.sortMinutes
    })
    return combined
  }, [tasksByDateKey, busyClassesByDow, selectedDate, selectedDateKey, matchesActiveFilter])

  const hasMyActiveClasses = useMemo(
    () => myCommitments.some((c) => c.isActive),
    [myCommitments],
  )
  const showAutoBusyNudge = Boolean(
    activeSpace && hasMyActiveClasses && !activeSpace.autoBusyClasses,
  )

  const handleTogglePin = async (taskItem) => {
    if (!activeSpace?.isAdmin || taskItem.visibility !== 'details') return
    const nextPinned = !taskItem.isPinned
    const prevPinned = taskItem.isPinned
    setPinOverrides((prev) => ({ ...prev, [taskItem.id]: nextPinned }))

    try {
      await togglePinTask(taskItem.id, nextPinned)
      onShowToast?.(
        nextPinned
          ? `Pinned “${taskItem.displayTitle.slice(0, 28)}” for the group.`
          : `Unpinned “${taskItem.displayTitle.slice(0, 28)}”.`,
        () => {
          setPinOverrides((prev) => ({ ...prev, [taskItem.id]: prevPinned }))
          togglePinTask(taskItem.id, prevPinned).catch(() => null)
        },
      )
    } catch (error) {
      setPinOverrides((prev) => ({ ...prev, [taskItem.id]: prevPinned }))
      onShowToast?.(error?.message || 'We couldn’t update that pin right now.')
    }
  }

  const handleSharePlanOnSelectedDay = () => {
    if (!activeSpace) return
    onOpenQuickAdd?.({
      dueAt: startOfDay(selectedDate).toISOString(),
      hasTime: false,
      sharedSpaceId: activeSpace.id,
      visibility: activeSpace.defaultVisibility || 'details',
      slotLabel: formatDayLabel(selectedDate, now),
    })
  }

  const handleSelectSpace = (spaceId) => {
    setSelectedSpaceId(spaceId)
    setFilterMode('all')
  }

  /* ---------- State 1: Initial Loading ---------- */
  if ((appStatus === 'loading' || spacesStatus === 'loading') && spaces.length === 0) {
    return (
      <div className="screen" aria-busy="true">
        <header className="screen-header">
          <div>
            <p className="screen-date">Shared Spaces</p>
            <h1 className="screen-title">Hub</h1>
          </div>
        </header>
        <p className="visually-hidden" role="status">
          Loading Shared Hub…
        </p>
        <div className="skeleton skeleton-bar" aria-hidden="true" />
        <div className="skeleton skeleton-card" aria-hidden="true" />
        <div className="skeleton skeleton-row" aria-hidden="true" />
      </div>
    )
  }

  /* ---------- State 2: Empty (0 Shared Spaces) ---------- */
  if (spaces.length === 0) {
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
              <p>Connect to sync cloud Spaces, or preview a Space locally on this device.</p>
            </div>
          </div>
        )}

        {spacesStatus === 'error' && (
          <div className="notice notice-error" role="alert">
            <span className="notice-icon" aria-hidden="true">
              ⟳
            </span>
            <div>
              <p className="notice-title">Couldn’t reach Hub right now</p>
              <p>{spacesError || 'Check your connection and try again.'}</p>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={onRefreshSpaces}
              >
                Retry
              </button>
            </div>
          </div>
        )}

        <section className="card empty-state" aria-labelledby="hub-zero-spaces">
          <span className="empty-illustration" aria-hidden="true">
            🤝
          </span>
          <h2 id="hub-zero-spaces" className="empty-title">
            Coordinate without oversharing
          </h2>
          <p className="empty-body">
            Create a Shared Space for your thesis group, org, or friends — Busy Only privacy keeps personal task titles hidden while making common free time effortless to spot.
          </p>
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

        {createSheetOpen && (
          <CreateSpaceSheet
            user={user}
            isOnline={isOnline}
            onClose={() => setCreateSheetOpen(false)}
            onCreate={async (fields) => {
              const created = await spaceActions.create(fields)
              if (created?.id) setSelectedSpaceId(created.id)
            }}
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
            onJoin={async (code) => {
              const joined = await spaceActions.join(code)
              if (joined?.id) setSelectedSpaceId(joined.id)
            }}
            onRequireAuth={(code) => {
              spaceActions.rememberPendingJoin(code)
              setJoinSheetOpen(false)
              onOpenAuth?.('signin')
            }}
          />
        )}
      </div>
    )
  }

  const accentHex = themeSwatch(activeSpace.theme)
  const effectiveMemberCount = Math.max(
    activeSpace.memberCount || 1,
    effectiveRoster.length || 0,
  )

  return (
    <div className="screen">
      {/* Space Switcher Header */}
      <header className="hub-header" style={{ '--hub-accent': accentHex }}>
        <div className="hub-header-top">
          <div className="hub-title-block">
            <p className="screen-date">
              Hub Planner · {effectiveMemberCount}/{activeSpace.memberCap} members
            </p>
            <h1 className="screen-title hub-space-heading">
              <span aria-hidden="true">{activeSpace.emoji}</span>{' '}
              <span>{activeSpace.name}</span>
            </h1>
          </div>

          <div className="hub-header-actions">
            <button
              type="button"
              className="icon-btn gear-btn"
              onClick={handleManualRefresh}
              disabled={refreshing}
              aria-label={refreshing ? 'Refreshing Hub' : 'Refresh Hub'}
            >
              <span aria-hidden="true">⟳</span>
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => onOpenSpaces(activeSpace.id)}
            >
              <span aria-hidden="true">⚙️</span> Manage Space
            </button>
          </div>
        </div>

        {/* Multi-Space Switcher Pills */}
        {spaces.length > 1 && (
          <nav aria-label="Switch Shared Space">
            <div className="space-strip">
              {spaces.map((space) => {
                const active = space.id === activeSpace.id
                return (
                  <button
                    key={space.id}
                    type="button"
                    className={`space-selector-pill${active ? ' is-active' : ''}`}
                    aria-pressed={active}
                    onClick={() => handleSelectSpace(space.id)}
                  >
                    <span
                      className="theme-swatch"
                      style={{ backgroundColor: themeSwatch(space.theme) }}
                      aria-hidden="true"
                    />
                    <span aria-hidden="true">{space.emoji}</span>
                    <span className="space-selector-name">{space.name}</span>
                  </button>
                )
              })}
            </div>
          </nav>
        )}

        <div className="hub-accent-bar" aria-hidden="true" />
      </header>

      {/* State: Offline Banner */}
      {!isOnline && (
        <div className="notice notice-offline" role="status">
          <span className="notice-icon" aria-hidden="true">
            ☁︎
          </span>
          <div>
            <p className="notice-title">You’re offline</p>
            <p>
              Showing your cached Hub snapshot. Plans you share queue locally and publish when reconnected.
            </p>
          </div>
        </div>
      )}

      {/* State: Error Banner with Retry */}
      {(spacesStatus === 'error' || activeHubEntry.status === 'error') && (
        <div className="notice notice-error" role="alert">
          <span className="notice-icon" aria-hidden="true">
            ⟳
          </span>
          <div>
            <p className="notice-title">Couldn’t refresh {activeSpace.name}</p>
            <p>
              {activeHubEntry.error ||
                spacesError ||
                'Check your connection and tap Retry.'}
            </p>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={handleManualRefresh}
            >
              Retry
            </button>
          </div>
        </div>
      )}

      {/* Primary Group Coordination Action: Find a Common Time */}
      <div className="two-col">
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => setCommonTimeOpen(true)}
        >
          <span aria-hidden="true">✨</span> Find a Common Time
        </button>
        <button
          type="button"
          className="btn btn-secondary"
          onClick={handleSharePlanOnSelectedDay}
        >
          <span aria-hidden="true">+</span> Share a Plan
        </button>
      </div>

      {/* Member Color Legend & Filter Strip (Multi-Cue, WCAG 4.5:1) */}
      <section className="section" aria-label="Space members legend and filter">
        <div className="space-strip hub-legend-strip">
          <button
            type="button"
            className={`hub-legend-pill${!activeMemberFilterId ? ' is-selected' : ''}`}
            aria-pressed={!activeMemberFilterId}
            onClick={() => setFilterMode('all')}
          >
            <span className="hub-lane-dot hub-lane-dot-all" aria-hidden="true" />
            <span>All Members</span>
          </button>

          {effectiveRoster.map((member) => {
            const memberFilterKey = `member:${member.userId}`
            const selected = filterMode === memberFilterKey
            const lane = getMemberLane(laneMap, member.userId)
            const liveText = memberLiveStatus.get(String(member.userId)) || 'Free'
            const isAdminMember = member.role === 'creator' || member.role === 'admin'
            const roleInfo = ROLE_META[member.role] ?? ROLE_META.member
            return (
              <button
                key={member.userId}
                type="button"
                className={`hub-legend-pill${selected ? ' is-selected' : ''}`}
                style={{
                  '--pill-bg': `var(${lane.bgVar})`,
                  '--pill-fg': `var(${lane.fgVar})`,
                  '--pill-dot': `var(${lane.dotVar})`,
                }}
                aria-pressed={selected}
                onClick={() =>
                  setFilterMode((cur) => (cur === memberFilterKey ? 'all' : memberFilterKey))
                }
              >
                <span className="hub-lane-dot" aria-hidden="true" />
                <span className="hub-legend-avatar" aria-hidden="true">
                  {member.emoji || String(member.displayName || 'M').slice(0, 1).toUpperCase()}
                </span>
                <span className="hub-legend-copy">
                  <span className="hub-legend-name">
                    {member.displayName}
                    {member.isMe ? ' (You)' : ''}
                  </span>
                  <span className="hub-legend-meta">
                    {liveText} · {isAdminMember ? 'Admin' : roleInfo.label || 'Member'}
                  </span>
                </span>
              </button>
            )
          })}
        </div>

        {/* Calm 1-tap prompt when user has classes & Auto-Busy is paused for this Space */}
        {showAutoBusyNudge && (
          <div className="card hub-autobusy-prompt">
            <div>
              <p className="switch-title">Share your class hours as Busy?</p>
              <p className="switch-desc">
                Turn on Auto-Busy Class Sync for {activeSpace.name} so teammates see anonymous “Busy” blocks — never class names or rooms.
              </p>
            </div>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => spaceActions.toggleAutoBusy(activeSpace.id, true)}
            >
              Turn on Auto-Busy
            </button>
          </div>
        )}
      </section>

      {/* Pinned Group Events Banner */}
      {pinnedEvents.length > 0 && (
        <section className="card hub-pinned-banner" aria-labelledby="hub-pinned-heading">
          <p id="hub-pinned-heading" className="eyebrow">
            <span aria-hidden="true">📌</span> Pinned Group{' '}
            {pinnedEvents.length === 1 ? 'Event' : `Events (${pinnedEvents.length})`}
          </p>
          <ul className="hub-pinned-list">
            {pinnedEvents.map((item) => {
              const whenLabel = formatDue(
                item.scheduledStart || item.dueAt,
                Boolean(item.scheduledStart || item.hasTime),
                now,
              )
              return (
                <li key={item.id} className="hub-pinned-item">
                  <button
                    type="button"
                    className="hub-pinned-jump"
                    onClick={() => {
                      const raw = item.scheduledStart || item.dueAt
                      if (raw) setSelectedDate(startOfDay(new Date(raw)))
                    }}
                  >
                    <span className="hub-pinned-title">{item.displayTitle}</span>
                    <span className="hub-pinned-meta">
                      {item.ownerEmoji} {item.ownerName}
                      {whenLabel ? ` · 📅 ${whenLabel}` : ''}
                    </span>
                  </button>
                  {activeSpace.isAdmin && (
                    <button
                      type="button"
                      className="btn btn-quiet btn-sm"
                      onClick={() => handleTogglePin(item)}
                      aria-label={`Unpin ${item.displayTitle}`}
                    >
                      Unpin
                    </button>
                  )}
                </li>
              )
            })}
          </ul>
        </section>
      )}

      {/* View Switcher: [ Week Grid | Month | Agenda ] */}
      <div className="segmented segmented-3" role="tablist" aria-label="Hub planner view">
        <button
          type="button"
          role="tab"
          className="segmented-btn"
          aria-selected={viewMode === 'week'}
          onClick={() => setViewMode('week')}
        >
          Week Grid
        </button>
        <button
          type="button"
          role="tab"
          className="segmented-btn"
          aria-selected={viewMode === 'month'}
          onClick={() => setViewMode('month')}
        >
          Month
        </button>
        <button
          type="button"
          role="tab"
          className="segmented-btn"
          aria-selected={viewMode === 'agenda'}
          onClick={() => setViewMode('agenda')}
        >
          Agenda
        </button>
      </div>

      {/* Centralized Side-by-Side Week Grid / Month / Agenda */}
      {activeHubEntry.status === 'loading' &&
      mergedHubTasks.length === 0 &&
      mergedBusyClasses.length === 0 ? (
        <div className="section" aria-busy="true">
          <div className="skeleton skeleton-card" aria-hidden="true" />
          <div className="skeleton skeleton-row" aria-hidden="true" />
        </div>
      ) : (
        <>
          {viewMode === 'week' && (
            <>
              <div className="hub-common-toggle-row">
                <button
                  type="button"
                  className={`hub-common-toggle-btn${showCommonFree ? ' is-active' : ''}`}
                  aria-pressed={showCommonFree}
                  onClick={() => setShowCommonFree((prev) => !prev)}
                >
                  <span className="hub-free-swatch" aria-hidden="true" />
                  <span>
                    {showCommonFree
                      ? 'Showing Common Free Windows'
                      : 'Show Common Free Windows'}
                  </span>
                </button>
              </div>

              <HubWeekGrid
                anchorDate={selectedDate}
                visibleRoster={visibleRoster}
                laneMap={laneMap}
                hubTasks={mergedHubTasks}
                busyClasses={mergedBusyClasses}
                selectedDate={selectedDate}
                showCommonFree={showCommonFree}
                commonWindows={commonWeekWindows}
                onSelectDate={setSelectedDate}
                onPrevWeek={() => setSelectedDate((d) => addDays(d, -7))}
                onNextWeek={() => setSelectedDate((d) => addDays(d, 7))}
                onJumpToday={() => setSelectedDate(startOfDay(now))}
                onSelectBlock={(block) => setSelectedBlock(block)}
                onScheduleWindow={(win) => {
                  onOpenQuickAdd?.({
                    dueAt: win.suggestedStartIso,
                    hasTime: true,
                    scheduledStart: win.suggestedStartIso,
                    scheduledEnd: win.suggestedEndIso,
                    estimatedMinutes: 60,
                    sharedSpaceId: activeSpace.id,
                    visibility: activeSpace.defaultVisibility || 'details',
                    slotLabel: `${win.dayLabel} · ${win.suggestedRangeLabel}`,
                  })
                }}
              />
            </>
          )}

          {viewMode === 'month' && (
            <MobileCalendarView
              selectedDate={selectedDate}
              onSelectDate={setSelectedDate}
              getDaySummary={getCalendarDaySummary}
              accentColor={accentHex}
            />
          )}

          {/* Filter Pill Bar */}
          <div className="space-strip" role="toolbar" aria-label="Filter Hub agenda">
            <button
              type="button"
              className="option-btn"
              aria-pressed={filterMode === 'all'}
              onClick={() => setFilterMode('all')}
            >
              All
            </button>
            <button
              type="button"
              className="option-btn"
              aria-pressed={filterMode === 'events'}
              onClick={() => setFilterMode('events')}
            >
              <span aria-hidden="true">👥 </span>Shared Events
            </button>
            <button
              type="button"
              className="option-btn"
              aria-pressed={filterMode === 'busy'}
              onClick={() => setFilterMode('busy')}
            >
              <span aria-hidden="true">🕒 </span>Busy Blocks
            </button>
            {activeMemberFilterId && (
              <button
                type="button"
                className="option-btn"
                aria-pressed
                onClick={() => setFilterMode('all')}
              >
                <span aria-hidden="true">✕ </span>
                {rosterMap.get(activeMemberFilterId)?.displayName || 'Member'} only
              </button>
            )}
          </div>

          {/* Selected Day Agenda */}
          <section className="section" aria-labelledby="hub-day-agenda">
            <div className="section-head">
              <h2 id="hub-day-agenda" className="section-title">
                {formatLongDate(selectedDate)}
                {isSameDay(selectedDate, now) ? ' · Today' : ''}
              </h2>
              <span className="badge">
                {selectedAgendaItems.length}{' '}
                {selectedAgendaItems.length === 1 ? 'block' : 'blocks'}
              </span>
            </div>

            {selectedAgendaItems.length === 0 ? (
              /* State: Empty Selected Day */
              <div className="card empty-state">
                <span className="empty-illustration" aria-hidden="true">
                  ✨
                </span>
                <h3 className="empty-title">
                  {formatDayLabel(selectedDate, now)} looks wide open
                </h3>
                <p className="empty-body">
                  No shared events or busy blocks on this date yet — great time for a quick group sync.
                </p>
                <div className="notice-actions" style={{ justifyContent: 'center' }}>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => setCommonTimeOpen(true)}
                  >
                    <span aria-hidden="true">✨</span> Find a Common Time
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={handleSharePlanOnSelectedDay}
                  >
                    <span aria-hidden="true">+</span> Share a Plan
                  </button>
                </div>
              </div>
            ) : (
              <ul className="task-list">
                {selectedAgendaItems.map((item) =>
                  item.kind === 'task' && item.visibility === 'details' ? (
                    <HubSharedEventCard
                      key={item.id}
                      item={item}
                      isAdmin={activeSpace.isAdmin}
                      spaces={spaces}
                      activeSpaceId={activeSpace.id}
                      onTogglePin={() => handleTogglePin(item)}
                      onOpenOwnShare={
                        item.isMine && localTaskMap.has(item.id)
                          ? () => setShareTargetId(item.id)
                          : null
                      }
                    />
                  ) : (
                    <HubBusyBlockCard
                      key={item.id}
                      item={item}
                      spaces={spaces}
                      activeSpaceId={activeSpace.id}
                      onOpenOwnShare={
                        item.kind === 'task' && item.isMine && localTaskMap.has(item.id)
                          ? () => setShareTargetId(item.id)
                          : null
                      }
                    />
                  ),
                )}
              </ul>
            )}
          </section>
        </>
      )}

      {selectedBlock && (
        <HubBlockDetailSheet
          block={selectedBlock}
          isAdmin={activeSpace.isAdmin}
          onTogglePin={handleTogglePin}
          onOpenOwnShare={(taskId) => {
            if (localTaskMap.has(taskId)) setShareTargetId(taskId)
          }}
          onClose={() => setSelectedBlock(null)}
        />
      )}

      {shareTargetId && localTaskMap.get(shareTargetId) && (
        <ShareVisibilitySheet
          taskTitle={localTaskMap.get(shareTargetId).title}
          visibility={localTaskMap.get(shareTargetId).visibility}
          sharedSpaceId={localTaskMap.get(shareTargetId).sharedSpaceId}
          spaces={spaces}
          onClose={() => setShareTargetId(null)}
          onSelect={(choice) => taskActions?.updateShare?.(shareTargetId, choice)}
          onOpenSpacesSettings={() => onOpenSpaces(activeSpace.id)}
        />
      )}

      {commonTimeOpen && (
        <CommonTimeSheet
          space={activeSpace}
          roster={effectiveRoster}
          hubTasks={mergedHubTasks}
          busyClasses={mergedBusyClasses}
          startDate={selectedDate < startOfDay(now) ? startOfDay(now) : selectedDate}
          onClose={() => setCommonTimeOpen(false)}
          onScheduleSlot={(prefill) => onOpenQuickAdd?.(prefill)}
        />
      )}
    </div>
  )
}

function HubSharedEventCard({
  item,
  isAdmin,
  spaces,
  activeSpaceId,
  onTogglePin,
  onOpenOwnShare,
}) {
  const isDone = item.status === 'done'
  const isMaybe = item.certainty === 'maybe'

  let timeLabel = 'All day / flexible'
  if (item.scheduledStart && item.scheduledEnd) {
    timeLabel = `${formatTime(new Date(item.scheduledStart))} – ${formatTime(
      new Date(item.scheduledEnd),
    )}`
  } else if (item.hasTime && item.dueAt) {
    timeLabel = `${formatTime(new Date(item.dueAt))} · ${formatMinutes(item.estimatedMinutes)}`
  } else if (item.estimatedMinutes) {
    timeLabel = `⏱ ${formatMinutes(item.estimatedMinutes)}`
  }

  return (
    <li className={`card hub-event-card${item.isPinned ? ' is-pinned' : ''}`}>
      <div className="hub-item-owner-row">
        <span className="hub-owner-tag">
          <span aria-hidden="true">{item.ownerEmoji}</span>
          <span>
            {item.ownerName}
            {item.isMine ? ' (You)' : ''}
          </span>
        </span>

        {item.isPinned && (
          <span className="badge badge-confirmed">
            <span aria-hidden="true">📌</span> Pinned
          </span>
        )}
      </div>

      <p
        className="task-title"
        style={isDone ? { textDecoration: 'line-through', opacity: 0.75 } : undefined}
      >
        {item.displayTitle}
      </p>

      <div className="badge-row">
        <span className="badge">
          <span aria-hidden="true">🕒</span> {timeLabel}
        </span>

        {item.course && (
          <span className="badge">
            <span aria-hidden="true">#</span> {item.course}
          </span>
        )}

        {isDone ? (
          <span className="badge badge-confirmed">
            <span aria-hidden="true">✓</span> Done
          </span>
        ) : isMaybe ? (
          <span className="badge badge-maybe">
            <span aria-hidden="true">?</span> Maybe
          </span>
        ) : (
          <span className="badge badge-confirmed">
            <span aria-hidden="true">✓</span> Confirmed
          </span>
        )}
      </div>

      {(isAdmin || onOpenOwnShare) && (
        <div className="hub-card-footer">
          {isAdmin ? (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={onTogglePin}
              aria-pressed={item.isPinned}
            >
              <span aria-hidden="true">📌</span> {item.isPinned ? 'Unpin' : 'Pin for group'}
            </button>
          ) : (
            <span />
          )}
          {onOpenOwnShare && (
            <ShareVisibilityPill
              visibility="details"
              sharedSpaceId={activeSpaceId}
              spaces={spaces}
              onClick={onOpenOwnShare}
            />
          )}
        </div>
      )}
    </li>
  )
}

/**
 * Privacy-enforced Busy Block Card (SECURITY.md §1):
 * - NEVER renders private titles, courses, or notes for other members.
 * - Shows calm muted `🕒 Busy` or `📚 Busy (Class)` + time range.
 * - When `isMine === true` and own title is known locally, adds a clear `(Visible as Busy)` cue.
 */
function HubBusyBlockCard({ item, spaces, activeSpaceId, onOpenOwnShare }) {
  const isClass = item.kind === 'busy_class'

  let timeRangeText = 'Busy today'
  if (isClass) {
    timeRangeText = formatTimeRange(item.startTime, item.endTime)
  } else if (item.scheduledStart && item.scheduledEnd) {
    timeRangeText = `${formatTime(new Date(item.scheduledStart))} – ${formatTime(
      new Date(item.scheduledEnd),
    )}`
  } else if (item.hasTime && item.dueAt) {
    const start = new Date(item.dueAt)
    const end = new Date(start.getTime() + (item.estimatedMinutes || 25) * 60_000)
    timeRangeText = `${formatTime(start)} – ${formatTime(end)}`
  } else if (item.estimatedMinutes) {
    timeRangeText = `~${formatMinutes(item.estimatedMinutes)} busy block`
  }

  const publicLabel = isClass ? 'Busy (Class)' : 'Busy'
  const publicIcon = isClass ? '📚' : '🕒'
  const ownPreviewTitle =
    item.isMine && (isClass ? item.ownTitle : item.displayTitle !== 'Busy' ? item.displayTitle : null)

  return (
    <li className="card hub-busy-card">
      <div className="hub-busy-row">
        <div>
          <span className="hub-owner-tag">
            <span aria-hidden="true">{item.ownerEmoji}</span>
            <span>
              {item.ownerName}
              {item.isMine ? ' (You)' : ''}
            </span>
          </span>
          <p className="hub-busy-label">
            <span aria-hidden="true">{publicIcon} </span>
            {ownPreviewTitle ? (
              <>
                {ownPreviewTitle}{' '}
                <span className="hub-busy-self-hint">(Visible as Busy)</span>
              </>
            ) : (
              publicLabel
            )}
          </p>
          <p className="today-schedule-meta">{timeRangeText}</p>
        </div>

        {onOpenOwnShare ? (
          <ShareVisibilityPill
            visibility="busy_only"
            sharedSpaceId={activeSpaceId}
            spaces={spaces}
            onClick={onOpenOwnShare}
          />
        ) : (
          <span className="badge">
            <span aria-hidden="true">{publicIcon}</span>{' '}
            {ownPreviewTitle ? 'Visible as Busy' : publicLabel}
          </span>
        )}
      </div>
    </li>
  )
}
