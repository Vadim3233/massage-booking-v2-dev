import { useEffect, useState } from 'react'
import { cleanCode, twoStep } from './twoStep.js'

const added = factor => new Date(factor.created_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/London' })

// More › Two-step sign-in (ADR-131): a code from an authenticator app, as well as the password.
export default function SettingsSignIn({ api = twoStep }) {
  const [apps, setApps] = useState(null)
  const [setup, setSetup] = useState(null)
  const [code, setCode] = useState('')
  const [removing, setRemoving] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let live = true
    api.verified().then(list => { if (live) { setApps(list); setError('') } }, failure => { if (live) setError(failure.message) })
    return () => { live = false }
  }, [api, attempt])
  const run = async work => {
    if (busy) return
    setBusy(true); setError(''); setMessage('')
    try { await work() } catch (failure) { setError(failure.message) } finally { setBusy(false) }
  }
  const begin = () => run(async () => { setCode(''); setSetup(await api.start()) })
  const finish = event => {
    event.preventDefault()
    if (code.length !== 6) return
    run(async () => {
      try { await api.finish(setup.id, code) } catch (failure) { setCode(''); throw failure }
      setSetup(null); setApps(await api.verified())
      setMessage('Done. From now on, signing in to the Admin asks for your password and a code.')
    })
  }
  const remove = factor => run(async () => { await api.remove(factor.id); setRemoving(null); setApps(await api.verified()); setMessage('Removed.') })
  const copy = () => run(async () => {
    try { await navigator.clipboard.writeText(setup.secret); setMessage('Copied.') } catch { throw new Error('Could not copy. Press and hold the key to copy it.') }
  })
  const heading = <header className="admin-review-heading"><div><h1 id="sign-in-title">Two-step sign-in</h1><p>Even if someone learns your password, they cannot open the Admin without the code on your phone.</p></div></header>
  if (!apps) return <section className="admin-review" aria-labelledby="sign-in-title">{heading}{error ? <><p role="alert">{error}</p><button onClick={() => setAttempt(value => value + 1)}>Try again</button></> : <p role="status">Loading…</p>}</section>
  return <section className="admin-review" aria-labelledby="sign-in-title">{heading}
    {!setup && <>
      <p><strong>{apps.length ? 'On' : 'Off'}</strong>{apps.length ? '. Signing in needs your password and a code.' : '. Signing in needs only your password.'}</p>
      {apps.length > 0 && <ul role="list" className="two-step-list">{apps.map((factor, index) => <li key={factor.id}>
        <span>Authenticator app {index + 1}<br /><small>Added {added(factor)}</small></span>
        {removing === factor.id
          ? <span role="group" aria-label={`Remove authenticator app ${index + 1}?`}><button type="button" disabled={busy} onClick={() => remove(factor)}>{apps.length === 1 ? 'Yes, turn it off' : 'Yes, remove'}</button> <button type="button" className="btn--quiet" disabled={busy} onClick={() => setRemoving(null)}>Keep it</button></span>
          : <button type="button" className="btn--quiet" disabled={busy} aria-label={`Remove authenticator app ${index + 1}`} onClick={() => setRemoving(factor.id)}>Remove</button>}
      </li>)}</ul>}
      {apps.length === 1 && <p className="admin-detail-hint">Add a second one on another phone or tablet as a spare. If you lose your only phone, you would have to be let back in through Supabase.</p>}
      {apps.length < 3 && <button type="button" className={apps.length ? 'btn--tonal' : 'btn--primary btn--block'} disabled={busy} onClick={begin}>{busy && !removing ? 'One moment…' : apps.length ? 'Add a spare' : 'Turn on'}</button>}
    </>}
    {setup && <form className="admin-client-form two-step-setup" onSubmit={finish}>
      <ol>
        <li>Install an authenticator app if you don&apos;t have one: Google Authenticator or Microsoft Authenticator. Both are free.</li>
        <li>In the app, press + and scan this picture.
          <img src={setup.picture} alt="QR code to scan with your authenticator app" width="200" height="200" />
          <details><summary>Using this phone, or can&apos;t scan?</summary>
            <p><a href={setup.link}>Open in your authenticator app</a>, or type this key into the app:</p>
            <code>{setup.secret}</code> <button type="button" className="btn--quiet" disabled={busy} onClick={copy}>Copy key</button>
          </details></li>
        <li><label className="admin-field">Type the 6 numbers the app shows
          <input type="text" inputMode="numeric" autoComplete="one-time-code" required value={code} readOnly={busy} onChange={event => setCode(cleanCode(event.target.value))} /></label></li>
      </ol>
      <button type="submit" className="btn--primary btn--block" disabled={busy || code.length !== 6}>{busy ? 'Checking…' : 'Finish'}</button>
      <button type="button" className="btn--quiet" disabled={busy} onClick={() => { setSetup(null); setError(''); setMessage('') }}>Cancel</button>
    </form>}
    {error && <p role="alert" className="admin-field-error">{error}</p>}
    {message && <p role="status">{message}</p>}
  </section>
}
