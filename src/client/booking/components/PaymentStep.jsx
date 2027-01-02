import { byHand, glideOn, glideTo } from '../glide.js'
import { useEffect, useRef, useState } from 'react'
import { money } from '../bookingDraft.js'
import { cancellationNote } from '../../bookingRules.js'
import { friendlyError } from '../friendlyError.js'
import { PriceSummary } from './ReviewStep.jsx'
import { giftLines } from '../giftCode.js'
import { GiftPriceLines } from './GiftPanel.jsx'
import BankDetails from './BankDetails.jsx'
import { bookingPayReference } from '../../../lib/payReference.js'
import BookingSummary from './BookingSummary.jsx'
import { postcodeOf } from '../../../lib/address.js'
import { payAfterChoice, sessionDay, shortDay } from '../payAfter.js'
import { bookerName, sessionNames } from '../../../booking/guestNames.js'
import HealthCheck from './HealthCheck.jsx'
import { HEALTH_WAIT, healthButton, healthPayload, healthProblem, healthOutcome, healthWaiting, newHealthAnswer } from '../healthCheck.js'

// The two ways to pay sit side by side near the top of the page, so cash is as easy to find as a bank transfer.
// For a later session (`after` is the earlier one), the bank transfer is made after that session.
// Cash is for returning clients and clients Vadim trusts (`cashOk` true); a new client (false) sees only the bank transfer, and why.
// While that is still being asked (null), only the bank transfer is shown.
function MethodChoice({ cash, locked, choose, after, waiting, cashOk = true }) {
  return <section aria-labelledby="method-title">
    <h2 className="section-title" id="method-title">{after ? 'How would you like to pay for it?' : 'How would you like to pay?'}</h2>
    <div className="tiles tiles--methods">
      <button type="button" className="tile" aria-pressed={!cash} disabled={locked} onClick={() => cash && choose()}><span className="tile-title">Bank transfer</span><span className="tile-note">{after ? `After your ${shortDay(after.date)} session` : waiting ? 'After I confirm your appointment' : 'Pay now with your reference'}</span></button>
      {cashOk === true && <button type="button" className="tile" aria-pressed={cash} disabled={locked} onClick={() => !cash && choose()}><span className="tile-title">Cash</span><span className="tile-note">{after ? 'At this appointment' : 'Pay at your appointment'}</span></button>}
    </div>
    {cashOk === false && <p className="fine">{FIRST_VISIT_NOTE}</p>}
  </section>
}
const FIRST_VISIT_NOTE = "For your first visit, please pay by bank transfer to secure your booking. I'll confirm it as soon as the money arrives. Cash is welcome from your second visit."

// The same choice before the appointment is reserved: nothing is chosen for the client, so the way they pay is always one they tapped. It can still be
// changed on the next page, where the bank details are.
function PayWay({ chosen, choose, cashOk }) {
  if (cashOk === false) return <><h2 tabIndex={-1}>How you pay</h2><p className="fine">{FIRST_VISIT_NOTE}</p></>
  return <><h2 id="pay-way-title" tabIndex={-1}>How would you like to pay?</h2>
    <div className="pay-ways" role="group" aria-labelledby="pay-way-title">
      <button type="button" aria-pressed={chosen === 'bank_transfer'} onClick={() => choose('bank_transfer')}>Bank transfer</button>
      <button type="button" aria-pressed={chosen === 'cash'} onClick={() => choose('cash')}>Cash</button>
    </div>
    {chosen && <p className="fine">{chosen === 'cash' ? 'You pay in cash at your appointment.' : "Reserve your appointment first. Then you'll see how and when to pay."}</p>}
  </>
}

// Takes the client to the question that is still open, with a small shake so it is seen (none when the phone asks for less motion).
function goTo(section) {
  if (!section) return
  glideTo(section, { centre: true, duration: 1100 })
  section.querySelector('h2')?.focus({ preventScroll: true })
  section.classList.remove('is-nudged')
  void section.offsetWidth
  section.classList.add('is-nudged')
}

export default function PaymentStep({ rules, draft, quote, quoteError, bank, api, store, finalize, held, error, chooseTimeAgain }) {
  const [acknowledged, setAcknowledged] = useState(false)
  const [termsHint, setTermsHint] = useState(false)
  const termsBox = useRef(null)
  const errorBox = useRef(null)
  const [view, setView] = useState({ booking: null, error: '' })
  const [attempt, setAttempt] = useState(0)
  // A later session can still be paid now, the usual way, if the client would rather.
  const [payNow, setPayNow] = useState(false)
  // The health question, asked before the appointment is reserved. `form` null: this database does not have it yet, so the page is as it was.
  const [health, setHealth] = useState({ form: undefined, failed: false, answer: newHealthAnswer(), problem: '' })
  const [payWay, setPayWay] = useState('')
  const question = useRef(null)
  const payQuestion = useRef(null)
  const pageEnd = useRef(null)
  const problemBox = useRef(null)
  // A finished answer made by touch or mouse glides the page on (ADR-136): "None of these" to how to pay, and how to pay to the button. Answers of
  // which there may be more than one leave the page still.
  const tapped = useRef(false)
  const noteTap = (event) => { tapped.current = byHand(event) }
  useEffect(() => { if (health.problem) problemBox.current?.scrollIntoView({ block: 'center' }) }, [health])
  const [healthAttempt, setHealthAttempt] = useState(0)
  const healthNames = JSON.stringify(draft.sessions.map((session) => session.recipient_name?.trim() || null))
  const asking = !draft.bookingId && !draft.pending
  useEffect(() => {
    if (!asking) return undefined
    let live = true
    const load = api.healthForm ? api.healthForm(JSON.parse(healthNames)) : Promise.resolve(null)
    load.then((form) => { if (live) setHealth((now) => ({ ...now, form, failed: false })) }, () => { if (live) setHealth((now) => ({ ...now, failed: true })) })
    return () => { live = false }
  }, [api, asking, healthNames, healthAttempt])
  // May this client pay cash? Unknown (null) until asked; if the question fails, cash is offered as before and the database decides.
  const [cashOk, setCashOk] = useState(() => (api.cashAllowed ? null : true))
  useEffect(() => {
    if (!api.cashAllowed) return undefined
    let live = true
    // No answer after a few seconds: both ways are offered, as when it fails, so nobody is kept waiting. A late answer still counts.
    const slow = setTimeout(() => setCashOk(known => known ?? true), 4000)
    api.cashAllowed().then(allowed => { if (live) setCashOk(allowed !== false) }, () => { if (live) setCashOk(true) })
    return () => { live = false; clearTimeout(slow) }
  }, [api])
  // A new client who had picked cash before (a saved draft) is moved back to the bank transfer.
  useEffect(() => {
    if (cashOk === false && draft.paymentMethod === 'cash' && !draft.paymentPending) store.setPaymentMethod('bank_transfer')
  }, [cashOk, draft.paymentMethod, draft.paymentPending, store])
  useEffect(() => {
    if (!draft.bookingId) return
    let live = true
    api.booking(draft.bookingId).then((booking) => {
      if (live) { setView({ booking, error: '' }); store.resumePayment(booking) }
    }).catch((err) => { if (live) setView({ booking: null, error: friendlyError(err) }) })
    return () => { live = false }
  }, [api, draft.bookingId, attempt, store])
  // A message about what just went wrong is brought into view: the button that caused it is stuck to the bottom of the screen.
  useEffect(() => { if (error) errorBox.current?.scrollIntoView({ block: 'center' }) }, [error])
  // Coming back to this step before the reservation exists (a reload, say) still shows the price.
  useEffect(() => { if (!draft.bookingId && !quote && !quoteError) store.refreshQuote() }, [draft.bookingId, quote, quoteError, store])
  // With a gift voucher that pays it all, there is nothing to pay: the booking is confirmed as soon as it is made.
  const freeGift = Boolean(draft.gift) && quote && Number(quote.to_pay_gbp) === 0
  if (!draft.bookingId) {
    const { form, answer } = health
    const loading = asking && form === undefined
    const outcome = form && asking ? healthOutcome(form, answer) : 'none'
    // First the health question, then how to pay, and only then does the button reserve (Vadim, 27 Dec 2026). A request is paid for after Vadim's
    // yes, and a gift voucher may leave nothing to pay, so neither is asked how.
    const healthMissing = form && asking ? healthWaiting(form, answer) : ''
    const asksPay = Boolean(form) && asking && !healthMissing && outcome !== 'ask' && outcome !== 'stop' && !freeGift
    const chosen = payWay === draft.paymentMethod ? payWay : ''
    const waiting = healthMissing || (asksPay && cashOk !== false && !chosen ? 'Choose how to pay' : '')
    const reserve = () => {
      if (!form || !asking) { finalize(); return }
      if (healthMissing && Object.keys(answer.picks).length) { setHealth({ ...health, problem: healthProblem(form, answer) }); return }
      if (waiting) { goTo(healthMissing ? question.current : payQuestion.current); return }
      finalize(healthPayload(form, answer, draft.sessions.length))
    }
    return <><h1 tabIndex={-1}>One last <em>step</em></h1><PriceSummary quote={quote} quoteError={quoteError} retry={store.retryQuote} />
      {draft.gift && <GiftPriceLines lines={giftLines(quote)} from={draft.gift.from} />}
      {/* Said only while it is true: nothing is confirmed at once for an answer Vadim has to look at first. */}
      {(draft.pending || freeGift || form === null) && outcome !== 'stop' && outcome !== 'ask' && <p>{draft.pending ? "The connection dropped before I could tell whether your appointment was reserved. Please try again; you won't be booked twice."
        : freeGift ? `Your gift voucher from ${draft.gift.from} pays for it all, so there is nothing to pay. Press the button and your appointment is confirmed.`
          : 'Reserve your appointment to receive the payment reference before making a transfer.'}</p>}
      {error && <p role="alert" className="error" ref={errorBox}>{error}</p>}
      {!held && !draft.pending ? <button className="btn--primary btn--lg btn--block" onClick={chooseTimeAgain}>Choose a new time</button>
        : loading ? (health.failed ? <div role="alert" className="error"><p>I couldn't load the last question. Please check your connection.</p><button type="button" className="btn--small" onClick={() => setHealthAttempt(healthAttempt + 1)}>Try again</button></div>
          : <div className="skeleton-rows" role="status"><span className="sr-only">Loading the last question…</span><span className="skeleton" /><span className="skeleton" /></div>)
          : <>
            {form && asking && <div className="last-question" ref={question} onClickCapture={noteTap}><HealthCheck form={form} names={sessionNames(draft.sessions, bookerName(draft.details))} answer={answer} change={(next) => { setHealth({ ...health, answer: next, problem: '' }); if (next.none && tapped.current) glideOn(() => payQuestion.current, { centre: true }) }} later={chooseTimeAgain} />
              {health.problem && <p role="alert" className="error" ref={problemBox}>{health.problem}</p>}</div>}
            {outcome !== 'stop' && <>
              {asking && form && <p className="fine health-trust">Insured. Table and face cushion cleaned, fresh face cover and washed hands for every client. Nut-free oil if you ask.</p>}
              {asksPay && cashOk !== null && <section className="last-question last-question--pay" ref={payQuestion} onClickCapture={noteTap}><PayWay chosen={chosen} cashOk={cashOk} choose={(way) => { setPayWay(way); store.setPaymentMethod(way); if (tapped.current) glideOn(() => pageEnd.current) }} /></section>}
              {(error || !form) && <button className="btn--quiet" onClick={store.retryQuote}>Refresh price</button>}
              <div className="action-bar"><button className={`btn--primary btn--lg btn--block${waiting ? ' is-waiting' : ''}`} onClick={reserve}>{draft.pending ? 'Try again' : waiting || (form ? healthButton(form, answer) : freeGift ? 'Book my appointment' : 'Reserve appointment')}</button></div>
              <span ref={pageEnd} aria-hidden="true" />
            </>}
          </>}
    </>
  }
  const booking = view.booking
  if (!booking) return <><h1 tabIndex={-1}>One last <em>step</em></h1><p role="status">Loading your payment reservation…</p>{view.error && <p role="alert" className="error">{view.error}</p>}<button onClick={() => setAttempt(attempt + 1)}>Refresh reservation</button></>
  const cash = draft.paymentMethod === 'cash'
  // A postcode outside the areas, or none: the booking is made and waits for Vad, who confirms it (and sends the payment details) or gets in touch.
  // Nothing is to be paid until then, so the bank details are not shown.
  const areaNote = booking.area_check && `${booking.area_check === 'outside' ? `${postcodeOf(booking.address_snapshot) || 'Your postcode'} is outside my usual areas` : "I couldn't see a postcode in your address"}, so I'll check I can come to you first.`
  // The same while Vadim looks at a health note first.
  const healthNote = booking.health?.state === 'ask' && HEALTH_WAIT
  const waitNote = [areaNote, healthNote].filter(Boolean).join(' ')
  if (waitNote && !cash) return <>
    <h1 tabIndex={-1}>I've <em>received</em> your request</h1>
    <p role="status" className="reserved"><span className="reserved-dot" aria-hidden="true" />Your appointment time is reserved for you.</p>
    <p className="lede">{waitNote} Please don't make a transfer yet. Once your appointment is confirmed, I'll email you the amount and the bank details.</p>
    {cashOk === true && <MethodChoice cash={cash} locked={Boolean(draft.paymentPending)} choose={switchMethod} waiting />}
    <BookingSummary booking={booking} paymentLabel={healthNote ? undefined : 'Nothing to pay until I confirm'} quote={quote} />
    <a className="btn btn--quiet btn--block" href={`/account?booking=${booking.id}`}>Change the time or cancel this booking</a>
    <p className="fine"><a href="https://vadmassage.com">Contact Vadim</a></p>
  </>
  // Switching between bank transfer and cash starts the acknowledgement again, since the terms read differently, and tells a screen reader the page changed.
  function switchMethod() {
    store.setPaymentMethod(cash ? 'bank_transfer' : 'cash')
    setAcknowledged(false)
    setTermsHint(false)
    setTimeout(() => document.querySelector('.booking-main h1')?.focus({ preventScroll: true }), 0)
  }
  const summary = <BookingSummary booking={booking} paymentLabel={cash ? 'Cash on arrival' : undefined} quote={quote} />
  // The button is always there to press; if the terms have not been ticked it says so and takes her to the box.
  function confirm(choice) {
    if (!acknowledged) {
      setTermsHint(true)
      termsBox.current?.closest('label')?.scrollIntoView({ block: 'center' })
      termsBox.current?.focus({ preventScroll: true })
      return
    }
    store.completePayment(choice)
  }
  const terms = <>
    <p className="terms-note" id="terms-note">{cancellationNote(rules)}</p>
    <label className="check terms"><input ref={termsBox} type="checkbox" aria-describedby={termsHint && !acknowledged ? 'terms-note terms-help' : 'terms-note'} checked={acknowledged} onChange={(event) => { setAcknowledged(event.target.checked); if (event.target.checked) setTermsHint(false) }} />I understand the payment and cancellation terms.</label>
    <p className="fine"><a href="/faq" target="_blank" rel="noopener">Questions about paying or cancelling?<span className="sr-only"> (opens in a new tab)</span></a></p>
    {termsHint && !acknowledged && <p role="alert" className="error" id="terms-help">Please tick the box to say you understand the terms, then press the button again.</p>}
    {error && <p role="alert" className="error" ref={errorBox}>{error}</p>}
  </>
  // A later session (the client has an earlier one still to come): nothing to pay yet. It is paid after the earlier session, and is confirmed
  // straight away when that one is confirmed, or as soon as it is (ADR-097). A "pay_after" left pending by a lost answer is retried here too.
  const earlier = payAfterChoice(booking, cash)
  if (earlier && (!payNow || draft.paymentPending === 'pay_after')) {
    const earlierDay = shortDay(earlier.date)
    return <>
      <h1 tabIndex={-1}>Nothing to pay <em>yet</em></h1>
      <p role="status" className="reserved"><span className="reserved-dot" aria-hidden="true" />Your appointment time is reserved for you.</p>
      <section className="pay-after-note" aria-labelledby="pay-after-title">
        <h2 id="pay-after-title">You pay for one session at a time</h2>
        <p>You already have a session with me on <strong>{sessionDay(earlier.date)}</strong>. Pay for this one after that session. I'll send you the amount and bank details then.</p>
      </section>
      <MethodChoice cash={cash} locked={Boolean(draft.paymentPending)} choose={switchMethod} after={earlier} cashOk={cash || cashOk} />
      <h2 className="section-title">What happens next</h2>
      <ol role="list" className="steps-list">
        <li>Press <strong>Book this session</strong>. {earlier.auto_confirm === false ? "I'll look at it and confirm it." : earlier.booking_status === 'confirmed' ? "It's confirmed straight away." : `It's confirmed as soon as your ${earlierDay} session is.`}</li>
        <li>After your {earlierDay} session, I'll send you {money(booking.total_gbp)} to pay for this one.</li>
        <li>Pay it before {shortDay(booking.date)}.</li>
      </ol>
      {terms}
      {summary}
      {!draft.paymentPending && <button type="button" className="btn--quiet btn--block" onClick={() => setPayNow(true)}>I'd rather pay for this one now</button>}
      <a className="btn btn--quiet btn--block" href={`/account?booking=${booking.id}`}>Change the time or cancel this booking</a>
      <p className="fine"><a href="https://vadmassage.com">Contact Vadim</a></p>
      <div className="action-bar">
        <button className="btn--primary btn--lg btn--block" onClick={() => confirm('pay_after')}>{draft.paymentPending ? 'Try again' : 'Book this session'}</button>
      </div>
    </>
  }
  return <>
    <h1 tabIndex={-1}>{cash ? <>Paying by <em>cash</em></> : <>One last <em>step</em></>}</h1>
    <p role="status" className="reserved"><span className="reserved-dot" aria-hidden="true" />Your appointment time is reserved for you.</p>
    <MethodChoice cash={cash} locked={Boolean(draft.paymentPending)} choose={switchMethod} cashOk={cash || cashOk} />
    <p className="lede">{cash ? `${draft.gift ? 'Pay what your gift voucher does not cover' : 'Pay the full amount'} in cash at your appointment. Press the button below to send me your request, and I'll look at it and confirm your appointment.` : `Please make your bank transfer with the day of your session, ${bookingPayReference(booking)}, as the reference, so I know which session you're paying for. Then let me know.`}</p>
    <section className="amount-card" aria-label={cash ? 'Amount to pay in cash' : 'Amount to transfer'}>
      <p className="eyebrow">{cash ? 'To pay in cash at your appointment' : 'Amount to transfer'}</p>
      {/* What is left to pay: the whole price, or what a gift voucher did not pay. */}
      <p className="amount figure">{money(booking.booking_payments.amount_gbp ?? booking.total_gbp)}</p>
    </section>
    {!cash && <section className="panel bank-card">
      <h2>Bank transfer</h2>
      <BankDetails bank={bank} reference={bookingPayReference(booking)} amount={money(booking.booking_payments.amount_gbp ?? booking.total_gbp)} then={'Then come back and press "I\'ve made the bank transfer".'} />
    </section>}
    {cash && <section className="panel">
      <h2>Cash on arrival</h2>
      <p>{draft.gift ? `Your gift voucher pays the rest, so you pay just ${money(booking.booking_payments.amount_gbp ?? booking.total_gbp)} in cash at your appointment.` : 'You can pay the full amount in cash at your appointment.'}</p>
      {waitNote && <p>{waitNote}</p>}
    </section>}
    {terms}
    <h2 className="section-title">What happens next</h2>
    <ol role="list" className="steps-list">
      {cash ? <>
        <li>Confirm your cash booking below.</li>
        <li>I'll look at your request, confirm your appointment and let you know.</li>
      </> : <>
        <li>Make the bank transfer.</li>
        <li>Press <strong>I've made the bank transfer</strong>.</li>
        <li>I'll check the payment and confirm your appointment.</li>
      </>}
    </ol>
    {summary}
    <a className="btn btn--quiet btn--block" href={`/account?booking=${booking.id}`}>Change the time or cancel this booking</a>
    <p className="fine"><a href="https://vadmassage.com">Contact Vadim</a></p>
    <div className="action-bar">
      <button className="btn--primary btn--lg btn--block" disabled={!cash && !bank.configured} onClick={() => confirm()}>
        {draft.paymentPending ? 'Try again' : cash ? 'Confirm cash booking' : "I've made the bank transfer"}
      </button>
    </div>
  </>
}
