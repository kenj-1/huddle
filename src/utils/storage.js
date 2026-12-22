/** Small, failure-tolerant localStorage helpers. The offline write queue lives in services/mutationQueue.js. */

export const STORAGE_KEYS = {
  tasks: 'huddle.tasks.v1',
  subtasks: 'huddle.subtasks.v1',
  commitments: 'huddle.commitments.v1',
  profile: 'huddle.profile.v1',
  syncQueue: 'huddle.syncQueue.v2', // owned by services/mutationQueue.js
  quickAddDraft: 'huddle.quickAddDraft.v1',
  appConfig: 'huddle.appConfig.v1',
  dismissedBanner: 'huddle.dismissedBanner.v1',
  localPreview: 'huddle.localPreview.v1',
  spacesCache: 'huddle.spacesCache.v1',
  localSpaces: 'huddle.localSpaces.v1',
  rosterCache: 'huddle.rosterCache.v1',
  hubFeedCache: 'huddle.hubFeedCache.v1',
  hubBusyCache: 'huddle.hubBusyCache.v1',
  pendingJoin: 'huddle.pendingJoin.v1',
  lastShareSpace: 'huddle.lastShareSpace.v1',
  selectedSpaceId: 'huddle.selectedSpaceId.v1',
  aiParseQueue: 'huddle.aiParseQueue.v1',
  smartPasteDraft: 'huddle.smartPasteDraft.v1',
  categoryMemoryPrefix: 'huddle.categoryMemory.v1',
  durationCalibrationPrefix: 'huddle.durationCalibration.v1',
  reminderHistoryPrefix: 'huddle.reminderHistory.v1',
  welcomeSeen: 'huddle.welcomeSeen.v1',
}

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
