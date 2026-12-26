import { useEffect, useId, useRef, useState } from 'react'
import { healthApi } from './healthApi.js'
import { toast } from '../ui/toast.js'

const day = value => new Date(value).toLocaleDateString('en-GB', { timeZone: 'Europe/London', day: 'numeric', month: 'long', year: 'numeric' })

// On a client's page (ADR-128): for someone who asks by WhatsApp, text or email to have their health answers deleted. They can also press the
// button on their own booking page. Not shown while the database does not have it.
export default function DeleteHealthAnswers({ client, version, api = healthApi }) {
  const [health, setHealth] = useState(null)
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const keep = useRef(null)
  const open = useRef(null)
  const result = useRef(null)
  const next = useRef('')
  const questionId = useId()
  useEffect(() => {
    let live = true
    api.forClient(client.id).then(value => { if (live) { setHealth(value); setError('') } }, failure => { if (live) setError(failure.message) })
    return () => { live = false }
  }, [api, client.id, version, attempt])
  // Focus follows: to the safe choice when asking, back to the button if he keeps them, to the outcome once they are gone.
  useEffect(() => {
    if (asking) keep.current?.focus()
    else if (next.current) { (next.current === 'open' ? open : result).current?.focus(); next.current = '' }
  }, [asking])

  async function remove() {
    if (busy) return
    setBusy(true); setError('')
    try {
      setHealth(await api.deleteForClient(client.id))
      toast('Health answers deleted')
      next.current = 'result'; setAsking(false)
    } catch (failure) { setError(failure.message) } finally { setBusy(false) }
  }

  if (!health && !error) return null
  const saved = health?.bookings || 0
  return <section aria-labelledby="health-answers-title"><h2 id="health-answers-title">Health answers</h2>
    {health && !saved && <p ref={result} tabIndex={-1}>{health.deleted_at ? `Deleted at the client's request on ${day(health.deleted_at)}. If you typed anything about their health in your own notes on this page, delete that too.` : 'Nothing is saved from the health check.'}</p>}
    {saved > 0 && !asking && <>
      <p className="admin-detail-hint">{`Saved on ${saved} booking${saved === 1 ? '' : 's'}. If ${client.first_name} asks you to delete them, do it here.`}</p>
      <button ref={open} className="btn--small btn--danger" onClick={() => setAsking(true)}>Delete health answers…</button>
    </>}
    {saved > 0 && asking && <div role="group" aria-labelledby={questionId} className="admin-conflicts">
      <p id={questionId}>{`Delete everything ${client.first_name} told you in the health check, on every booking, and your notes with "Fine to go ahead"? This can't be undone. Bookings, payments and receipts stay. Your own notes on this page are not touched, so check them yourself.`}</p>
      <div className="admin-payment-buttons admin-delete-choices">
        <button ref={keep} disabled={busy} onClick={() => { next.current = 'open'; setError(''); setAsking(false) }}>Keep them</button>
        <button className="btn--danger-solid" aria-describedby={questionId} disabled={busy} onClick={remove}>{busy ? 'Deleting…' : 'Yes, delete them'}</button>
      </div>
    </div>}
    {error && <p role="alert">{error}{!health && <> <button className="btn--small" onClick={() => setAttempt(value => value + 1)}>Try again</button></>}</p>}
  </section>
}
