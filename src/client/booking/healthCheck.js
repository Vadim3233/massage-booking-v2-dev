// The one-tap health question (ADR-126): what the page works out for itself. The words, the answers and what each one leads to come from the
// database (health_check_form), which also decides the outcome again when the booking is made, so nothing here is relied on.

// `picks` maps an answer's code to the people it is about (positions from 1). `changed` is a regular saying that something has changed.
export const newHealthAnswer = () => ({ changed: false, picks: {}, consent: false, agreed: [] })

export const HEALTH_WAIT = "I'd like to check your health note with you first."
// The answers are gone, but Vadim has still to say yes (20270109100000_delete_health_answers.sql).
export const healthWait = health => (health?.deleted_at ? "I'd still like to check a few things with you about your health first." : HEALTH_WAIT)

// What is asked before deleting (ADR-128). `can_delete` is 'all' for a client (every booking of theirs) and 'booking' from the link in an email.
export const deleteHealthQuestion = scope => [scope === 'booking' ? 'Delete the health answers on this booking?' : 'Delete your health answers?',
  `This removes what you told me, and what you told me about anyone you booked for${scope === 'booking' ? '' : ', on all your bookings'}. It can't be undone. Your ${scope === 'booking' ? 'booking stays as it is' : 'bookings stay as they are'}, and I'll ask you about your health again before your next massage.`]

const choices = form => form.wording.items.flatMap(item => item.choices.map(choice => ({ ...choice, item: item.label })))
export const choiceFor = (form, code) => choices(form).find(choice => choice.code === code)

// A regular sees one question, "Anything changed since last time?", until they say yes.
export const isRegular = form => Boolean(form.last)
export const showsIcons = (form, answer) => !isRegular(form) || answer.changed

// none, note, ask or stop: the most careful of what was chosen. A regular with nothing changed keeps what Vadim has still to look at.
export function healthOutcome(form, answer) {
  if (!showsIcons(form, answer)) return form.last.ask ? 'ask' : 'none'
  const found = Object.keys(answer.picks).map(code => choiceFor(form, code)?.outcome)
  return ['stop', 'ask', 'note'].find(level => found.includes(level)) || 'none'
}

// Which "not yet" message to show. The ones that need a doctor come first.
export function healthStop(form, answer) {
  const found = Object.keys(answer.picks).map(code => choiceFor(form, code)).filter(choice => choice?.outcome === 'stop').map(choice => choice.stop)
  const key = ['clot', 'doctor', 'bp'].find(one => found.includes(one)) || found[0]
  return key ? form.wording.stop[key] : null
}

export function togglePick(answer, code, people) {
  const picks = { ...answer.picks }
  // Taking an answer away takes back what an adult ticked for it.
  const agreed = answer.agreed.filter(one => one !== code)
  if (picks[code]) delete picks[code]
  // With one person there is nobody to ask about; with more, "Who is it?" follows.
  else picks[code] = people === 1 ? [1] : []
  return { ...answer, picks, agreed }
}

export function togglePerson(answer, code, position) {
  const now = answer.picks[code] || []
  return { ...answer, picks: { ...answer.picks, [code]: now.includes(position) ? now.filter(one => one !== position) : [...now, position].sort() } }
}

// The sentences an adult ticks for somebody under 18.
export const agreements = (form, answer) => Object.keys(answer.picks).map(code => choiceFor(form, code)).filter(choice => choice?.agree)
export const toggleAgreed = (answer, code) => ({ ...answer, agreed: answer.agreed.includes(code) ? answer.agreed.filter(one => one !== code) : [...answer.agreed, code] })

// What is still missing, in words for the client, or ''.
export function healthProblem(form, answer) {
  if (!showsIcons(form, answer)) return ''
  const picked = Object.entries(answer.picks)
  if (isRegular(form) && !picked.length) return 'Please tap what has changed, or tap “Nothing has changed”.'
  if (picked.some(([, people]) => !people.length)) return 'Please tap who it is about.'
  if (agreements(form, answer).some(choice => !answer.agreed.includes(choice.code))) return 'Please tick the box about the adult who will be there.'
  if (picked.length && !answer.consent) return 'Please tick the box so I can keep your health note.'
  return ''
}

export function healthPayload(form, answer, people) {
  if (!showsIcons(form, answer)) return { version: form.version, kind: 'no_change' }
  const picked = Object.entries(answer.picks)
  return { version: form.version, kind: 'answer', consent: Boolean(picked.length && answer.consent), ...(answer.agreed.length ? { agreed: answer.agreed } : {}),
    people: Array.from({ length: people }, (_, index) => ({ position: index + 1, codes: picked.filter(([, who]) => who.includes(index + 1)).map(([code]) => code) })) }
}

export function healthButton(form, answer) {
  const outcome = healthOutcome(form, answer)
  if (outcome === 'ask') return form.wording.button_ask
  return outcome === 'none' && showsIcons(form, answer) && !isRegular(form) ? form.wording.button_none : form.wording.button
}

// One line under a booking: what was said, for the client signed in to their account; for a guest or the link in an email, only that it is saved.
export function healthLine(health) {
  if (health?.deleted_at) {
    const day = new Date(health.deleted_at).toLocaleDateString('en-GB', { timeZone: 'Europe/London', day: 'numeric', month: 'long', year: 'numeric' })
    return `Health check: your answers were deleted on ${day}.`
  }
  if (!health?.state) return ''
  const change = ' Something changed? Just tell me before your visit.'
  if (!health.answers) return `Health check: saved.${change}`
  const said = health.answers.flatMap(person => (person.labels || []).map(label => (person.name && health.answers.length > 1 ? `${label} (${person.name})` : label)))
  return `Health check: you told me ${said.length ? said.join('; ') : 'none of these apply'}.${change}`
}
