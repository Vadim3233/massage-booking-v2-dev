import { useEffect, useRef, useState } from 'react'
import Icon from '../ui/icons.jsx'

// Something to copy: its name, the text itself and a button.
export default function CopyRow({ label, value, hint, buttonLabel }) {
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState('')
  const timer = useRef(null)
  useEffect(() => () => clearTimeout(timer.current), [])
  async function copy() {
    try { await navigator.clipboard.writeText(value); setCopied(true); setError('') } catch { setCopied(false); setError('Could not copy it. Press and hold the link to copy it yourself.') }
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setCopied(false), 2400)
  }
  return <>
    <label className="admin-field">{label}<input readOnly value={value} onFocus={event => event.target.select()} />{hint && <span className="admin-detail-hint">{hint}</span>}</label>
    <button type="button" className="btn--tonal" onClick={copy}><Icon name={copied ? 'tick' : 'copy'} size={18} />{copied ? 'Copied' : buttonLabel}</button>
    <p className="sr-only" role="status">{copied ? `${label} copied` : ''}</p>
    {error && <p role="alert" className="admin-field-error">{error}</p>}
  </>
}
