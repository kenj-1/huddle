/**
 * Huddle — Lightweight ₱0 optimistic mutation queue (WBS 3.1.3).
 *
 * - Persists failed/offline writes in `localStorage` so the UI stays 100% optimistic on weak campus Wi-Fi.
 * - Strictly client-side: no paid brokers, no service-worker background sync, no polling timers.
 * - Flushes only on explicit triggers: app load, the window `online` event, sign-in, or manual "Sync now".
 * - Shares the Phase 1 storage key (`huddle.syncQueue.v2`) so previously queued edits are never lost.
 *
 * Item shape: { entity, action, recordId?, payload?, dedupeKey? }
 *   entity:  'profile' | 'task' | 'subtask' | 'commitment' | 'space' | 'space_member'
 *   action:  'upsert' | 'update' | 'delete'
 * Repeated writes to the same entity + record (or the same `dedupeKey`) are coalesced so the queue stays compact.
 *
 * SECURITY.md: queue items never get logged; only plain-language error summaries are stored per item.
 */

const QUEUE_KEY = 'huddle.syncQueue.v2'
const MAX_QUEUE_LENGTH = 600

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
let storageListenerBound = false

function ensureCrossTabListener() {
  if (storageListenerBound || typeof window === 'undefined') return
  storageListenerBound = true
  window.addEventListener('storage', (event) => {
    if (event.key === QUEUE_KEY) notify()
  })
}

function safeRead() {
  try {
    const raw = window.localStorage.getItem(QUEUE_KEY)
    const parsed = raw == null ? [] : JSON.parse(raw)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function safeWrite(queue) {
  try {
    window.localStorage.setItem(QUEUE_KEY, JSON.stringify(queue.slice(-MAX_QUEUE_LENGTH)))
  } catch {
    /* Storage full or unavailable — in-memory UI state still reflects the change. */
  }
  notify()
}

function notify() {
  const snapshot = { pending: getPendingCount(), flushing: flushingCount }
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

/** Returns a shallow copy of the persisted queue. */
export function readMutationQueue() {
  return safeRead()
}

/** Replaces the queue wholesale. */
export function replaceMutationQueue(nextQueue) {
  safeWrite(Array.isArray(nextQueue) ? nextQueue : [])
}

/**
 * Adds a write to the offline queue (coalescing older writes to the same record and merging partial patches).
 * Returns the stored item.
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
    payload: previous ? mergeCoalescedPayload(previous, item) : item.payload,
    opId: newOpId(),
    queuedAt: new Date().toISOString(),
    attempts: 0,
  }
  queue.push(stored)
  safeWrite(queue)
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

/** Subscribe to queue changes. Listener receives `{ pending, flushing }`. Returns an unsubscribe fn. */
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
 * Replays queued writes using `executorMap` — e.g. `{ 'task:upsert': (item) => ..., 'space_member:update': (item) => ... }`.
 * - Items without a matching executor stay queued (e.g. signed out); legacy items without an `entity` are dropped.
 * - Permanent RLS/validation rejections are dropped so one stale item cannot block the pill forever.
 * - Writes queued while a flush is running are preserved; concurrent calls share one in-flight flush.
 * Resolves to the number of writes still pending.
 */
export function flushMutationQueue(executorMap) {
  if (activeFlush) return activeFlush
  if (!executorMap || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
    return Promise.resolve(getPendingCount())
  }

  const snapshot = safeRead()
  if (snapshot.length === 0) return Promise.resolve(0)

  flushingCount = snapshot.length
  notify()

  activeFlush = (async () => {
    const settled = new Set()
    const failed = new Map()
    const ordered = [...snapshot].sort(
      (a, b) => (ENTITY_PRIORITY[a.entity] ?? 9) - (ENTITY_PRIORITY[b.entity] ?? 9),
    )

    for (const item of ordered) {
      if (!item?.entity) {
        settled.add(item?.opId) // Legacy Phase 1A shape — nothing safe to replay.
        continue
      }
      const run = resolveExecutor(executorMap, item)
      if (!run) continue
      try {
        await run(item)
        settled.add(item.opId)
      } catch (error) {
        if (isNonRetryableMutationError(error) || (item.attempts ?? 0) >= 8) {
          settled.add(item.opId)
        } else {
          failed.set(item.opId, String(error?.message || 'Sync failed').slice(0, 140))
          if (typeof navigator !== 'undefined' && navigator.onLine === false) break
        }
      }
    }

    // Re-read so writes queued (or coalesced away) during the flush are respected.
    const remaining = safeRead()
      .filter((item) => !settled.has(item.opId))
      .map((item) =>
        failed.has(item.opId)
          ? { ...item, attempts: (item.attempts ?? 0) + 1, lastError: failed.get(item.opId) }
          : item,
      )
    flushingCount = 0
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
 * Wires automatic flushing to app load + the window `online` event (no timers, no polling).
 * `getExecutorMap` is read lazily so it always uses the current signed-in user.
 * Returns a cleanup function.
 */
export function installMutationQueueAutoFlush(getExecutorMap) {
  ensureCrossTabListener()
  const tryFlush = () => {
    const executors = getExecutorMap?.()
    if (executors && Object.keys(executors).length > 0) {
      flushMutationQueue(executors).catch(() => null)
    }
  }
  window.addEventListener('online', tryFlush)
  tryFlush()
  return () => window.removeEventListener('online', tryFlush)
}
