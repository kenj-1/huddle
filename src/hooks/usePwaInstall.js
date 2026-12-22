import { useCallback, useSyncExternalStore } from 'react'

/**
 * Module-level PWA install prompt store (WBS 3.5.2).
 * Captures `beforeinstallprompt` as early as module load so opening Settings or
 * the Welcome guide later never misses an install event fired at startup.
 */
let deferredPrompt = null
let isStandaloneInstalled = checkStandalone()
const listeners = new Set()

function checkStandalone() {
  if (typeof window === 'undefined') return false
  const standaloneMedia =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(display-mode: standalone)').matches
  const iosStandalone = Boolean(window.navigator?.standalone)
  return Boolean(standaloneMedia || iosStandalone)
}

function detectPlatform() {
  if (typeof navigator === 'undefined') return 'desktop'
  const ua = String(navigator.userAgent || '')
  const platform = String(navigator.platform || '')
  const maxTouch = Number(navigator.maxTouchPoints || 0)

  const isIosDevice =
    /iPhone|iPad|iPod/i.test(ua) || (platform === 'MacIntel' && maxTouch > 1)
  if (isIosDevice) return 'ios'
  if (/Android/i.test(ua)) return 'android'
  return 'desktop'
}

const DETECTED_PLATFORM = detectPlatform()

let cachedSnapshot = {
  canPromptInstall: false,
  isInstalled: isStandaloneInstalled,
  platform: DETECTED_PLATFORM,
}

function emitChange() {
  cachedSnapshot = {
    canPromptInstall: Boolean(deferredPrompt) && !isStandaloneInstalled,
    isInstalled: isStandaloneInstalled,
    platform: DETECTED_PLATFORM,
  }
  for (const listener of listeners) listener()
}

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault()
    deferredPrompt = event
    emitChange()
  })

  window.addEventListener('appinstalled', () => {
    deferredPrompt = null
    isStandaloneInstalled = true
    emitChange()
  })

  if (typeof window.matchMedia === 'function') {
    const mql = window.matchMedia('(display-mode: standalone)')
    mql.addEventListener?.('change', (e) => {
      isStandaloneInstalled = Boolean(e.matches || window.navigator?.standalone)
      emitChange()
    })
  }
}

function subscribe(listener) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function getSnapshot() {
  return cachedSnapshot
}

export function usePwaInstall() {
  const state = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)

  const triggerInstallPrompt = useCallback(async () => {
    if (!deferredPrompt) return { outcome: 'unavailable' }
    const promptEvent = deferredPrompt
    deferredPrompt = null
    emitChange()
    try {
      await promptEvent.prompt()
      const choice = await promptEvent.userChoice
      if (choice?.outcome === 'accepted') {
        isStandaloneInstalled = true
        emitChange()
      }
      return { outcome: choice?.outcome || 'dismissed' }
    } catch {
      return { outcome: 'dismissed' }
    }
  }, [])

  return {
    ...state,
    triggerInstallPrompt,
  }
}
