import { useEffect, useState } from 'react'
import CodeStep from '../../admin/CodeStep.jsx'
import { createTwoStep } from '../../admin/twoStep.js'
import { ADMIN_CAN, ADMIN_CANNOT, takeBackSignIns } from './talkToClaude.js'

// Connecting Vadim's own Claude to his diary (ADR-137). Only Claude, only with two-step sign-in on, and only after the code from his phone;
// the database checks all three again when Allow is pressed (admin_allow_assistant).
// `again` is the address to go back to when this Claude was allowed before.
export default function AdminAllow({ again, client, details, destination, email, heading, busy, error, onAllow, onRefuse }) {
  const [step, setStep] = useState('checking')
  const [problem, setProblem] = useState('')
  const [allowing, setAllowing] = useState(false)
  const claude = destination.name === 'Claude'
  useEffect(() => {
    if (!claude) return undefined
    let live = true
    const api = createTwoStep(client)
    api.verified().then(async list => (list.length === 0 ? 'off' : await api.codeNeeded() ? 'code' : 'ready'))
      .then(next => { if (live) setStep(next) }, failure => { if (live) { setStep('failed'); setProblem(failure.message) } })
    return () => { live = false }
  }, [client, claude])

  async function allow() {
    if (busy || allowing) return
    setAllowing(true); setProblem('')
    if (!again) {
      // One Claude at a time, here and in the sign-in system.
      try { await takeBackSignIns(client, { except: details.client.id }) } catch { setAllowing(false); setProblem('That did not work. Check your connection and try again.'); return }
    }
    const { error: failure } = again ? await client.rpc('admin_reconnect_assistant') : await client.rpc('admin_allow_assistant', { p_client_id: details.client.id })
    if (failure) { setAllowing(false); setProblem(failure.code === '22023' ? `${failure.message}.` : 'That did not work. Please go back to Claude and press Connect again.'); return }
    if (again) { window.location.assign(again); return }
    await onAllow()
    setAllowing(false)
  }

  const refuse = <button type="button" className="btn--quiet btn--block" disabled={busy || allowing} onClick={onRefuse}>No thanks</button>
  if (!claude) return <>
    <h1 tabIndex={-1} ref={heading}>Only <em>Claude</em> can connect here</h1>
    <p role="alert" className="lede">You&apos;re signed in as {email}, the admin account. It can be connected to your own Claude only, and this request goes to {destination.label || destination.host || 'an unknown address'}. Nothing has been shared.</p>
    <p className="fine">To try booking as a client, sign out and use a client account.</p>
    <button className="btn--primary btn--lg btn--block" onClick={() => client.auth.signOut()}>Sign out</button>
  </>
  if (step === 'checking') return <p role="status">Loading…</p>
  if (step === 'failed') return <><h1 tabIndex={-1} ref={heading}>Something went <em>wrong</em></h1><p role="alert" className="lede">{problem}</p></>
  if (step === 'off') return <>
    <h1 tabIndex={-1} ref={heading}>First, turn on <em>two-step sign-in</em></h1>
    <p className="lede">Claude will be able to change your diary, so your account needs the code from your phone as well as the password.</p>
    <p className="fine">Turn it on, then go back to Claude and press Connect again.</p>
    <a className="btn btn--primary btn--lg btn--block" href="/admin/settings/sign-in">Open Two-step sign-in</a>
    {refuse}
  </>
  if (step === 'code') return <div className="consent-code"><CodeStep api={createTwoStep(client)} onDone={() => setStep('ready')} onCancel={() => client.auth.signOut()} /></div>
  if (again) return <>
    <h1 tabIndex={-1} ref={heading}>Connect <em>Claude</em> again?</h1>
    <p className="lede"><strong>Only press Continue if you started this yourself, just now, in your own Claude.</strong></p>
    <p className="fine">You allowed this Claude before. If you did not start this, close this page.</p>
    {problem && <p role="alert" className="error">{problem}</p>}
    <div className="action-bar"><button className="btn--primary btn--lg btn--block" disabled={allowing} onClick={allow}>{allowing ? 'Please wait…' : 'Continue'}</button></div>
  </>
  return <>
    <h1 tabIndex={-1} ref={heading}>Let <em>Claude</em> run your diary?</h1>
    <p className="lede"><strong>Only press Allow if you started this yourself, just now, in your own Claude.</strong></p>
    <p>Claude will be able to:</p>
    <ul className="consent-list">{ADMIN_CAN.map(line => <li key={line}>{line}</li>)}</ul>
    <p className="fine">It asks for your yes before every change. {ADMIN_CANNOT}</p>
    <p className="fine">Connecting a new Claude ends the one before. You can disconnect it any time in More › Talk to Claude. After you choose, you go back to {destination.label}.</p>
    {(problem || error) && <p role="alert" className="error">{problem || error}</p>}
    <div className="action-bar"><button className="btn--primary btn--lg btn--block" disabled={busy || allowing} onClick={allow}>{busy || allowing ? 'Please wait…' : 'Allow'}</button></div>
    {refuse}
  </>
}
