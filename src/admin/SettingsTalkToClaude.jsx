import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase.js'
import { connectorUrl } from '../client/ai/aiConnector.js'
import { ADMIN_CAN, ADMIN_CANNOT, takeBackSignIns } from '../client/ai/talkToClaude.js'
import CopyRow from './CopyRow.jsx'

const when = value => new Date(value).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London' })
const EXAMPLES = ['Book Anna for 60 minutes on 12 January at 5 o\'clock.', 'I\'m off on Tuesday from 3.', 'Holiday from 2 August at 2pm until 10 August at noon.', 'I\'m not working on the 15th, 16th and 18th.', 'Who do I have tomorrow?', 'Who still owes me money?']

// More › Talk to Claude (ADR-137): whether his Claude is connected, what it changed, Disconnect, and how to connect it.
export default function SettingsTalkToClaude({ client = supabase, openBooking, origin = window.location.origin }) {
  const [status, setStatus] = useState(null)
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let live = true
    client.rpc('admin_assistant_status').then(({ data, error: failure }) => {
      if (!live) return
      if (failure) setError('Could not load this. Check your connection and try again.')
      else { setStatus(data); setError('') }
    })
    return () => { live = false }
  }, [client, attempt])
  async function disconnect() {
    setBusy(true); setError(''); setMessage('')
    const { error: failure } = await client.rpc('admin_disconnect_assistant')
    if (failure) { setBusy(false); setError('That did not work. Claude is still connected. Try again.'); return }
    // It is out from here on. The sign-in itself is taken back too; if that part fails, it is still worth nothing.
    try { await takeBackSignIns(client) } catch { /* The database already refuses it. */ }
    setBusy(false); setAsking(false); setMessage('Disconnected. Claude can no longer see or change anything.'); setAttempt(value => value + 1)
  }
  const heading = <header className="admin-review-heading"><div><h1 id="talk-to-claude-title">Talk to Claude</h1><p>Run your diary by telling your own Claude what you want.</p></div></header>
  if (!status) return <section className="admin-review" aria-labelledby="talk-to-claude-title">{heading}{error ? <><p role="alert">{error}</p><button onClick={() => setAttempt(value => value + 1)}>Try again</button></> : <p role="status">Loading…</p>}</section>
  const linked = status.connected || status.expired
  return <section className="admin-review talk-to-claude" aria-labelledby="talk-to-claude-title">{heading}
    <p><strong>{status.connected ? 'Connected' : 'Not connected'}</strong>{status.connected ? `. Last used ${when(status.last_used_at)}.` : status.expired ? '. It was not used for 30 days, so it ended by itself. Press Disconnect, then connect it again.' : '.'}</p>
    {status.connected && <p className="admin-detail-hint">{status.changes_today} of {status.daily_limit} changes used today.</p>}
    {linked && (asking
      ? <p role="group" aria-label="Disconnect Claude?"><button type="button" disabled={busy} onClick={disconnect}>{busy ? 'One moment…' : 'Yes, disconnect'}</button> <button type="button" className="btn--quiet" disabled={busy} onClick={() => setAsking(false)}>Keep it</button></p>
      : <button type="button" className="btn--tonal" onClick={() => { setAsking(true); setMessage('') }}>Disconnect</button>)}
    {error && <p role="alert" className="admin-field-error">{error}</p>}
    {message && <p role="status">{message}</p>}

    {status.recent.length > 0 && <><h2>What it changed</h2>
      <ul role="list" className="two-step-list">{status.recent.map(item => <li key={item.id}>
        <span>{item.summary}{item.client ? ` · ${item.client}` : ''}<br /><small>{when(item.at)}</small></span>
        {item.booking_id && openBooking && <button type="button" className="btn--quiet" aria-label={`Open the booking: ${item.summary}`} onClick={() => openBooking(item.booking_id)}>Open</button>}
      </li>)}</ul></>}

    <h2>{linked ? 'Say, for example' : 'How to connect it'}</h2>
    {!linked && <div className="admin-client-form">
      {!status.two_step && <p role="note"><strong>First turn on <a href="/admin/settings/sign-in">Two-step sign-in</a>.</strong> Claude cannot be connected without it.</p>}
      <CopyRow label="1. Copy this address" value={connectorUrl(origin)} buttonLabel="Copy address" />
      <ol start="2">
        <li>Open claude.ai in a browser, signed in to your own Claude. Go to Settings, then Connectors, then Add custom connector.</li>
        <li>Name it VadMassage, paste the address, press Add, then Connect.</li>
        <li>Sign in with your admin email, password and code, then press Allow.</li>
      </ol>
      <p className="admin-detail-hint">You do this once. After that it works in the Claude app on your phone too, and you can speak with the microphone.</p>
      <h2>Then say, for example</h2>
    </div>}
    <ul>{EXAMPLES.map(line => <li key={line}>“{line}”</li>)}</ul>

    <h2>What it can do</h2>
    <ul>{ADMIN_CAN.map(line => <li key={line}>{line}</li>)}</ul>
    <p>It shows you every change first and waits for your yes. {ADMIN_CANNOT}</p>
    <p className="admin-detail-hint">You get a warning on Telegram when a Claude is connected, when an assistant you did not allow tries to get in, and when it reaches {status.daily_limit} changes in a day. What you ask about, such as names and addresses, is read by your Claude, so keep that account to yourself too.</p>
  </section>
}
