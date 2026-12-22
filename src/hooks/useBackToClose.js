import { useCallback, useEffect, useRef } from 'react'

function readStack(state) {
  if (Array.isArray(state?.huddleStack)) return state.huddleStack
  if (state?.huddleOverlay) return [state.huddleOverlay]
  return []
}

/** Returns true when at least one modal/sheet overlay is currently active in history state. */
export function hasActiveOverlay() {
  if (typeof window === 'undefined') return false
  return readStack(window.history.state).length > 0
}

/**
 * Replaces one overlay key with another in `window.history.state` in-place so switching
 * directly between sibling modal sheets (e.g. Quick Add -> Smart Paste -> Review Preview)
 * keeps Android Back to a single LIFO swipe without phantom history entries.
 */
export function replaceOverlayInHistory(fromKey, toKey) {
  if (typeof window === 'undefined' || !fromKey || !toKey) return
  const currentStack = readStack(window.history.state)
  const idx = currentStack.lastIndexOf(fromKey)
  if (idx === -1) return
  const nextStack = [...currentStack]
  nextStack[idx] = toKey
  const deduped = nextStack.filter((item, pos) => nextStack.indexOf(item) === pos)
  window.history.replaceState(
    {
      ...(window.history.state ?? {}),
      huddleOverlay: deduped[deduped.length - 1] ?? null,
      huddleStack: deduped,
    },
    '',
  )
}

/**
 * Hooks an overlay into browser history so the Android Back gesture closes overlays in LIFO order.
 * - Supports nested overlays (e.g. Settings → Join Space → Sign In, or Planner → Task Detail → Share Sheet)
 *   by maintaining `huddleStack` in `history.state` (StrictMode-safe).
 * - Back gesture / browser Back: `popstate` removes the top entry → only overlays no longer in `huddleStack` close.
 * - UI close (✕, backdrop, confirm): `requestClose` pops the top history entry via `history.back()` when on top.
 */
export function useBackToClose(open, onClose, key) {
  const onCloseRef = useRef(onClose)
  useEffect(() => {
    onCloseRef.current = onClose
  })

  useEffect(() => {
    if (!open) return undefined
    const currentStack = readStack(window.history.state)
    if (!currentStack.includes(key)) {
      const nextStack = [...currentStack, key]
      window.history.pushState(
        { ...(window.history.state ?? {}), huddleOverlay: key, huddleStack: nextStack },
        '',
      )
    }
    const handlePopState = () => {
      const activeStack = readStack(window.history.state)
      if (!activeStack.includes(key)) onCloseRef.current()
    }
    window.addEventListener('popstate', handlePopState)
    return () => window.removeEventListener('popstate', handlePopState)
  }, [open, key])

  return useCallback(() => {
    const activeStack = readStack(window.history.state)
    if (activeStack[activeStack.length - 1] === key) {
      window.history.back()
    } else {
      onCloseRef.current()
    }
  }, [key])
}

/** Escape-to-close (topmost sheet only), body scroll lock, initial focus, and focus restore for modal sheets. */
export function useOverlayBehavior(requestClose, initialFocusRef, key, enabled = true) {
  const closeRef = useRef(requestClose)
  useEffect(() => {
    closeRef.current = requestClose
  })

  useEffect(() => {
    if (!enabled) return undefined
    const previouslyFocused = document.activeElement
    const { body } = document
    const previousOverflow = body.style.overflow
    body.style.overflow = 'hidden'
    initialFocusRef?.current?.focus({ preventScroll: true })

    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        const stack = readStack(window.history.state)
        if (key && stack.length > 0 && stack[stack.length - 1] !== key) return
        event.preventDefault()
        event.stopPropagation()
        closeRef.current()
      }
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('keydown', handleKeyDown)
      body.style.overflow = previousOverflow
      if (previouslyFocused instanceof HTMLElement) previouslyFocused.focus({ preventScroll: true })
    }
  }, [initialFocusRef, key, enabled])
}
