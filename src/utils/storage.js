/** Small, failure-tolerant localStorage helpers + offline sync queue. */

export const STORAGE_KEYS = {
  tasks: 'huddle.tasks.v1',
  subtasks: 'huddle.subtasks.v1',
  commitments: 'huddle.commitments.v1',
  profile: 'huddle.profile.v1',
  syncQueue: 'huddle.syncQueue.v2',
  quickAddDraft: 'huddle.quickAddDraft.v1',
  appConfig: 'huddle.appConfig.v1',
  dismissedBanner: 'huddle.dismissedBanner.v1',
  localPreview: 'huddle.localPreview.v1',
}

const MAX_QUEUE_LENGTH = 600

export function readJSON(key, fallback) {
  try {
    const raw = window.localStorage.getItem(key)
    return raw == null ? fallback : JSON.parse(raw)
  } catch {
    return fallback
  }
}

export function writeJSON(key, value) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value))
    return true
  } catch {
    return false
  }
}

export function removeKey(key) {
  try {
    window.localStorage.removeItem(key)
  } catch {
    /* storage unavailable — nothing to remove */
  }
}

export function readSyncQueue() {
  const queue = readJSON(STORAGE_KEYS.syncQueue, [])
  return Array.isArray(queue) ? queue : []
}

export function replaceSyncQueue(nextQueue) {
  writeJSON(STORAGE_KEYS.syncQueue, nextQueue.slice(-MAX_QUEUE_LENGTH))
}

/**
 * Records a mutation so offline or pre-sign-in edits can sync once authenticated.
 * `operation` shape: { entity: 'task'|'subtask'|'commitment'|'profile', action: 'upsert'|'delete', recordId?, payload? }
 */
export function enqueueSync(operation) {
  const queue = readSyncQueue()
  const opId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  // Coalesce repeated upserts for the same entity + recordId to keep the queue compact.
  const filtered =
    operation.recordId && (operation.action === 'upsert' || operation.action === 'delete')
      ? queue.filter(
          (item) => !(item.entity === operation.entity && item.recordId === operation.recordId),
        )
      : queue
  filtered.push({ ...operation, opId, queuedAt: new Date().toISOString() })
  replaceSyncQueue(filtered)
}

export function pendingIdsFor(entity) {
  return new Set(
    readSyncQueue()
      .filter((item) => item.entity === entity && item.recordId)
      .map((item) => String(item.recordId)),
  )
}

export function hasPendingProfileSync() {
  return readSyncQueue().some((item) => item.entity === 'profile')
}
