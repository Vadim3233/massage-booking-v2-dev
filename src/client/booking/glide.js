// How far along a glide is (0 to 1) after a part of its time: it starts softly, and settles softly.
export const glideAt = part => (part <= 0 ? 0 : part >= 1 ? 1 : (1 - Math.cos(Math.PI * part)) / 2)

// The glide under way, if any: a new one takes over from it, so two never pull the page in different directions.
let stopLast = null

// Scrolls the page to an element slowly, in under two seconds (Vadim, 27 Dec 2026: the browser's own smooth scroll is too quick for a massage).
// The client is always in charge: a touch, the wheel, a key or going back stops it. No glide when the phone asks for less motion.
export function glideTo(element, { duration = 1700, gap = 16, centre = false } = {}) {
  if (!element) return
  stopLast?.()
  const from = window.scrollY
  const box = element.getBoundingClientRect()
  const furthest = document.documentElement.scrollHeight - window.innerHeight
  const to = Math.max(0, Math.min(furthest, from + box.top - (centre ? (window.innerHeight - box.height) / 2 : gap)))
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) { window.scrollTo(0, to); return }
  const stops = ['wheel', 'touchstart', 'keydown', 'pointerdown', 'popstate']
  let frame = 0
  let start = null
  const end = () => { cancelAnimationFrame(frame); for (const name of stops) window.removeEventListener(name, end) }
  const step = (now) => {
    start ??= now
    const part = (now - start) / duration
    window.scrollTo(0, from + (to - from) * glideAt(part))
    if (part < 1) frame = requestAnimationFrame(step)
    else end()
  }
  for (const name of stops) window.addEventListener(name, end, { passive: true })
  stopLast = end
  frame = requestAnimationFrame(step)
}

// Was a button pressed by touch or mouse? A press from the keyboard says 0. Only then does the page glide on by itself.
export const byHand = event => event.detail > 0

// Glides to the next step once the page has drawn what the choice changed. `find` looks for it then; nothing there means the page stays.
export function glideOn(find, options) {
  requestAnimationFrame(() => requestAnimationFrame(() => glideTo(find(), options)))
}
