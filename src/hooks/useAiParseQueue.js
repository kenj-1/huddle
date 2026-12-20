import { useSyncExternalStore } from 'react'
import {
  cancelAiParse,
  getAiParseSnapshot,
  removeAiDraft,
  restoreAiDraft,
  retryAiParse,
  startAiParse,
  subscribeAiParseQueue,
  updateAiDraft,
} from '../services/aiParseQueue'

/**
 * Reactive hook for Huddle's non-blocking AI parse queue (zero polling).
 */
export function useAiParseQueue() {
  const snapshot = useSyncExternalStore(
    subscribeAiParseQueue,
    getAiParseSnapshot,
    getAiParseSnapshot,
  )

  return {
    ...snapshot,
    startParse: startAiParse,
    retryParse: retryAiParse,
    cancelParse: cancelAiParse,
    updateDraft: updateAiDraft,
    removeDraft: removeAiDraft,
    restoreDraft: restoreAiDraft,
  }
}
