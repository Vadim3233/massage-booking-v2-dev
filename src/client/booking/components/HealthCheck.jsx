import { useState } from 'react'
import Icon from '../../../ui/icons.jsx'
import { guestLabel } from '../../../booking/guestNames.js'
import { agreements, choiceFor, healthOutcome, healthStop, isRegular, newHealthAnswer, showsIcons, toggleAgreed, toggleNone, togglePerson, togglePick } from '../healthCheck.js'

// Line drawings for each, in the app's navy. Decoration: each has its words under it.
const DRAWINGS = {
  pregnant: <><circle cx="14" cy="6" r="3" /><path d="M12 11c-2 3-2 8-1 12v5M12 11c5 0 9 3 9 7s-3 5-5 5v5" /></>,
  heart: <><path d="M16 27S4 20 4 12a6 6 0 0 1 12-2 6 6 0 0 1 12 2c0 8-12 15-12 15z" /><path d="M7 15h5l2-4 3 7 2-3h6" /></>,
  clot: <><path d="M16 4s8 9 8 15a8 8 0 0 1-16 0c0-6 8-15 8-15z" /><path d="M13 20a3 3 0 0 0 3 3" /></>,
  injury: <><rect x="2" y="11" width="28" height="10" rx="5" transform="rotate(-45 16 16)" /><path d="M14 16h.1M18 16h.1M16 14h.1M16 18h.1" /></>,
  skin: <><path d="M11 28V15L8 9a2 2 0 0 1 3-2l5 6V5a2 2 0 0 1 4 0v9l2 4v10" /><circle cx="16" cy="19" r="1" /><circle cx="19" cy="23" r="1" /><circle cx="14" cy="24" r="1" /></>,
  minor: <><circle cx="11" cy="7" r="3.5" /><path d="M5 27V17a6 6 0 0 1 12 0v10" /><circle cx="23" cy="14" r="2.7" /><path d="M19.5 27v-5a3.5 3.5 0 0 1 7 0v5" /></>,
  other: <><circle cx="16" cy="16" r="12" /><path d="M10 16h.1M16 16h.1M22 16h.1" /></>,
}
const Drawing = ({ name }) => <svg viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{DRAWINGS[name] || DRAWINGS.other}</svg>

// "Anything I should know?" (ADR-126). Used on the payment page, before the appointment is reserved, and on a booking that was not asked (`later` left
// out: the booking exists already, so there is no other date to choose here and Vadim is told instead).
export default function HealthCheck({ form, names, answer, change, later, hint }) {
  const [openKey, setOpenKey] = useState(null)
  const { wording } = form
  const many = names.length > 1
  const person = index => names[index]?.trim() || guestLabel(index)
  if (!showsIcons(form, answer)) return <section className="health" aria-labelledby="health-title">
    <h2 id="health-title" tabIndex={-1}>{wording.changed}</h2>
    <p className="health-hint">{wording.changed_hint}</p>
    <div className="health-changed">
      <button type="button" aria-pressed={answer.none} onClick={() => change({ ...newHealthAnswer(), none: true })}>No</button>
      <button type="button" aria-pressed="false" onClick={() => change({ ...newHealthAnswer(), changed: true })}>Yes</button>
    </div>
    {form.last.ask && <p className="health-box health-box--ask">{wording.ask}</p>}
  </section>
  const picked = Object.keys(answer.picks)
  const open = wording.items.find(item => item.key === openKey)
  const outcome = healthOutcome(form, answer)
  const stop = healthStop(form, answer)
  return <section className="health" aria-labelledby="health-title">
    <h2 id="health-title" tabIndex={-1}>{many ? wording.title_many : wording.title}</h2>
    <p className="health-hint">{hint || (isRegular(form) ? 'Tap what applies now.' : 'Tap all that apply, or “None of these”.')}</p>
    <div className="health-tiles">{wording.items.map(item => <button type="button" key={item.key} className={`health-tile${item.key === 'minor' ? ' health-tile--wide' : ''}`} aria-expanded={openKey === item.key} aria-controls={openKey === item.key ? 'health-follow-up' : undefined}
      data-picked={item.choices.some(choice => answer.picks[choice.code]) || undefined} onClick={() => { setOpenKey(openKey === item.key ? null : item.key); if (answer.none) change(toggleNone(answer)) }}>
      <Drawing name={item.key} /><span>{item.label}{item.choices.some(choice => answer.picks[choice.code]) && <span className="sr-only">, chosen</span>}</span></button>)}
      {!isRegular(form) && <button type="button" className="health-tile health-tile--wide" aria-pressed={answer.none} onClick={() => { setOpenKey(null); change(toggleNone(answer)) }}>{answer.none && <Icon name="tick" size={20} />}<span>None of these</span></button>}
    </div>
    {open && <div className="health-ask" id="health-follow-up" role="group" aria-label={open.label}>
      <p>{open.question}</p>
      <div className="preference-chips">{open.choices.map(choice => <button type="button" key={choice.code} className="preference-chip" aria-pressed={Boolean(answer.picks[choice.code])} onClick={() => change(togglePick(answer, choice.code, names.length))}>{choice.label}</button>)}</div>
    </div>}
    {picked.length > 0 && <ul role="list" className="health-told">{picked.map(code => { const choice = choiceFor(form, code); return <li key={code}>
      <span><b>{choice.item}:</b> {choice.label}</span>
      <button type="button" className="btn--quiet btn--small" aria-label={`Remove ${choice.item}: ${choice.label}`} onClick={() => change(togglePick(answer, code, names.length))}>Remove</button>
      {many && <div className="health-who" role="group" aria-label={`Who is it about? ${choice.label}`}><span>Who is it?</span>{names.map((_, index) => <button type="button" key={index} className="preference-chip" aria-pressed={answer.picks[code].includes(index + 1)} onClick={() => change(togglePerson(answer, code, index + 1))}>{person(index)}</button>)}</div>}
    </li> })}</ul>}
    {picked.length > 0 && !stop && <p className="health-thanks" role="status">Thank you, I'll keep this in mind.</p>}
    {stop && <div className="health-box health-box--stop" role="status">
      <p><strong>{stop.title}</strong></p>
      {later && <><p>{stop.body}</p>
        <button type="button" className="btn--primary btn--block" onClick={later}>Choose a later date</button></>}
    </div>}
    {outcome === 'ask' && later && <p className="health-box health-box--ask" role="status">{wording.ask}</p>}
    {!(stop && later) && agreements(form, answer).map(choice => <label className="check" key={choice.code}><input type="checkbox" checked={answer.agreed.includes(choice.code)} onChange={() => change(toggleAgreed(answer, choice.code))} />{choice.agree}</label>)}
    {picked.length > 0 && !(stop && later) && <label className="check"><input type="checkbox" checked={answer.consent} onChange={event => change({ ...answer, consent: event.target.checked })} />{wording.consent}</label>}
    {isRegular(form) && <button type="button" className="btn--quiet btn--small" onClick={() => change({ ...newHealthAnswer(), none: true })}>Nothing has changed</button>}
  </section>
}
