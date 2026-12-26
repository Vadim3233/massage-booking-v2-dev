import { useState } from 'react'

// Grey shimmer in the size of what is coming, so little moves when it arrives (ADR-130). The words are for screen readers.
// rows: the height of each block, in pixels.
export function Loading({ label = 'Loading…', rows = [76, 76, 76] }) {
  return <div className="skeleton-rows" role="status"><span className="sr-only">{label}</span>
    {rows.map((height, index) => <span key={index} className="skeleton" style={{ height: `${height}px` }} />)}</div>
}

// A settings page on its way: the navy heading band is there from the start, with the fields under it.
export function PageLoading({ label = 'Loading…', rows = [72, 72, 72] }) {
  return <section className="admin-review">
    <header className="admin-review-heading is-loading" aria-hidden="true"><div><span className="band-title" /><span className="band-line" /></div></header>
    <Loading label={label} rows={rows} />
  </section>
}

// Grey shapes that melt into the real thing: while the content fades in, the shapes fade out on top of it, taking no room and no taps.
// Content that replaces content (another day that is already known) is instant.
export function Handoff({ loading, skeleton, children }) {
  const [ghost, setGhost] = useState(loading)
  if (loading && !ghost) setGhost(true)
  return <div className="handoff">
    {!loading && <div className={`handoff-content${ghost ? ' is-arriving' : ''}`}>{children}</div>}
    {ghost && <div className="handoff-ghost" aria-hidden="true" data-leaving={!loading || undefined}
      onAnimationEnd={event => { if (event.target === event.currentTarget && !loading) setGhost(false) }}>{skeleton}</div>}
  </div>
}
