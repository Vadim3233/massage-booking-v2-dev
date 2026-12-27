import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase.js'
import AdminWorkspace from './AdminWorkspace.jsx'
import PasswordResetRequest from './PasswordResetRequest.jsx'
import CodeStep from './CodeStep.jsx'
import { twoStep } from './twoStep.js'
import './admin.css'

export default function AdminApp() {
  const [requestReset, setRequestReset] = useState(new URLSearchParams(window.location.search).get('reset') === 'request')
  const passwordChanged = new URLSearchParams(window.location.search).get('password') === 'changed'
  const [auth, setAuth] = useState({ state: 'checking' })
  const [attempt, setAttempt] = useState(0)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let live = true, revision = 0, checkedUser = null, codeUser = null
    async function check(event, session) {
      const ticket = ++revision
      if (!session || session.user.is_anonymous) { checkedUser = null; codeUser = null; if (live) setAuth({ state: 'signed-out' }); return }
      // Coming back to the tab (from the bank, say) makes the sign-in library announce the same person again.
      // That must not rebuild the screen: an open confirmation and the scroll position would be lost.
      if (checkedUser === session.user.id) {
        if (event !== 'TOKEN_REFRESHED') return
        // A renewed sign-in is asked about quietly. Only a plain "no" (the authenticator app it used was removed) goes back to the code.
        const again = await supabase.rpc('is_booking_admin')
        if (!live || ticket !== revision || again.error || again.data) return
        checkedUser = null
      }
      // The same when coming back from the authenticator app: the box for the code stays as it is until the code is accepted.
      if (codeUser === session.user.id && event !== 'MFA_CHALLENGE_VERIFIED') return
      if (live) setAuth({ state: 'checking' })
      const { data, error } = await supabase.rpc('is_booking_admin')
      // With two-step sign-in on, a password alone is not the Admin yet: the code is asked for (ADR-131). The database decides, not this page.
      let needsCode = false, problem = error
      if (!error && !data) try { needsCode = await twoStep.codeNeeded() } catch (failure) { problem = failure }
      if (live && ticket === revision) {
        // After the code, the same person is announced again and has to be looked at again.
        checkedUser = problem || needsCode ? null : session.user.id
        codeUser = needsCode && !problem ? session.user.id : null
        setAuth(problem ? { state: 'error', error: problem.message } : { state: data ? 'admin' : needsCode ? 'code' : 'denied', userId: session.user.id })
      }
    }
    const { data: listener } = supabase.auth.onAuthStateChange((event, session) => { void check(event, session) })
    return () => { live = false; listener.subscription.unsubscribe() }
  }, [attempt])
  // Signed in, the workspace names each screen in the tab; until then this is the sign-in page.
  useEffect(() => { if (auth.state !== 'admin') document.title = 'Admin sign in · VadMassage' }, [auth.state])
  // Added to a phone's home screen, the Admin opens as the Admin (the booking page keeps its own icon and start page).
  useEffect(() => {
    const link = document.querySelector('link[rel="manifest"]')
    const name = document.querySelector('meta[name="apple-mobile-web-app-title"]')
    const before = [link?.getAttribute('href'), name?.getAttribute('content')]
    link?.setAttribute('href', '/admin.webmanifest')
    name?.setAttribute('content', 'Vad Admin')
    return () => { if (before[0]) link?.setAttribute('href', before[0]); if (before[1]) name?.setAttribute('content', before[1]) }
  }, [])
  async function signIn(event) {
    event.preventDefault(); setBusy(true); setError('')
    const form = new FormData(event.currentTarget)
    try { const { error } = await supabase.auth.signInWithPassword({ email: form.get('email'), password: form.get('password') }); if (error) throw error }
    catch (error) { setError(error.message) }
    finally { setBusy(false) }
  }
  async function signOut() { const { error } = await supabase.auth.signOut(); if (error) setError(error.message) }
  return <div className="admin-shell">
    {auth.state === 'admin' && !requestReset ? <AdminWorkspace key={auth.userId} ownerId={auth.userId} signOut={signOut} /> : <main><section className="admin-login"><div className="admin-login-brand"><b className="brand-mark" aria-hidden="true">VM</b><h1>VadMassage Admin</h1></div>
      {passwordChanged && <p role="status">Password changed. Please sign in with your new password.</p>}
      {requestReset && <PasswordResetRequest onBack={() => setRequestReset(false)} />}
      {!requestReset && auth.state === 'checking' && <p role="status">Checking authentication…</p>}
      {!requestReset && auth.state === 'signed-out' && <form onSubmit={signIn}><h2>Admin sign in</h2><label>Email<input name="email" type="email" autoComplete="username" required /></label><label>Password<input name="password" type="password" autoComplete="current-password" required /></label><button className="admin-forgot" type="button" disabled={busy} onClick={() => setRequestReset(true)}>Forgot password?</button><button disabled={busy}>Sign in</button></form>}
      {!requestReset && auth.state === 'signed-out' && error && <p role="alert" className="error">{error}</p>}
      {!requestReset && auth.state === 'code' && <CodeStep onDone={() => {}} onCancel={signOut} />}
      {!requestReset && auth.state === 'denied' && <><p role="alert">This account does not have Admin access.</p><button onClick={signOut}>Sign out</button></>}
      {!requestReset && auth.state === 'error' && <><p role="alert">{auth.error}</p><button onClick={() => setAttempt(value => value + 1)}>Retry authentication</button></>}
    </section></main>}
    {error && (requestReset || auth.state !== 'signed-out') && <p role="alert" className="error">{error}</p>}
  </div>
}
