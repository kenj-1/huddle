import { useEffect, useRef } from 'react'
import { CheckIcon } from './Icons'

const UNDO_TOAST_MS = 5000

/**
 * 5-second Undo bar. One toast at a time; a new toast replaces the previous one.
 * `toast` = { id, message, undo?: () => void }
 * The live region stays mounted so screen readers announce each new message.
 */
export default function UndoToast({ toast, onDismiss }) {
  const dismissRef = useRef(onDismiss)
  useEffect(() => {
    dismissRef.current = onDismiss
  })

  const toastId = toast?.id
  useEffect(() => {
    if (toastId == null) return undefined
    const timer = window.setTimeout(() => dismissRef.current(), UNDO_TOAST_MS)
    return () => window.clearTimeout(timer)
  }, [toastId])

  const handleUndo = () => {
    toast?.undo?.()
    dismissRef.current()
  }

  return (
    <div className="toast-region" role="status" aria-live="polite" aria-atomic="true">
      {toast && (
        <div className="toast" key={toast.id}>
          <span className="toast-icon" aria-hidden="true">
            <CheckIcon />
          </span>
          <p className="toast-message">{toast.message}</p>
          {toast.undo && (
            <button type="button" className="toast-undo" onClick={handleUndo}>
              Undo
            </button>
          )}
        </div>
      )}
    </div>
  )
}
