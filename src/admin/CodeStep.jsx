import { useState } from 'react'
import { cleanCode, twoStep } from './twoStep.js'

// The second step of signing in: the 6-digit code from the authenticator app.
export default function CodeStep({ onDone, onCancel, api = twoStep, title = 'Enter your code' }) {
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function submit(event) {
    event.preventDefault()
    if (busy || code.length !== 6) return
    setBusy(true); setError('')
    try { await api.enter(code); await onDone() } catch (failure) { setError(failure.message); setCode('') } finally { setBusy(false) }
  }
  return <form onSubmit={submit}><h2>{title}</h2>
    <p>Open the authenticator app on your phone and type the 6 numbers it shows for VadMassage.</p>
    <label>6-digit code<input name="code" type="text" inputMode="numeric" autoComplete="one-time-code" autoFocus required value={code} readOnly={busy} onChange={event => setCode(cleanCode(event.target.value))} /></label>
    {error && <p role="alert" className="error">{error}</p>}
    <button type="button" className="admin-forgot" disabled={busy} onClick={onCancel}>Sign out</button>
    <button className="btn--primary" disabled={busy || code.length !== 6}>{busy ? 'Checking…' : 'Continue'}</button>
  </form>
}
