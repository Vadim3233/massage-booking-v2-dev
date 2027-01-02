import { useEffect, useState } from 'react'
import Icon from '../ui/icons.jsx'
import { chooseLook, LOOK_KEY, readLook } from './look.js'

// More › Light and dark: follow the phone or computer, or always stay light or dark. A tap shows it at once; there is nothing to save.
export default function LookSettings() {
  const [look, setLook] = useState(readLook)
  const [device] = useState(() => window.matchMedia?.('(pointer: coarse)').matches ? 'phone' : 'computer')
  // Changed in another tab of the same device.
  useEffect(() => {
    const changed = event => { if (event.key === LOOK_KEY || event.key === null) setLook(readLook()) }
    window.addEventListener('storage', changed)
    return () => window.removeEventListener('storage', changed)
  }, [])
  const choices = [
    ['device', device, `Same as my ${device}`, `Changes when your ${device} does`],
    ['light', 'sun', 'Always light', `Even when your ${device} is dark`],
    ['dark', 'moon', 'Always dark', `Even when your ${device} is light`],
  ]
  return <section className="admin-review" aria-labelledby="look-title">
    <header className="admin-review-heading"><div><h1 id="look-title">Light and dark</h1><p>How your Admin looks on this {device}. Clients are not affected.</p></div></header>
    <div className="look-choices" role="group" aria-labelledby="look-title">
      {choices.map(([key, icon, title, line]) => <button type="button" key={key} aria-pressed={look === key} onClick={() => { setLook(key); chooseLook(key) }}>
        <Icon name={icon === 'phone' ? 'mobile' : icon} size={24} /><span>{title}<small>{line}</small></span>{look === key && <Icon name="tick" size={20} />}</button>)}
    </div>
  </section>
}
