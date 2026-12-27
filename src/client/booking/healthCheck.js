// The one-tap health question (ADR-126): what the page works out for itself. The words, the answers and what each one leads to come from the
// database (health_check_form), which also decides the outcome again when the booking is made, so nothing here is relied on.

// `picks` maps an answer's code to the people it is about (positions from 1). `changed` is a regular saying that something has changed.
// `none` is a client saying that none of them apply, or a regular saying that nothing has changed: said on purpose. Nothing is chosen
// for anyone when the page opens, so the question cannot be passed over (Vadim, 27 Dec 2026).
export const newHealthAnswer = () => ({ changed: false, none: false, picks: {}, consent: false, agreed: [] })

export const HEALTH_WAIT = "I'd like to check your health note with you first."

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
  return { ...answer, none: false, picks, agreed }
}

// "None of these" clears whatever was tapped before; a second tap takes it back.
export const toggleNone = answer => ({ ...newHealthAnswer(), changed: answer.changed, none: !answer.none })

export function togglePerson(answer, code, position) {
  const now = answer.picks[code] || []
  return { ...answer, picks: { ...answer.picks, [code]: now.includes(position) ? now.filter(one => one !== position) : [...now, position].sort() } }
}

// The sentences an adult ticks for somebody under 18.
export const agreements = (form, answer) => Object.keys(answer.picks).map(code => choiceFor(form, code)).filter(choice => choice?.agree)
export const toggleAgreed = (answer, code) => ({ ...answer, agreed: answer.agreed.includes(code) ? answer.agreed.filter(one => one !== code) : [...answer.agreed, code] })

// What is still missing, in words for the client, or ''.
export function healthProblem(form, answer) {
  if (!showsIcons(form, answer)) return answer.none ? '' : 'Please tap No or Yes.'
  const picked = Object.entries(answer.picks)
  if (!picked.length && !answer.none && !isRegular(form)) return 'Please tap what applies, or “None of these”.'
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

export const healthButton = (form, answer) => (healthOutcome(form, answer) === 'ask' ? form.wording.button_ask : 'Reserve my appointment')

// What the grey button says while the question is not finished, or ''. A tap on it goes to what is missing.
export function healthWaiting(form, answer) {
  if (!healthProblem(form, answer)) return ''
  const people = Object.values(answer.picks)
  if (!people.length) return 'Answer the question above'
  return people.some(one => !one.length) ? 'Say who it is about' : 'Tick the box above'
}

// One line under a booking: what was said, for the client signed in to their account; for a guest or the link in an email, only that it is saved.
export function healthLine(health) {
  if (!health?.state) return ''
  const change = ' Something changed? Just tell me before your visit.'
  if (!health.answers) return `Health check: saved.${change}`
  const said = health.answers.flatMap(person => (person.labels || []).map(label => (person.name && health.answers.length > 1 ? `${label} (${person.name})` : label)))
  return `Health check: you told me ${said.length ? said.join('; ') : 'none of these apply'}.${change}`
}
