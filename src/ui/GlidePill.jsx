import { useCallback, useEffect, useLayoutEffect, useRef } from 'react'
import './glide.css'

const SIDES = ['left', 'right', 'top', 'bottom']

// The highlight behind the chosen option of a small row of choices. When the choice changes it glides there: the front edge goes first and the back
// edge catches up (ADR-130). Put it last inside the row, and give the row the class "glide". Until it has been measured, and wherever this does not
// run, the chosen option keeps its own highlight.
export default function GlidePill({ selector = '[aria-pressed=true]' }) {
  const pill = useRef(null)
  const last = useRef(null)
  const place = useCallback((moving) => {
    const row = pill.current?.parentElement
    if (!row) return
    const chosen = row.querySelector(selector)
    // Nothing chosen, or the row is hidden for a moment: no pill, and no glide from an old place later.
    if (!chosen?.offsetWidth) { delete row.dataset.glide; last.current = null; return }
    const next = { left: chosen.offsetLeft, right: row.clientWidth - chosen.offsetLeft - chosen.offsetWidth, top: chosen.offsetTop, bottom: row.clientHeight - chosen.offsetTop - chosen.offsetHeight }
    const before = last.current
    if (before && SIDES.every(side => before[side] === next[side])) return
    // Sideways or, where the options take two lines, straight up or down. A diagonal would cross the words in between, and a change of
    // screen or font size is not a choice: then it is simply there.
    const across = before && before.left !== next.left && before.top !== next.top
    const glides = moving && before && !across
    pill.current.dataset.x = !glides ? 'here' : next.left > before.left ? 'right' : 'left'
    pill.current.dataset.y = !glides ? 'here' : next.top > before.top ? 'down' : 'up'
    for (const side of SIDES) pill.current.style[side] = `${next[side]}px`
    last.current = next
    row.dataset.glide = 'on'
  }, [selector])
  // After every render, before it is painted: the choice may have changed.
  useLayoutEffect(() => { place(true) })
  useEffect(() => {
    if (typeof ResizeObserver === 'undefined') return undefined
    const row = pill.current.parentElement
    // The options too: their width changes when the font arrives.
    const observer = new ResizeObserver(() => place(false))
    observer.observe(row)
    for (const option of row.children) if (option !== pill.current) observer.observe(option)
    return () => observer.disconnect()
  }, [place])
  return <span ref={pill} className="glide-pill" aria-hidden="true" />
}
