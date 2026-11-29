import { useCallback, useEffect, useRef } from 'react'

/**
 * Hooks an overlay into browser history so the Android Back gesture closes it.
 * - On open: pushes one history entry tagged with `key` (skipped if already on top — StrictMode-safe).
 * - Back gesture / browser back: popstate removes the entry → onClose().
 * - UI close (✕, backdrop, save): call the returned `requestClose`, which pops our entry
 *   via history.back() so the stack stays clean; popstate then runs onClose().
 */
export function useBackToClose(open, onClose, key) {
  const onCloseRef = useRef(onClose)
  useEffect(() => {
    onCloseRef.current = onClose
  })

  useEffect(() => {
    if (!open) return undefined
    if (window.history.state?.huddleOverlay !== key) {
      window.history.pushState({ ...(window.history.state ?? {}), huddleOverlay: key }, '')
    }
    const handlePopState = () => {
      if (window.history.state?.huddleOverlay !== key) onCloseRef.current()
    }
    window.addEventListener('popstate', handlePopState)
    return () => window.removeEventListener('popstate', handlePopState)
  }, [open, key])

  return useCallback(() => {
    if (window.history.state?.huddleOverlay === key) window.history.back()
    else onCloseRef.current()
  }, [key])
}

/** Escape-to-close, body scroll lock, initial focus, and focus restore for modal sheets. */
export function useOverlayBehavior(requestClose, initialFocusRef) {
  const closeRef = useRef(requestClose)
  useEffect(() => {
    closeRef.current = requestClose
  })

  useEffect(() => {
    const previouslyFocused = document.activeElement
    const { body } = document
    const previousOverflow = body.style.overflow
    body.style.overflow = 'hidden'
    initialFocusRef?.current?.focus({ preventScroll: true })

    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        closeRef.current()
      }
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('keydown', handleKeyDown)
      body.style.overflow = previousOverflow
      if (previouslyFocused instanceof HTMLElement) previouslyFocused.focus({ preventScroll: true })
    }
  }, [initialFocusRef])
}
