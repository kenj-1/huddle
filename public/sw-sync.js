/* global clients */
/**
 * Huddle — Lightweight Background Sync listener (WBS 3.1.3).
 * Does NOT cache Neon Auth / Data API responses; it simply wakes open Huddle
 * tabs so the owner-scoped IndexedDB mutation queue can reconcile when online.
 */
self.addEventListener('sync', (event) => {
  if (event.tag !== 'huddle-mutation-sync') return
  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windowClients) => {
      for (const client of windowClients) {
        client.postMessage({ type: 'HUDDLE_BACKGROUND_SYNC' })
      }
    }),
  )
})
