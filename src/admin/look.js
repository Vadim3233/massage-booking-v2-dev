// Light or dark in the Admin, remembered on this phone or computer (ADR-134). index.html reads the same key before the page is drawn and does the painting,
// so a dark Admin never flashes white; it hears of a new choice through the event.
export const LOOK_KEY = 'vad-admin-look'
export const LOOKS = ['device', 'light', 'dark']

// Only when the browser would not save it: the choice for as long as the page is open.
let unsaved = null

export function readLook() {
  if (unsaved) return unsaved
  try {
    const saved = localStorage.getItem(LOOK_KEY)
    return LOOKS.includes(saved) ? saved : 'device'
  } catch { return 'device' }
}
export function chooseLook(look) {
  try { localStorage.setItem(LOOK_KEY, look); unsaved = null } catch { unsaved = look }
  window.dispatchEvent(new CustomEvent('vad-look', { detail: look }))
}
