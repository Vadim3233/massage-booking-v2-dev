import { useEffect, useRef, useState } from 'react'
import Icon from '../ui/icons.jsx'
import { countOpened, findPages, movePage, readMore, SORTS, sortPages, writeMore } from './moreMenu.js'

// More: every page that is not on the bottom bar. A search box, and a Sort button for the order of the list (ADR-133).
// `Link` is the workspace's own link, so a tap keeps to the same page load.
export default function MorePage({ groups, Link, navigate, signOut }) {
  const [more, setMore] = useState(readMore)
  const [typed, setTyped] = useState('')
  const [choosing, setChoosing] = useState(false)
  const [moving, setMoving] = useState(false)
  const [said, setSaid] = useState('')
  const tools = useRef(null)
  const sortButton = useRef(null)
  const moved = useRef(null)
  const pages = groups.flatMap(([, links]) => links)
  const searching = Boolean(typed.trim())
  const shown = searching ? findPages(pages, typed) : sortPages(pages, more)
  const arranging = moving && more.sort === 'own' && !searching
  const change = next => { setMore(next); writeMore(next) }

  useEffect(() => {
    if (!choosing) return
    const away = event => { if (!tools.current?.contains(event.target)) setChoosing(false) }
    document.addEventListener('pointerdown', away)
    return () => document.removeEventListener('pointerdown', away)
  }, [choosing])
  // A row that moved keeps the focus on its arrow, or on the other one once it reaches an end.
  useEffect(() => {
    if (!moved.current) return
    const { path, by } = moved.current
    moved.current = null
    const arrows = document.getElementById(`more-${path}`)?.querySelectorAll('button')
    const wanted = arrows?.[by < 0 ? 0 : 1]
    ;(wanted?.disabled ? arrows[by < 0 ? 1 : 0] : wanted)?.focus()
  }, [more.own])

  // Read again first: another tab may have changed the order since.
  const open = path => { const now = readMore(); writeMore({ ...now, opened: countOpened(now.opened, path) }); navigate(path) }
  const choose = sort => {
    setChoosing(false)
    setTyped('')
    sortButton.current?.focus()
    // The first time, his own order starts from the list as it is now, ready to be moved about.
    const first = sort === 'own' && !more.own.length
    if (first) setMoving(true)
    change({ ...more, sort, own: first ? sortPages(pages, more).map(([path]) => path) : more.own })
  }
  const move = ([path, name], by) => {
    const own = movePage(sortPages(pages, more).map(([key]) => key), path, by)
    moved.current = { path, by }
    setSaid(`${name}, ${own.indexOf(path) + 1} of ${own.length}`)
    change({ ...more, own })
  }
  const row = ([path, name], at, list) => <li key={path} id={arranging ? `more-${path}` : undefined}>
    {arranging
      ? <div className="more-moving"><span>{name}</span>
        <button type="button" aria-label={`Move ${name} up`} disabled={at === 0} onClick={() => move([path, name], -1)}><Icon name="up" size={20} /></button>
        <button type="button" aria-label={`Move ${name} down`} disabled={at === list.length - 1} onClick={() => move([path, name], 1)}><Icon name="down" size={20} /></button></div>
      : <Link href={path} navigate={open}>{name}</Link>}
  </li>

  return <section className="admin-review"><h1>More</h1>
    <div className="more-tools" ref={tools} onBlur={event => { if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setChoosing(false) }} onKeyDown={event => { if (event.key === 'Escape' && choosing) { event.stopPropagation(); setChoosing(false); sortButton.current?.focus() } }}>
      <form className="more-search" role="search" onSubmit={event => { event.preventDefault(); if (searching && shown.length) open(shown[0][0]) }}>
        <Icon name="search" size={20} />
        <input type="search" aria-label="Search the More menu" placeholder="Search" autoComplete="off" enterKeyHint="go" maxLength={60} value={typed} onChange={event => { setTyped(event.target.value); setChoosing(false) }} />
      </form>
      <button type="button" className="more-sort" ref={sortButton} aria-expanded={choosing} aria-controls="more-sorts" onClick={() => setChoosing(on => !on)}><Icon name="sort" size={20} />Sort</button>
      {choosing && <div id="more-sorts" className="more-sorts" role="group" aria-label="Sort the pages">
        {SORTS.map(([key, title, line]) => <button type="button" key={key} aria-pressed={more.sort === key} onClick={() => choose(key)}><span>{title}<small>{line}</small></span>{more.sort === key && <Icon name="tick" size={20} />}</button>)}
      </div>}
    </div>
    <p className="sr-only" role="status">{searching ? `${shown.length} ${shown.length === 1 ? 'page' : 'pages'} found` : arranging ? said : ''}</p>
    {!searching && more.sort === 'groups'
      ? groups.map(([title, links]) => <section key={title} aria-label={title}><h2 className="admin-group-title">{title}</h2><ul role="list" className="admin-menu">{links.map(row)}</ul></section>)
      : <>
        {!searching && <div className="more-now"><span>{SORTS.find(([key]) => key === more.sort)[1]}</span>
          {more.sort === 'own' && <button type="button" onClick={() => setMoving(on => !on)}>{moving ? 'Done' : 'Move pages'}</button>}</div>}
        {shown.length > 0 ? <ul role="list" className="admin-menu more-flat">{shown.map(row)}</ul> : <p>Nothing found. Try another word.</p>}
      </>}
    <button className="btn--quiet" onClick={signOut}>Sign out</button>
  </section>
}
