import { useId, useRef, useState } from 'react'
import { CloseIcon, LockIcon } from './Icons'
import { useBackToClose, useOverlayBehavior } from '../hooks/useBackToClose'
import { isNeonConfigured } from '../services/neonClient'
import { cleanInviteCode, INVITE_CODE_LENGTH, isValidInviteCode } from '../utils/spaceModel'

/**
 * "Join with Code" & `?join=XXXXXX` deep-link confirmation bottom sheet (WBS 2.1.1).
 * - Hooked into `popstate` via `useBackToClose` for Android Back gesture.
 * - 6-character auto-uppercase alphanumeric input with plain-language recovery if invalid, revoked, full, or offline.
 * - Prompts sign-in cleanly when signed out on a cloud build, preserving the 6-char code so join resumes right after.
 */
export default function JoinSpaceSheet({
  initialCode = '',
  initialError = '',
  isDeepLink = false,
  user,
  isOnline,
  onClose,
  onJoin,
  onRequireAuth,
}) {
  const [code, setCode] = useState(() => cleanInviteCode(initialCode))
  const [submitting, setSubmitting] = useState(false)
  const [errorMessage, setErrorMessage] = useState(initialError)

  const titleId = useId()
  const codeInputRef = useRef(null)

  const overlayKey = 'join-space-sheet'
  const requestClose = useBackToClose(true, onClose, overlayKey)
  useOverlayBehavior(requestClose, codeInputRef, overlayKey)

  const cloudConfigured = isNeonConfigured()
  const needsAuth = !user && cloudConfigured
  const validCode = isValidInviteCode(code)

  const handleCodeChange = (event) => {
    setCode(cleanInviteCode(event.target.value))
    if (errorMessage) setErrorMessage('')
  }

  const handleClearAndFocus = () => {
    setCode('')
    setErrorMessage('')
    codeInputRef.current?.focus()
  }

  const handleSubmit = async (event) => {
    event.preventDefault()
    setErrorMessage('')

    const normalized = cleanInviteCode(code)
    if (!isValidInviteCode(normalized)) {
      setErrorMessage(`Enter all ${INVITE_CODE_LENGTH} letters or numbers from your invite.`)
      codeInputRef.current?.focus()
      return
    }

    if (needsAuth) {
      onRequireAuth?.(normalized)
      return
    }

    if (cloudConfigured && !isOnline) {
      setErrorMessage('You’re offline right now. Reconnect and tap Join Space — your code stays saved here.')
      return
    }

    setSubmitting(true)
    try {
      await onJoin(normalized)
      requestClose()
    } catch (error) {
      setErrorMessage(
        error?.message || 'We couldn’t join with that code right now. Double-check the code and try again.',
      )
      setSubmitting(false)
    }
  }

  return (
    <div className="sheet-root">
      <div className="sheet-backdrop" onClick={requestClose} aria-hidden="true" />
      <section className="sheet" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <div className="sheet-handle" aria-hidden="true" />
        <header className="sheet-header">
          <h2 id={titleId} className="sheet-title">
            {isDeepLink ? 'Join invited Space' : 'Join with invite code'}
          </h2>
          <button
            type="button"
            className="icon-btn"
            onClick={requestClose}
            aria-label="Close join space"
          >
            <CloseIcon />
          </button>
        </header>
        <p className="sheet-subtitle">
          {isDeepLink
            ? 'Confirm the 6-character invite code below. Your private tasks never become visible unless you share them.'
            : 'Enter the 6-character code from a Space Admin or invite link.'}
        </p>

        <form className="sheet-stack" onSubmit={handleSubmit} noValidate>
          {needsAuth && (
            <div className="notice notice-offline" role="status">
              <span className="notice-icon" aria-hidden="true">
                <LockIcon />
              </span>
              <div>
                <p className="notice-title">Sign in to finish joining</p>
                <p>
                  {code
                    ? `We saved code ${code} for you. Sign in or create an account and Huddle will join automatically.`
                    : 'Enter your 6-character code below, then sign in to join your group.'}
                </p>
              </div>
            </div>
          )}

          {errorMessage && (
            <div className="notice notice-error" role="alert">
              <span className="notice-icon" aria-hidden="true">
                ⟳
              </span>
              <div>
                <p className="notice-title">Couldn’t join Space</p>
                <p>{errorMessage}</p>
                {code.length > 0 && (
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={handleClearAndFocus}
                  >
                    Try a different code
                  </button>
                )}
              </div>
            </div>
          )}

          <div>
            <label className="field-label" htmlFor={`${titleId}-code`}>
              6-character invite code
            </label>
            <input
              id={`${titleId}-code`}
              ref={codeInputRef}
              className="text-input invite-code-input"
              type="text"
              value={code}
              onChange={handleCodeChange}
              placeholder="A1B2C3"
              autoCapitalize="characters"
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
              maxLength={INVITE_CODE_LENGTH}
              required
            />
            <p className="qa-hint">
              Zero-spying guarantee: Space Admins cannot see your private tasks or Busy-Only task titles.
            </p>
          </div>

          {needsAuth ? (
            <button
              type="button"
              className="btn btn-primary btn-block"
              onClick={() => onRequireAuth?.(cleanInviteCode(code))}
              disabled={!validCode && code.length > 0 && code.length < INVITE_CODE_LENGTH}
            >
              {validCode ? `Sign in & join (${code})` : 'Sign in to join Space'}
            </button>
          ) : (
            <button
              type="submit"
              className="btn btn-primary btn-block"
              disabled={submitting || !validCode}
            >
              {submitting ? 'Joining Space…' : validCode ? `Join Space (${code})` : 'Enter 6-character code'}
            </button>
          )}
        </form>
      </section>
    </div>
  )
}
