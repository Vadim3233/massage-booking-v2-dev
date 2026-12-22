import { useCallback, useEffect, useRef, useState } from 'react'
import { alertsApi } from './alertsApi.js'
import { useReturnRefresh } from './useReturnRefresh.js'

// The new client bookings, and the people on the waitlist (ADR-128), for the cards at the top of the calendar (ADR-127), read again every minute, when the app is come back to and whenever
// `trigger` changes. A failure (or a database without the new function yet) leaves the last known list in place.
export function useNewBookings(trigger = 0, api = alertsApi, intervalMs = 60000) {
  const [rows, setRows] = useState([])
  const [waiting, setWaiting] = useState([])
  const [tick, setTick] = useState(0)
  const version = useRef(0)
  const refresh = useCallback(() => setTick(value => value + 1), [])
  useEffect(() => {
    const asked = ++version.current
    api.newBookings().then(list => { if (asked === version.current) setRows(list) }, () => {})
    let live = true
    api.todo().then(list => { if (live && list) setWaiting(list.filter(row => row.kind === 'waitlist')) }, () => {})
    return () => { live = false }
  }, [api, tick, trigger])
  useEffect(() => { const timer = setInterval(refresh, intervalMs); return () => clearInterval(timer) }, [refresh, intervalMs])
  useReturnRefresh(refresh)
  // An ordinary one goes at once; one that needs a yes stays until it is decided. An answer already on its way is older than this, so it is ignored.
  const seen = useCallback(async id => {
    version.current++
    setRows(list => list.filter(row => row.id !== id || row.needs_yes))
    try { await api.markSeen(id) } finally { refresh() }
  }, [api, refresh])
  return [rows, seen, refresh, waiting]
}
