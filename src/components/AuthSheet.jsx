import { useId, useRef, useState } from 'react'
import { CloseIcon } from './Icons'
import { useBackToClose, useOverlayBehavior } from '../hooks/useBackToClose'
import { isNeonConfigured, signInWithEmail, signUpWithEmail } from '../services/neonClient'

/**
 * Mobile bottom sheet for Neon Better Auth (email + password sign-in & sign-up).
 * Always includes a zero-friction "Continue offline / local preview" fallback.
 */
export default function AuthSheet({ initialMode = 'signin', onClose, onAuthenticated, onContinueLocal }) {
  const [mode, setMode] = useState(initialMode === 'signup' ? 'signup' : 'signin')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [errorMessage, setErrorMessage] = useState('')

  const titleId = useId()
  const emailRef = useRef(null)

  const requestClose = useBackToClose(true, onClose, 'auth-sheet')
  useOverlayBehavior(requestClose, emailRef, 'auth-sheet')

  const cloudReady = isNeonConfigured()

  const switchMode = (nextMode) => {
    setMode(nextMode)
    setErrorMessage('')
  }

  const handleSubmit = async (event) => {
    event.preventDefault()
    setErrorMessage('')

    if (!cloudReady) {
      setErrorMessage('Cloud sign-in isn’t configured in this environment. You can continue in local preview.')
      return
    }
    if (!navigator.onLine) {
      setErrorMessage('You appear to be offline. Continue in local preview and sign in once connected.')
      return
    }

    const cleanEmail = email.trim()
    if (!cleanEmail || !cleanEmail.includes('@')) {
      setErrorMessage('Please enter a valid email address.')
      emailRef.current?.focus()
      return
    }
    if (password.length < 8) {
      setErrorMessage('Passwords need at least 8 characters.')
      return
    }

    setSubmitting(true)
    try {
      const user =
        mode === 'signup'
          ? await signUpWithEmail({ email: cleanEmail, password, name })
          : await signInWithEmail({ email: cleanEmail, password })

      if (!user) {
        setErrorMessage('Signed in, but couldn’t load your session yet. Please try signing in once more.')
        setSubmitting(false)
        return
      }
      await onAuthenticated(user, mode)
      requestClose()
    } catch (error) {
      setErrorMessage(error?.message || 'We couldn’t complete sign-in right now.')
      setSubmitting(false)
    }
  }

  const handleContinueOffline = () => {
    onContinueLocal?.()
    requestClose()
  }

  return (
    <div className="sheet-root">
      <div className="sheet-backdrop" onClick={requestClose} aria-hidden="true" />
      <section className="sheet" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <div className="sheet-handle" aria-hidden="true" />
        <header className="sheet-header">
          <h2 id={titleId} className="sheet-title">
            {mode === 'signup' ? 'Create your Huddle account' : 'Sign in to Huddle'}
          </h2>
          <button type="button" className="icon-btn" onClick={requestClose} aria-label="Close sign in">
            <CloseIcon />
          </button>
        </header>
        <p className="sheet-subtitle">
          Back up your tasks, subtasks, weekly classes, and My Place settings across devices.
        </p>

        <div className="sheet-stack">
          <div className="segmented" role="tablist" aria-label="Account mode">
            <button
              type="button"
              role="tab"
              className="segmented-btn"
              aria-selected={mode === 'signin'}
              onClick={() => switchMode('signin')}
            >
              Sign in
            </button>
            <button
              type="button"
              role="tab"
              className="segmented-btn"
              aria-selected={mode === 'signup'}
              onClick={() => switchMode('signup')}
            >
              Create account
            </button>
          </div>

          {errorMessage && (
            <div className="notice notice-error" role="alert">
              <span className="notice-icon" aria-hidden="true">
                !
              </span>
              <div>
                <p className="notice-title">Couldn’t sign in</p>
                <p>{errorMessage}</p>
              </div>
            </div>
          )}

          <form className="sheet-stack" style={{ marginTop: 0 }} onSubmit={handleSubmit} noValidate>
            {mode === 'signup' && (
              <div>
                <label className="field-label" htmlFor={`${titleId}-name`}>
                  Your name (optional)
                </label>
                <input
                  id={`${titleId}-name`}
                  className="text-input"
                  type="text"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  placeholder="e.g. Mika"
                  autoComplete="name"
                  maxLength={60}
                />
              </div>
            )}

            <div>
              <label className="field-label" htmlFor={`${titleId}-email`}>
                Email
              </label>
              <input
                id={`${titleId}-email`}
                ref={emailRef}
                className="text-input"
                type="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder="you@university.edu.ph"
                autoComplete="email"
                required
              />
            </div>

            <div>
              <label className="field-label" htmlFor={`${titleId}-password`}>
                Password (8+ characters)
              </label>
              <div className="password-wrap">
                <input
                  id={`${titleId}-password`}
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  placeholder="••••••••"
                  autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                  minLength={8}
                  required
                />
                <button
                  type="button"
                  className="btn btn-quiet btn-sm"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                >
                  {showPassword ? 'Hide' : 'Show'}
                </button>
              </div>
            </div>

            <button type="submit" className="btn btn-primary btn-block" disabled={submitting}>
              {submitting
                ? mode === 'signup'
                  ? 'Creating account…'
                  : 'Signing in…'
                : mode === 'signup'
                  ? 'Create account & sync'
                  : 'Sign in & sync'}
            </button>
          </form>

          <button type="button" className="btn btn-secondary btn-block" onClick={handleContinueOffline}>
            Continue offline / local preview
          </button>
        </div>
      </section>
    </div>
  )
}
