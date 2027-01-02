// New booking glides to the next step after a choice made by touch or mouse (Vadim, 28 Dec 2026). Which step comes next, as a selector on the page.
export const STEP = {
  address: '.anb-address', area: '.anb-area', treatment: '#anb-treatment-title', length: '.anb-session', time: '#anb-time-title', payment: '#anb-payment-title', summary: '#anb-summary-title',
}

// After the client is known: whatever is still missing about where to go comes first, so it is not passed by.
export function afterClient({ address, areaId }) {
  if (!address?.trim()) return STEP.address
  return areaId ? STEP.treatment : STEP.area
}

// After a tap on one of the page's round choices, by the name of its group. With several people the lengths come one after another.
export function afterRadio(name, sessions) {
  if (name === 'admin-treatment') return STEP.length
  if (name === 'admin-payment') return STEP.summary
  const length = /^admin-length-(\d+)$/.exec(name)
  if (!length) return ''
  const next = Number(length[1]) + 1
  return next < sessions ? `.anb-session[data-session="${next}"]` : STEP.time
}
