import { useState } from 'react'
import RollingFigure from './RollingFigure.jsx'
import GlidePill from '../../../ui/GlidePill.jsx'
import { money } from '../bookingDraft.js'
import { hoursWords, lengthWord, MAX_VISIT_MINUTES, minimumFor, minimumSentence, optionTotal, peopleChoices, peopleSentence, shortLength, treatmentNoun } from '../../../booking/bookingWords.js'

const COUNT = ['', 'One', 'Two', 'Three', 'Four']
// The length Vadim recommends (his choice, 2026-11-08). It gets a label, never a highlight: the highlight means "what you chose last time".
const RECOMMENDED_MINUTES = 90

// Step 3, People & length (Vadim's change request 2): first how many people, a choice of its own that nothing answers in advance, then how
// long, with every option saying how many people, how long each and the price, so "2 hours for 1 person" cannot be read as "2 people".
// Prices are the treatment's, plus the area's travel and congestion fees (extras come later); lengths that would make the visit too long are
// not offered. In an area with a minimum booking, shorter visits are shown greyed out with the reason (not for a client Vadim let off it:
// `noMinimum`). `choose(durations)` takes the client on to the time.
export default function PeopleLengthStep({ draft, catalogue, edit, choose, noMinimum = false }) {
  const prices = catalogue.prices.filter(price => price.service_id === draft.serviceId).sort((a, b) => a.duration_minutes - b.duration_minutes)
  const area = catalogue.areas.find(item => item.id === draft.areaId)
  const noun = treatmentNoun(catalogue.services.find(service => service.id === draft.serviceId)?.name)
  const minimum = minimumFor(area, noMinimum)
  const minimumNote = minimum ? <p className="fine">{minimumSentence(area, minimum)} Two people's times add up.</p> : null
  const fees = Number(area?.travel_surcharge_gbp || 0) + Number(area?.congestion_fee_gbp || 0)
  const chosen = draft.sessions.map(session => session.duration_minutes)
  // Every visit to this step starts with the question, so a client who tapped the wrong number (or came Back to change it) can always
  // pick again. The number chosen before stays highlighted, so keeping it is one tap.
  const [people, setPeople] = useState(null)
  const mixedNow = chosen.length > 1 && chosen.some(minutes => minutes !== chosen[0])
  const [each, setEach] = useState(mixedNow ? chosen : null)
  const lengths = prices.map(price => price.duration_minutes)
  function pickPeople(count) {
    setPeople(count)
    setEach(null)
    if (draft.askPeople) edit({ askPeople: false })
  }
  if (!prices.length) return <><h1 tabIndex={-1}>How many people?</h1><p>There are no lengths available for this treatment right now. Please choose another treatment.</p></>

  if (!people) return <>
    <h1 tabIndex={-1}>How many <em>people?</em></h1>
    <p className="lede">Each person has their own massage, one after the other, at the same address.</p>
    <div className="tiles tiles--people">{peopleChoices(prices).map(count => <button key={count} className="tile tile--wide tile--people" aria-pressed={chosen.length === count} onClick={() => pickPeople(count)}>
      <span className="count-badge" aria-hidden="true">{count}</span>
      <span className="tile-body"><strong className="tile-title">{count === 1 ? 'Just me' : `${count} people`}</strong>
        <span className="tile-note">{count === 1 ? `One ${noun}` : `${COUNT[count]} ${noun}s, one after the other`}</span></span>
    </button>)}</div>
    <p className="fine">Up to {hoursWords(MAX_VISIT_MINUTES)} per visit.</p>
    {minimumNote}
  </>

  const sameOptions = lengths.filter(minutes => minutes * people <= MAX_VISIT_MINUTES)
  const backToPeople = <button type="button" className="btn--quiet group-toggle" onClick={() => setPeople(null)}>Change number of people</button>
  const feeParts = [
    Number(area?.travel_surcharge_gbp) > 0 && `travel fee (${money(area.travel_surcharge_gbp)})`,
    Number(area?.congestion_fee_gbp) > 0 && `congestion charge (${money(area.congestion_fee_gbp)})`,
  ].filter(Boolean)
  const feeNote = fees > 0 ? <p className="fine">Prices include the {area.name} {feeParts.join(' and ')}.</p> : null

  if (each) {
    const total = each.reduce((sum, minutes) => sum + minutes, 0)
    const price = optionTotal(prices, area, each)
    return <>
      <h1 tabIndex={-1}>How long for <em>each person?</em></h1>
      <p className="lede">{people} people, one after the other.</p>
      {each.map((minutes, index) => <fieldset className="person-length" key={index}>
        <legend>Person {index + 1}</legend>
        <div className="length-chips glide">{lengths.map(option => {
          const others = total - minutes
          return <button type="button" key={option} className="chip-choice" aria-pressed={minutes === option} disabled={others + option > MAX_VISIT_MINUTES}
            onClick={() => setEach(each.map((value, i) => (i === index ? option : value)))}>{shortLength(option)}</button>
        })}<GlidePill /></div>
      </fieldset>)}
      <p className="total-line"><b>{peopleSentence(each, noun)}</b>{price !== null && <> – <span className="figure" key={price}><RollingFigure text={money(price)} /></span></>}</p>
      {feeNote}
      {total < minimum && <p className="fine" role="status">{minimumSentence(area, minimum)} Please choose longer times.</p>}
      <div className="action-bar"><button className="btn--primary btn--lg btn--block" disabled={total < minimum} onClick={() => choose(each)}>Choose date &amp; time</button></div>
      <button type="button" className="btn--quiet group-toggle" onClick={() => setEach(null)}>Same length for everyone</button>
      {backToPeople}
    </>
  }

  return <>
    <h1 tabIndex={-1}>{people === 1 ? <>How much time would <em>you like?</em></> : <>How long for <em>{people} people?</em></>}</h1>
    <p className="lede">{people === 1 ? 'Choose a length and you\'ll go straight on to picking a time.' : 'One after the other, at the same address. Choose a length for everyone, or a different one for each person.'}</p>
    <div className="tiles tiles--durations">{sameOptions.map(minutes => {
      const durations = Array(people).fill(minutes)
      const price = optionTotal(prices, area, durations)
      // The big figure on the left already says how long, so the title says who for.
      const title = people === 1 ? '1 person' : `${people} people`
      const short = minutes * people < minimum
      const recommended = minutes === RECOMMENDED_MINUTES && !short
      const note = short ? `Under the ${hoursWords(minimum)} minimum here` : people === 1 ? `One ${lengthWord(minutes)} ${noun}` : `One after the other · ${hoursWords(minutes * people)} in total`
      return <button key={minutes} className="tile tile--wide tile--length" disabled={short} aria-label={`${minutes} minutes · ${people === 1 ? '1 person' : `${people} people, ${hoursWords(minutes * people)} in total`} · ${money(price)}${recommended ? ' · recommended' : ''}${short ? ` · under the ${hoursWords(minimum)} minimum here` : ''}`}
        aria-pressed={chosen.length === people && chosen.every(value => value === minutes)} onClick={() => choose(durations)}>
        <span className="length-figure" aria-hidden="true"><b className="figure">{minutes >= 120 && minutes % 60 === 0 ? minutes / 60 : minutes}</b><small>{minutes >= 120 && minutes % 60 === 0 ? 'hours' : 'min'}{people > 1 ? ' each' : ''}</small></span>
        <span className="tile-body">{recommended && <span className="recommended-tag">Recommended</span>}<strong className="tile-title">{title}</strong><span className="tile-note">{note}</span></span>
        <span className="tile-side"><b className="figure tile-price">{money(price)}</b></span>
      </button>
    })}</div>
    {minimumNote}
    {feeNote}
    {people > 1 && <button type="button" className="btn--quiet group-toggle" onClick={() => setEach(Array(people).fill(sameOptions[0] || lengths[0]))}>Different length for each person</button>}
    {backToPeople}
  </>
}
