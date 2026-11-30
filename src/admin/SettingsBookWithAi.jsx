import { useEffect, useRef, useState } from 'react'
import { bookWithAiLink, bookWithAiMessage, connectorUrl } from '../client/ai/aiConnector.js'
import { whatsappHref } from '../client/gift/giftWords.js'
import Icon from '../ui/icons.jsx'

// More › Book with AI (ADR-117): the page that shows a client how to connect their own AI assistant, ready to copy or send on WhatsApp,
// plus the connector address itself for anyone who asks for it.
function CopyRow({ label, value, hint, buttonLabel }) {
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState('')
  const timer = useRef(null)
  useEffect(() => () => clearTimeout(timer.current), [])
  async function copy() {
    try { await navigator.clipboard.writeText(value); setCopied(true); setError('') } catch { setCopied(false); setError('Could not copy it. Press and hold the link to copy it yourself.') }
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setCopied(false), 2400)
  }
  return <>
    <label className="admin-field">{label}<input readOnly value={value} onFocus={event => event.target.select()} />{hint && <span className="admin-detail-hint">{hint}</span>}</label>
    <button type="button" className="btn--tonal" onClick={copy}><Icon name={copied ? 'tick' : 'copy'} size={18} />{copied ? 'Copied' : buttonLabel}</button>
    <p className="sr-only" role="status">{copied ? `${label} copied` : ''}</p>
    {error && <p role="alert" className="admin-field-error">{error}</p>}
  </>
}

export default function SettingsBookWithAi({ origin = window.location.origin }) {
  const link = bookWithAiLink(origin)
  return <section className="admin-review" aria-labelledby="book-with-ai-title">
    <header className="admin-review-heading"><div><h1 id="book-with-ai-title">Book with AI</h1><p>Clients can book, move or cancel through their own AI assistant (Claude or ChatGPT, free plans too). Send them this link: it shows them how to connect it in a minute.</p></div></header>
    <div className="admin-client-form">
      <CopyRow label="The link for clients" value={link} buttonLabel="Copy link" />
      <div className="admin-payment-buttons">
        <a className="btn btn--primary" href={whatsappHref(bookWithAiMessage(link))} target="_blank" rel="noopener noreferrer"><Icon name="chat" size={18} />Send on WhatsApp</a>
        <a className="btn btn--quiet" href={link} target="_blank" rel="noopener noreferrer">Open the page</a>
      </div>
      <p className="admin-detail-hint">Good to know: it is for clients who already have an account (they sign in with it when they connect) and a saved address. It always shows them the details and any late fee and waits for a yes. Don't connect it with your own admin account: use a client account to try it.</p>
      <CopyRow label="Connector address" value={connectorUrl(origin)} buttonLabel="Copy address" hint="Only if someone asks for it: it is the address they paste into their assistant. The link above already shows it to them." />
    </div>
  </section>
}
