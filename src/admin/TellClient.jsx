import { useState } from 'react'
import Icon from '../ui/icons.jsx'
import { whatsappShareLink } from './shareBooking.js'
import { useChangeMessage } from './useChangeMessage.js'
import { tellClientApi } from './tellClientApi.js'

// WhatsApp, Share… and Copy for a message, each recorded once as a quiet History line ("WhatsApp opened", "Shared", "Copied").
export function SendButtons({ booking, message, text, api = tellClientApi, onSent, compact = false }) {
  const [said, setSaid] = useState('')
  const whatsapp = whatsappShareLink(booking, text)
  const sent = (channel, words) => { setSaid(words); api.record(booking.id, message, channel); onSent?.(channel) }
  async function share() {
    setSaid('')
    try {
      if (navigator.share) { await navigator.share({ text }); sent('share', 'Shared'); return }
      await navigator.clipboard.writeText(text)
      sent('copy', 'Copied')
    } catch (failure) {
      if (failure?.name !== 'AbortError') setSaid('Could not share. Try again.')
    }
  }
  async function copy() {
    setSaid('')
    try { await navigator.clipboard.writeText(text); sent('copy', 'Copied') } catch { setSaid('Could not copy. Select the message and copy it.') }
  }
  const first = booking.clients?.first_name?.trim()
  return <>
    <div className={compact ? 'admin-tell-menu' : 'admin-payment-buttons'}>
      {whatsapp && <a className={compact ? undefined : 'btn btn--primary'} href={whatsapp} target="_blank" rel="noopener noreferrer" onClick={() => sent('whatsapp', 'WhatsApp opened')}><Icon name="chat" size={18} />WhatsApp{first && !compact ? ` ${first}` : ' client'}</a>}
      <button type="button" className={compact ? undefined : 'btn--tonal'} onClick={share}><Icon name="share" size={18} />Share…</button>
      <button type="button" className={compact ? undefined : 'btn--tonal'} onClick={copy}><Icon name="copy" size={18} />Copy</button>
    </div>
    {!whatsapp && !compact && <p className="admin-detail-hint">There is no phone number for WhatsApp, so share or copy the message instead.</p>}
    {said && <p role="status">{said}</p>}
  </>
}

// The card that follows a move or a cancellation on the booking sheet: "Tell Sarah?", the message to read, and the ways to send it. The
// automatic email has already gone (when the client has an email); this is the personal note on WhatsApp. Nothing is sent by itself.
export default function TellClient({ booking, message, before = null, close, api = tellClientApi }) {
  const text = useChangeMessage(booking, message, { api, before })
  const first = booking.clients?.first_name?.trim()
  // The automatic email goes to the address saved with the booking (plan_event_notifications), so that is the one that counts here.
  const email = (booking.booking_email_snapshot || '').trim()
  return <section className="admin-tell" aria-label={`Tell ${first || 'the client'}`}>
    <h4>Tell {first || 'the client'}?</h4>
    <p className="admin-detail-hint">{email
      ? `The ${message === 'moved' ? 'new time' : 'cancellation'} has been emailed automatically. Send a WhatsApp from you too:`
      : `${first || 'This client'} has no email, so this is the only message ${first ? 'they' : 'the client'} will get from the app.`}</p>
    {!text ? <p role="status">Writing the message…</p> : <>
      <pre className="admin-share-preview">{text}</pre>
      <SendButtons booking={booking} message={message} text={text} api={api} />
    </>}
    <button type="button" className="btn--quiet btn--small" onClick={close}>Done</button>
  </section>
}
