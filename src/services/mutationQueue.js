/**
 * Huddle — Asynchronous Offline Mutation Queue & Background Sync (WBS 3.1.3).
 *
 * - Persists failed/offline writes in IndexedDB (`huddle-sync-v1`) with a synchronous
 *   `localStorage` (`huddle.syncQueue.v2`) fallback so edits survive reloads and campus dead zones.
 * - Keeps UI updates 100% optimistic with coalescing for repeated edits to the same record.
 * - Supports Service Worker Background Sync (`huddle-mutation-sync`) when available,
 *   plus automatic flush on app load, the window `online` event, sign-in, or manual "Sync now".
 * - Enforces owner scoping and exposes `clearMutationQueue()` for sign-out hygiene.
 * - Exponential backoff (`nextRetryAt`) protects weak connections from hammering endpoints.
 *
 * SECURITY.md: queue items are never logged; only plain-language error summaries are stored per item.
 */

const QUEUE_KEY = 'huddle.syncQueue.v2'
const IDB_NAME = 'huddle-sync-v1'
const IDB_STORE = 'queue'
const IDB_RECORD_KEY = 'mutations'
const SYNC_TAG = 'huddle-mutation-sync'
const MAX_QUEUE_LENGTH = 600
const JUST_SYNCED_MS = 3500
const MAX_BACKOFF_MS = 30000

/** Ordering keeps foreign keys happy: tasks before subtasks, spaces before memberships. */
const ENTITY_PRIORITY = {
  profile: 0,
  task: 1,
  subtask: 2,
  commitment: 3,
  space: 4,
  space_member: 5,
}

const listeners = new Set()
let activeFlush = null
let flushingCount = 0
let justSyncedCount = 0
let justSyncedTimer = null
let activeOwnerId = null
let memoryQueue = null
let idbPromise = null
let storageListenerBound = false
let hydrationStarted = false

function canUseIndexedDB() {
  return typeof indexedDB !== 'undefined'
}

function openQueueDB() {
  if (!canUseIndexedDB()) return Promise.resolve(null)
  if (idbPromise) return idbPromise
  idbPromise = new Promise((resolve) => {
    try {
      const request = indexedDB.open(IDB_NAME, 1)
      request.onupgradeneeded = () => {
        const db = request.result
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE)
        }
      }
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
  return idbPromise
}

async function readFromIDB() {
  const db = await openQueueDB()
  if (!db) return null
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly')
      const req = tx.objectStore(IDB_STORE).get(IDB_RECORD_KEY)
      req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : [])
      req.onerror = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
}

function writeToIDB(queue) {
  openQueueDB()
    .then((db) => {
      if (!db) return
      try {
        const tx = db.transaction(IDB_STORE, 'readwrite')
        tx.objectStore(IDB_STORE).put(queue, IDB_RECORD_KEY)
      } catch {
        /* Fallback localStorage already holds the copy. */
      }
    })
    .catch(() => null)
}

function clearIDB() {
  openQueueDB()
    .then((db) => {
      if (!db) return
      try {
        const tx = db.transaction(IDB_STORE, 'readwrite')
        tx.objectStore(IDB_STORE).delete(IDB_RECORD_KEY)
      } catch {
        /* Ignore storage errors on cleanup. */
      }
    })
    .catch(() => null)
}

function readLocalFallback() {
  try {
    const raw = window.localStorage.getItem(QUEUE_KEY)
    const parsed = raw == null ? [] : JSON.parse(raw)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function writeLocalFallback(queue) {
  try {
    if (queue.length === 0) {
      window.localStorage.removeItem(QUEUE_KEY)
    } else {
      window.localStorage.setItem(QUEUE_KEY, JSON.stringify(queue))
    }
  } catch {
    /* Storage full or unavailable — IndexedDB / in-memory mirror still reflects state. */
  }
}

function ensureCrossTabListener() {
  if (storageListenerBound || typeof window === 'undefined') return
  storageListenerBound = true
  window.addEventListener('storage', (event) => {
    if (event.key === QUEUE_KEY) {
      memoryQueue = readLocalFallback()
      notify()
    }
  })
}

function safeRead() {
  if (memoryQueue === null) {
    memoryQueue = readLocalFallback()
  }
  return memoryQueue
}

function safeWrite(queue) {
  const capped = (Array.isArray(queue) ? queue : []).slice(-MAX_QUEUE_LENGTH)
  memoryQueue = capped
  writeLocalFallback(capped)
  writeToIDB(capped)
  notify()
}

function markJustSynced(count) {
  if (justSyncedTimer) {
    window.clearTimeout(justSyncedTimer)
    justSyncedTimer = null
  }
  justSyncedCount = count
  if (count > 0 && typeof window !== 'undefined') {
    justSyncedTimer = window.setTimeout(() => {
      justSyncedCount = 0
      justSyncedTimer = null
      notify()
    }, JUST_SYNCED_MS)
  }
}

function notify() {
  const snapshot = {
    pending: getPendingCount(),
    flushing: flushingCount,
    justSynced: justSyncedCount,
  }
  for (const listener of listeners) {
    try {
      listener(snapshot)
    } catch {
      /* A broken listener must never break the queue. */
    }
  }
}

function coalesceKey(item) {
  if (item?.dedupeKey) return `key:${item.dedupeKey}`
  if (item?.entity && item?.recordId != null) return `rec:${item.entity}:${item.recordId}`
  return null
}

function mergeCoalescedPayload(previous, incoming) {
  if (
    previous?.action === 'update' &&
    incoming?.action === 'update' &&
    previous?.payload?.patch &&
    incoming?.payload?.patch
  ) {
    return {
      ...incoming.payload,
      patch: { ...previous.payload.patch, ...incoming.payload.patch },
    }
  }
  return incoming.payload
}

function newOpId() {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

function computeBackoffMs(attempts) {
  const power = Math.min(4, Math.max(0, Number(attempts) || 0))
  return Math.min(MAX_BACKOFF_MS, 2000 * 2 ** power)
}

/**
 * Progressive enhancement: ask the Service Worker to ping open tabs when connectivity returns.
 * Safely no-ops on browsers without Background Sync support (e.g., Safari/Firefox).
 */
export function registerBackgroundSync() {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return
  navigator.serviceWorker.ready
    .then((registration) => {
      if (registration?.sync && typeof registration.sync.register === 'function') {
        return registration.sync.register(SYNC_TAG)
      }
      return undefined
    })
    .catch(() => null)
}

/** Hydrates the in-memory mirror from IndexedDB, preserving any newer items queued in localStorage. */
export async function hydrateMutationQueue() {
  const idbQueue = await readFromIDB()
  if (!idbQueue || idbQueue.length === 0) return safeRead()

  const localQueue = safeRead()
  const byOpId = new Map()
  for (const item of idbQueue) {
    if (item?.opId) byOpId.set(item.opId, item)
  }
  for (const item of localQueue) {
    if (item?.opId) byOpId.set(item.opId, item)
  }
  const merged = Array.from(byOpId.values())
    .sort((a, b) => String(a.queuedAt || '').localeCompare(String(b.queuedAt || '')))
    .slice(-MAX_QUEUE_LENGTH)

  memoryQueue = merged
  writeLocalFallback(merged)
  notify()
  return merged
}

/** Tracks the active signed-in owner so queued mutations stay account-scoped. */
export function setMutationQueueUser(userId) {
  activeOwnerId = userId ? String(userId) : null
}

/** Wipes queued mutations from memory, localStorage, and IndexedDB (used on sign-out). */
export function clearMutationQueue() {
  if (justSyncedTimer) {
    window.clearTimeout(justSyncedTimer)
    justSyncedTimer = null
  }
  justSyncedCount = 0
  memoryQueue = []
  writeLocalFallback([])
  clearIDB()
  notify()
}

/** Returns a shallow copy of the persisted queue. */
export function readMutationQueue() {
  return [...safeRead()]
}

/** Replaces the queue wholesale. */
export function replaceMutationQueue(nextQueue) {
  safeWrite(Array.isArray(nextQueue) ? nextQueue : [])
}

/**
 * Adds a write to the offline queue (coalescing older writes to the same record and merging partial patches).
 * Persists to IndexedDB + localStorage and registers Background Sync when supported.
 */
export function enqueueMutation(item) {
  if (!item || typeof item !== 'object' || !item.entity) return null
  ensureCrossTabListener()
  const key = coalesceKey(item)
  const existingQueue = safeRead()
  const previous = key ? existingQueue.find((entry) => coalesceKey(entry) === key) : null
  const queue = existingQueue.filter((entry) => !key || coalesceKey(entry) !== key)
  const stored = {
    ...item,
    ownerId: item.ownerId ?? activeOwnerId ?? null,
    payload: previous ? mergeCoalescedPayload(previous, item) : item.payload,
    opId: newOpId(),
    queuedAt: new Date().toISOString(),
    attempts: 0,
    nextRetryAt: 0,
  }
  queue.push(stored)
  safeWrite(queue)
  registerBackgroundSync()
  return stored
}

/**
 * Removes queued writes for a record after a newer direct write succeeded,
 * so a stale queued copy can never overwrite fresher cloud data later.
 */
export function discardMutation({ entity, recordId, dedupeKey } = {}) {
  const key = coalesceKey({ entity, recordId, dedupeKey })
  if (!key) return
  const queue = safeRead()
  const next = queue.filter((existing) => coalesceKey(existing) !== key)
  if (next.length !== queue.length) safeWrite(next)
}

export function getPendingCount() {
  return safeRead().length
}

export function isFlushing() {
  return flushingCount > 0
}

export function getJustSyncedCount() {
  return justSyncedCount
}

export function pendingIdsFor(entity) {
  return new Set(
    safeRead()
      .filter((item) => item.entity === entity && item.recordId != null)
      .map((item) => String(item.recordId)),
  )
}

export function hasPendingFor(entity) {
  return safeRead().some((item) => item.entity === entity)
}

/** Subscribe to queue changes. Listener receives `{ pending, flushing, justSynced }`. */
export function subscribeMutationQueue(listener) {
  ensureCrossTabListener()
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/**
 * Detects permanent permission/validation errors vs. transient weak-Wi-Fi / captive-portal / gateway failures.
 * Anything not permanently rejected by RLS or validation is safe to queue and retry on reconnect.
 */
export function isNonRetryableMutationError(error) {
  const code = String(error?.code ?? error?.cause?.code ?? '')
  if (code === 'forbidden' || code === 'invalid' || code === '42501' || code === '23514' || code === '22P02') {
    return true
  }
  const text = [error?.message, error?.cause?.message, error?.cause?.details]
    .filter(Boolean)
    .join(' ')
    .toLowerCase()
  return (
    text.includes('row-level security') ||
    text.includes('only space admins') ||
    text.includes('violates check constraint')
  )
}

function resolveExecutor(executorMap, item) {
  if (!executorMap) return null
  return executorMap[`${item.entity}:${item.action}`] ?? executorMap[item.entity] ?? null
}

/**
 * Replays queued writes using `executorMap`.
 * - Skips items owned by a different account so queued mutations never cross accounts.
 * - Respects exponential backoff unless `options.force` is true (e.g. `online` event or "Sync now").
 * - Writes queued while a flush is running are preserved; concurrent calls share one in-flight flush.
 */
export function flushMutationQueue(executorMap, options = {}) {
  if (activeFlush) return activeFlush
  if (!executorMap || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
    return Promise.resolve(getPendingCount())
  }

  const force = Boolean(options?.force)
  const now = Date.now()
  const snapshot = safeRead()
  if (snapshot.length === 0) return Promise.resolve(0)

  const eligible = snapshot.filter((item) => {
    if (item?.ownerId && activeOwnerId && String(item.ownerId) !== activeOwnerId) {
      return false
    }
    if (!force && item?.nextRetryAt && now < item.nextRetryAt) {
      return false
    }
    return true
  })
  if (eligible.length === 0) return Promise.resolve(snapshot.length)

  flushingCount = eligible.length
  notify()

  activeFlush = (async () => {
    const settled = new Set()
    const failed = new Map()
    let succeededCount = 0
    const ordered = [...eligible].sort(
      (a, b) => (ENTITY_PRIORITY[a.entity] ?? 9) - (ENTITY_PRIORITY[b.entity] ?? 9),
    )

    for (const item of ordered) {
      if (!item?.entity) {
        settled.add(item?.opId)
        continue
      }
      const run = resolveExecutor(executorMap, item)
      if (!run) continue
      try {
        await run(item)
        settled.add(item.opId)
        succeededCount += 1
      } catch (error) {
        if (isNonRetryableMutationError(error) || (item.attempts ?? 0) >= 8) {
          settled.add(item.opId)
        } else {
          const nextAttempts = (item.attempts ?? 0) + 1
          failed.set(item.opId, {
            attempts: nextAttempts,
            nextRetryAt: Date.now() + computeBackoffMs(nextAttempts),
            lastError: String(error?.message || 'Sync failed').slice(0, 140),
          })
          if (typeof navigator !== 'undefined' && navigator.onLine === false) break
        }
      }
    }

    const remaining = safeRead()
      .filter((item) => !settled.has(item.opId))
      .map((item) => {
        const failure = failed.get(item.opId)
        return failure ? { ...item, ...failure } : item
      })

    flushingCount = 0
    if (remaining.length === 0 && succeededCount > 0) {
      markJustSynced(succeededCount)
    }
    safeWrite(remaining)
    return remaining.length
  })().finally(() => {
    activeFlush = null
    if (flushingCount !== 0) {
      flushingCount = 0
      notify()
    }
  })

  return activeFlush
}

/**
 * Runs a write immediately when online; otherwise (or on a connectivity/gateway failure) queues it.
 * Permanent permission/validation errors are re-thrown so the caller can roll back and explain.
 * Resolves to `{ queued: boolean, result? }`.
 */
export async function runOrEnqueue(item, run) {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    enqueueMutation(item)
    return { queued: true }
  }
  try {
    const result = await run()
    discardMutation(item)
    return { queued: false, result }
  } catch (error) {
    if (!isNonRetryableMutationError(error)) {
      enqueueMutation(item)
      return { queued: true }
    }
    throw error
  }
}

/**
 * Wires automatic flushing to IndexedDB hydration, app load, window `online` event,
 * and Service Worker `HUDDLE_BACKGROUND_SYNC` messages (no polling timers).
 */
export function installMutationQueueAutoFlush(getExecutorMap) {
  ensureCrossTabListener()
  const tryFlush = (force = false) => {
    const executors = getExecutorMap?.()
    if (executors && Object.keys(executors).length > 0) {
      flushMutationQueue(executors, { force }).catch(() => null)
    }
  }

  const handleOnline = () => tryFlush(true)
  const handleSwMessage = (event) => {
    if (event?.data?.type === 'HUDDLE_BACKGROUND_SYNC') {
      tryFlush(true)
    }
  }

  window.addEventListener('online', handleOnline)
  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('message', handleSwMessage)
  }

  if (!hydrationStarted) {
    hydrationStarted = true
    hydrateMutationQueue()
      .then(() => tryFlush(false))
      .catch(() => tryFlush(false))
  } else {
    tryFlush(false)
  }

  return () => {
    window.removeEventListener('online', handleOnline)
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      navigator.serviceWorker.removeEventListener('message', handleSwMessage)
    }
  }
}
