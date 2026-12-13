import { describe, expect, it } from 'vitest'
import { anchorReleaseInstant, getAvailableTimes } from './schedulingEngine'

describe('Chain Mode scheduling engine', () => {
  it('returns the anchor time for an empty anchored day', () => {
    const result = getAvailableTimes({
      workingHours: {
        start: '10:00',
        end: '20:00',
      },
      anchor: '15:00',
      bookings: [],
      holds: [],
      blockedPeriods: [],
      requestedDurationMinutes: 60,
      travelBufferMinutes: 60,
    })

    expect(result).toEqual(['15:00'])
  })

  it('returns multiple valid times for an empty day without an anchor', () => {
    const result = getAvailableTimes({
      workingHours: {
        start: '10:00',
        end: '14:00',
      },
      anchor: null,
      bookings: [],
      holds: [],
      blockedPeriods: [],
      requestedDurationMinutes: 60,
      travelBufferMinutes: 60,
    })

    expect(result).toEqual([
      '10:00',
      '10:30',
      '11:00',
      '11:30',
      '12:00',
      '12:30',
      '13:00',
    ])
  })

  it('returns the correct before-chain slot', () => {
    const result = getAvailableTimes({
      workingHours: {
        start: '10:00',
        end: '20:00',
      },
      anchor: null,
      bookings: [
        {
          start: '15:00',
          end: '16:00',
        },
      ],
      holds: [],
      blockedPeriods: [],
      requestedDurationMinutes: 60,
      travelBufferMinutes: 60,
    })

    expect(result).toContain('13:00')
  })

  it('returns the correct after-chain slot', () => {
    const result = getAvailableTimes({
      workingHours: {
        start: '10:00',
        end: '20:00',
      },
      anchor: null,
      bookings: [
        {
          start: '15:00',
          end: '16:00',
        },
      ],
      holds: [],
      blockedPeriods: [],
      requestedDurationMinutes: 60,
      travelBufferMinutes: 60,
    })

    expect(result).toContain('17:00')
  })

  it('moves the before-chain slot earlier for a 90-minute treatment', () => {
    const result = getAvailableTimes({
      workingHours: {
        start: '10:00',
        end: '20:00',
      },
      anchor: null,
      bookings: [
        {
          start: '15:00',
          end: '16:00',
        },
      ],
      holds: [],
      blockedPeriods: [],
      requestedDurationMinutes: 90,
      travelBufferMinutes: 60,
    })

    expect(result).toEqual(['12:30', '17:00'])
  })

  it('does not return an after-chain slot when the treatment would finish after working hours', () => {
    const result = getAvailableTimes({
      workingHours: {
        start: '10:00',
        end: '18:00',
      },
      anchor: null,
      bookings: [
        {
          start: '15:00',
          end: '16:00',
        },
      ],
      holds: [],
      blockedPeriods: [],
      requestedDurationMinutes: 90,
      travelBufferMinutes: 60,
    })

    expect(result).toEqual(['12:30'])
  })

  it('allows the last treatment to finish exactly at the end of working hours', () => {
    const result = getAvailableTimes({
      workingHours: {
        start: '10:00',
        end: '20:00',
      },
      anchor: null,
      bookings: [],
      holds: [],
      blockedPeriods: [],
      requestedDurationMinutes: 120,
      travelBufferMinutes: 60,
    })

    expect(result.at(-1)).toBe('18:00')
  })

  it('uses the outer boundaries of multiple bookings (and a gap only snug against a neighbour)', () => {
    const result = getAvailableTimes({
      workingHours: {
        start: '10:00',
        end: '22:00',
      },
      anchor: null,
      bookings: [
        {
          start: '15:00',
          end: '16:00',
        },
        {
          start: '18:00',
          end: '19:00',
        },
      ],
      holds: [],
      blockedPeriods: [],
      requestedDurationMinutes: 60,
      travelBufferMinutes: 60,
    })

    expect(result).toEqual(['13:00', '20:00'])
  })

  it('removes a chain-edge slot when a blocked period overlaps it', () => {
    const result = getAvailableTimes({
      workingHours: {
        start: '10:00',
        end: '20:00',
      },
      anchor: null,
      bookings: [
        {
          start: '15:00',
          end: '16:00',
        },
      ],
      holds: [],
      blockedPeriods: [
        {
          start: '17:00',
          end: '18:00',
        },
      ],
      requestedDurationMinutes: 60,
      travelBufferMinutes: 60,
    })

    expect(result).toEqual(['13:00'])
  })

  it('treats an active hold like a temporary booking in the chain', () => {
    const result = getAvailableTimes({
      workingHours: {
        start: '10:00',
        end: '22:00',
      },
      anchor: null,
      bookings: [
        {
          start: '15:00',
          end: '16:00',
        },
      ],
      holds: [
        {
          start: '17:00',
          end: '18:00',
          expiresAt: '2026-09-23T16:30:00Z',
        },
      ],
      blockedPeriods: [],
      currentTime: '2026-09-23T15:30:00Z',
      requestedDurationMinutes: 60,
      travelBufferMinutes: 60,
    })

    expect(result).toEqual(['13:00', '19:00'])
  })

  it('ignores an expired hold', () => {
    const result = getAvailableTimes({
      workingHours: {
        start: '10:00',
        end: '20:00',
      },
      anchor: null,
      bookings: [
        {
          start: '15:00',
          end: '16:00',
        },
      ],
      holds: [
        {
          start: '17:00',
          end: '18:00',
          expiresAt: '2026-09-23T14:30:00Z',
        },
      ],
      blockedPeriods: [],
      currentTime: '2026-09-23T15:30:00Z',
      requestedDurationMinutes: 60,
      travelBufferMinutes: 60,
    })

    expect(result).toEqual(['13:00', '17:00'])
  })

  it('handles a 120-minute treatment at both chain edges', () => {
    const result = getAvailableTimes({
      workingHours: {
        start: '10:00',
        end: '22:00',
      },
      anchor: null,
      bookings: [
        {
          start: '15:00',
          end: '16:00',
        },
      ],
      holds: [],
      blockedPeriods: [],
      requestedDurationMinutes: 120,
      travelBufferMinutes: 60,
    })

    expect(result).toEqual(['12:00', '17:00'])
  })

  it('uses a custom 30-minute travel buffer', () => {
    const result = getAvailableTimes({
      workingHours: {
        start: '10:00',
        end: '20:00',
      },
      anchor: null,
      bookings: [
        {
          start: '15:00',
          end: '16:00',
        },
      ],
      holds: [],
      blockedPeriods: [],
      requestedDurationMinutes: 60,
      travelBufferMinutes: 30,
    })

    expect(result).toEqual(['13:30', '16:30'])
  })

  it('supports zero travel buffer when explicitly requested', () => {
    const result = getAvailableTimes({
      workingHours: {
        start: '10:00',
        end: '20:00',
      },
      anchor: null,
      bookings: [
        {
          start: '15:00',
          end: '16:00',
        },
      ],
      holds: [],
      blockedPeriods: [],
      requestedDurationMinutes: 60,
      travelBufferMinutes: 0,
    })

    expect(result).toEqual(['14:00', '16:00'])
  })

  it('allows a before-chain treatment to start exactly at working-hours start', () => {
    const result = getAvailableTimes({
      workingHours: {
        start: '10:00',
        end: '20:00',
      },
      anchor: null,
      bookings: [
        {
          start: '12:00',
          end: '13:00',
        },
      ],
      holds: [],
      blockedPeriods: [],
      requestedDurationMinutes: 60,
      travelBufferMinutes: 60,
    })

    expect(result).toEqual(['10:00', '14:00'])
  })

  it('returns no edge slot when both sides fall outside working hours', () => {
    const result = getAvailableTimes({
      workingHours: {
        start: '14:00',
        end: '17:00',
      },
      anchor: null,
      bookings: [
        {
          start: '15:00',
          end: '16:00',
        },
      ],
      holds: [],
      blockedPeriods: [],
      requestedDurationMinutes: 60,
      travelBufferMinutes: 60,
    })

    expect(result).toEqual([])
  })

  it('uses chain boundaries correctly when bookings are not sorted', () => {
    const result = getAvailableTimes({
      workingHours: {
        start: '10:00',
        end: '22:00',
      },
      anchor: null,
      bookings: [
        {
          start: '18:00',
          end: '19:00',
        },
        {
          start: '15:00',
          end: '16:00',
        },
      ],
      holds: [],
      blockedPeriods: [],
      requestedDurationMinutes: 60,
      travelBufferMinutes: 60,
    })

    expect(result).toEqual(['13:00', '20:00'])
  })

  it('uses an active hold as the chain even when there are no confirmed bookings', () => {
    const result = getAvailableTimes({
      workingHours: {
        start: '10:00',
        end: '20:00',
      },
      anchor: null,
      bookings: [],
      holds: [
        {
          start: '15:00',
          end: '16:00',
          expiresAt: '2026-09-23T17:00:00Z',
        },
      ],
      blockedPeriods: [],
      currentTime: '2026-09-23T16:00:00Z',
      requestedDurationMinutes: 60,
      travelBufferMinutes: 60,
    })

    expect(result).toEqual(['13:00', '17:00'])
  })

  it('treats a hold expiring exactly now as expired', () => {
    const result = getAvailableTimes({
      workingHours: {
        start: '10:00',
        end: '20:00',
      },
      anchor: null,
      bookings: [
        {
          start: '15:00',
          end: '16:00',
        },
      ],
      holds: [
        {
          start: '17:00',
          end: '18:00',
          expiresAt: '2026-09-23T16:00:00Z',
        },
      ],
      blockedPeriods: [],
      currentTime: '2026-09-23T16:00:00Z',
      requestedDurationMinutes: 60,
      travelBufferMinutes: 60,
    })

    expect(result).toEqual(['13:00', '17:00'])
  })

  it('does not offer an anchor before working hours', () => {
    const result = getAvailableTimes({
      workingHours: {
        start: '10:00',
        end: '20:00',
      },
      anchor: '09:30',
      bookings: [],
      holds: [],
      blockedPeriods: [],
      requestedDurationMinutes: 60,
      travelBufferMinutes: 60,
    })

    expect(result).toEqual([])
  })

  it('does not offer an anchor when treatment would finish after working hours', () => {
    const result = getAvailableTimes({
      workingHours: {
        start: '10:00',
        end: '20:00',
      },
      anchor: '19:30',
      bookings: [],
      holds: [],
      blockedPeriods: [],
      requestedDurationMinutes: 60,
      travelBufferMinutes: 60,
    })

    expect(result).toEqual([])
  })

  it('does not offer an anchor when a blocked period overlaps the treatment', () => {
    const result = getAvailableTimes({
      workingHours: {
        start: '10:00',
        end: '20:00',
      },
      anchor: '15:00',
      bookings: [],
      holds: [],
      blockedPeriods: [
        {
          start: '15:30',
          end: '16:30',
        },
      ],
      requestedDurationMinutes: 60,
      travelBufferMinutes: 60,
    })

    expect(result).toEqual([])
  })

  it('does not reduce empty-day treatment availability because of travel buffer', () => {
    const result = getAvailableTimes({
      workingHours: {
        start: '10:00',
        end: '14:00',
      },
      anchor: null,
      bookings: [],
      holds: [],
      blockedPeriods: [],
      requestedDurationMinutes: 60,
      travelBufferMinutes: 120,
    })

    expect(result.at(-1)).toBe('13:00')
  })

  it('removes only empty-day starts whose treatment overlaps blocked time', () => {
    const result = getAvailableTimes({
      workingHours: {
        start: '10:00',
        end: '14:00',
      },
      anchor: null,
      bookings: [],
      holds: [],
      blockedPeriods: [
        {
          start: '11:00',
          end: '12:00',
        },
      ],
      requestedDurationMinutes: 60,
      travelBufferMinutes: 60,
    })

    expect(result).toEqual([
      '10:00',
      '12:00',
      '12:30',
      '13:00',
    ])
  })

  it('removes an after-chain slot when blocked time overlaps required travel', () => {
    const result = getAvailableTimes({
      workingHours: {
        start: '10:00',
        end: '20:00',
      },
      anchor: null,
      bookings: [
        {
          start: '15:00',
          end: '16:00',
        },
      ],
      holds: [],
      blockedPeriods: [
        {
          start: '16:30',
          end: '16:45',
        },
      ],
      requestedDurationMinutes: 60,
      travelBufferMinutes: 60,
    })

    expect(result).toEqual(['13:00'])
  })

  it('removes a before-chain slot when blocked time overlaps required travel', () => {
    const result = getAvailableTimes({
      workingHours: {
        start: '10:00',
        end: '20:00',
      },
      anchor: null,
      bookings: [
        {
          start: '15:00',
          end: '16:00',
        },
      ],
      holds: [],
      blockedPeriods: [
        {
          start: '14:30',
          end: '14:45',
        },
      ],
      requestedDurationMinutes: 60,
      travelBufferMinutes: 60,
    })

    expect(result).toEqual(['17:00'])
  })


  it('allows an edge slot when blocked time ends exactly at the reserved interval start', () => {
    const result = getAvailableTimes({
      workingHours: {
        start: '10:00',
        end: '20:00',
      },
      anchor: null,
      bookings: [
        {
          start: '15:00',
          end: '16:00',
        },
      ],
      holds: [],
      blockedPeriods: [
        {
          start: '12:00',
          end: '13:00',
        },
      ],
      requestedDurationMinutes: 60,
      travelBufferMinutes: 60,
    })

    expect(result).toEqual(['13:00', '17:00'])
  })

  it('allows an edge slot when blocked time starts exactly at the reserved interval end', () => {
    const result = getAvailableTimes({
      workingHours: {
        start: '10:00',
        end: '20:00',
      },
      anchor: null,
      bookings: [
        {
          start: '15:00',
          end: '16:00',
        },
      ],
      holds: [],
      blockedPeriods: [
        {
          start: '18:00',
          end: '19:00',
        },
      ],
      requestedDurationMinutes: 60,
      travelBufferMinutes: 60,
    })

    expect(result).toEqual(['13:00', '17:00'])
  })

  it('uses the outer boundaries of confirmed bookings and active holds together', () => {
    const result = getAvailableTimes({
      workingHours: {
        start: '09:00',
        end: '22:00',
      },
      anchor: null,
      bookings: [
        {
          start: '15:00',
          end: '16:00',
        },
      ],
      holds: [
        {
          start: '18:00',
          end: '19:00',
          expiresAt: '2026-09-23T18:00:00Z',
        },
      ],
      blockedPeriods: [],
      currentTime: '2026-09-23T16:00:00Z',
      requestedDurationMinutes: 60,
      travelBufferMinutes: 60,
    })

    expect(result).toEqual(['13:00', '20:00'])
  })

  it('ignores expired holds when active holds are also present', () => {
    const result = getAvailableTimes({
      workingHours: {
        start: '09:00',
        end: '22:00',
      },
      anchor: null,
      bookings: [],
      holds: [
        {
          start: '12:00',
          end: '13:00',
          expiresAt: '2026-09-23T15:00:00Z',
        },
        {
          start: '15:00',
          end: '16:00',
          expiresAt: '2026-09-23T18:00:00Z',
        },
      ],
      blockedPeriods: [],
      currentTime: '2026-09-23T16:00:00Z',
      requestedDurationMinutes: 60,
      travelBufferMinutes: 60,
    })

    expect(result).toEqual(['13:00', '17:00'])
  })

  it('applies multiple blocked periods independently on an empty day', () => {
    const result = getAvailableTimes({
      workingHours: {
        start: '10:00',
        end: '15:00',
      },
      anchor: null,
      bookings: [],
      holds: [],
      blockedPeriods: [
        {
          start: '10:30',
          end: '11:00',
        },
        {
          start: '13:00',
          end: '13:30',
        },
      ],
      requestedDurationMinutes: 60,
      travelBufferMinutes: 60,
    })

    expect(result).toEqual([
      '11:00',
      '11:30',
      '12:00',
      '13:30',
      '14:00',
    ])
  })

})

describe('releasing a first appointment that nobody has booked', () => {
  const emptyDay = {
    workingHours: { start: '10:00', end: '14:00' },
    anchor: '12:00',
    date: '2031-05-07',
    anchorReleaseMinutes: 17 * 60,
    requestedDurationMinutes: 60,
  }
  const everyTime = ['10:00', '10:30', '11:00', '11:30', '12:00', '12:30', '13:00']

  it('offers only the first appointment before the release time on the evening before', () => {
    expect(getAvailableTimes({ ...emptyDay, currentTime: '2031-04-30T12:00:00+01:00' })).toEqual(['12:00'])
    expect(getAvailableTimes({ ...emptyDay, currentTime: '2031-05-06T16:59:00+01:00' })).toEqual(['12:00'])
  })

  it('opens an empty day to every usual time from the release time on, even after the first appointment has passed', () => {
    expect(getAvailableTimes({ ...emptyDay, currentTime: '2031-05-06T17:00:00+01:00' })).toEqual(everyTime)
    expect(getAvailableTimes({ ...emptyDay, currentTime: '2031-05-07T16:00:00+01:00' })).toEqual(everyTime)
  })

  it('keeps the first appointment when there is no release time', () => {
    expect(getAvailableTimes({ ...emptyDay, anchorReleaseMinutes: null, currentTime: '2031-05-07T09:00:00+01:00' })).toEqual(['12:00'])
  })

  it('does nothing without a date to count the evening before from', () => {
    expect(getAvailableTimes({ ...emptyDay, date: undefined, currentTime: '2031-05-07T09:00:00+01:00' })).toEqual(['12:00'])
  })

  it('changes nothing on a day that has a booking, before or after the release time', () => {
    const booked = {
      ...emptyDay,
      workingHours: { start: '10:00', end: '20:00' },
      anchor: '15:00',
      bookings: [{ start: '15:00', end: '16:00' }],
    }
    expect(getAvailableTimes({ ...booked, currentTime: '2031-05-06T16:59:00+01:00' })).toEqual(['13:00', '17:00'])
    expect(getAvailableTimes({ ...booked, currentTime: '2031-05-06T17:00:00+01:00' })).toEqual(['13:00', '17:00'])
  })

  it('counts the evening before in London time, either side of the clocks changing', () => {
    // The clocks went forward on 30 March 2031, so 17:00 in London is 16:00 UTC.
    const spring = { ...emptyDay, date: '2031-03-31' }
    expect(getAvailableTimes({ ...spring, currentTime: '2031-03-30T15:59:00Z' })).toEqual(['12:00'])
    expect(getAvailableTimes({ ...spring, currentTime: '2031-03-30T16:00:00Z' })).toEqual(everyTime)
    // The clocks went back on 26 October 2031, so 17:00 in London is 17:00 UTC.
    const autumn = { ...emptyDay, date: '2031-10-27' }
    expect(getAvailableTimes({ ...autumn, currentTime: '2031-10-26T16:59:00Z' })).toEqual(['12:00'])
    expect(getAvailableTimes({ ...autumn, currentTime: '2031-10-26T17:00:00Z' })).toEqual(everyTime)
  })

  it('works out the moment of release directly', () => {
    expect(new Date(anchorReleaseInstant('2031-05-07', 17 * 60)).toISOString()).toBe('2031-05-06T16:00:00.000Z')
    expect(new Date(anchorReleaseInstant('2031-12-02', 17 * 60)).toISOString()).toBe('2031-12-01T17:00:00.000Z')
    expect(new Date(anchorReleaseInstant('2031-05-07', 0)).toISOString()).toBe('2031-05-05T23:00:00.000Z')
    expect(new Date(anchorReleaseInstant('2031-05-01', 23 * 60 + 59)).toISOString()).toBe('2031-04-30T22:59:00.000Z')
  })
})

describe('a flexible schedule', () => {
  const clock = (minutes) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`
  const range = (from, to) => {
    const times = []
    for (let minutes = from; minutes <= to; minutes += 30) times.push(clock(minutes))
    return times
  }
  const booking = (start, minutes = 60) => ({ start: clock(start), end: clock(start + minutes) })
  const block = (start, end) => ({ start: clock(start), end: clock(end) })
  const day = { workingHours: { start: '10:00', end: '20:00' }, anchor: null, requestedDurationMinutes: 60, travelBufferMinutes: 60 }
  const chain = (extra) => getAvailableTimes({ ...day, ...extra })
  const flexible = (extra) => getAvailableTimes({ ...day, scheduleMode: 'flexible', ...extra })

  it('is a chain unless the day says flexible', () => {
    expect(getAvailableTimes({ ...day, bookings: [booking(900)] })).toEqual(['13:00', '17:00'])
    expect(getAvailableTimes({ ...day, scheduleMode: 'chain', bookings: [booking(900)] })).toEqual(['13:00', '17:00'])
  })

  it('offers every half hour with room for travel on both sides of a booking, where a chain offers only the two ends', () => {
    expect(flexible({ bookings: [booking(900)] })).toEqual([...range(600, 780), ...range(1020, 1140)])
  })

  it('offers every half hour of the gap between two bookings, where a chain offers only the times snug against them', () => {
    const bookings = [booking(600), booking(1080)]
    expect(chain({ bookings })).toEqual(['12:00', '16:00'])
    expect(flexible({ bookings })).toEqual(range(720, 960))
  })

  it('offers a gap that has exactly an hour of travel on each side', () => {
    const bookings = [booking(600), booking(840)]
    expect(chain({ bookings })).toEqual(['12:00', '16:00'])
    expect(flexible({ bookings })).toEqual(['12:00', ...range(960, 1140)])
  })

  it('does not depend on the order the bookings are listed in', () => {
    expect(flexible({ bookings: [booking(840), booking(600)] })).toEqual(flexible({ bookings: [booking(600), booking(840)] }))
  })

  it('treats a time a client is holding as an appointment, and ignores a hold that has run out', () => {
    const now = '2031-01-01T00:00:00Z'
    const active = { ...booking(900), expiresAt: '2031-12-31T00:00:00Z' }
    const expired = { ...booking(900), expiresAt: '2030-12-31T00:00:00Z' }
    expect(flexible({ holds: [active], currentTime: now })).toEqual([...range(600, 780), ...range(1020, 1140)])
    expect(flexible({ holds: [expired], currentTime: now })).toEqual(range(600, 1140))
  })

  it('uses the travel time it is given', () => {
    expect(flexible({ bookings: [booking(900)], travelBufferMinutes: 30 })).toEqual([...range(600, 810), ...range(990, 1140)])
    expect(flexible({ bookings: [booking(900)], travelBufferMinutes: 0 })).toEqual([...range(600, 840), ...range(960, 1140)])
  })

  it('keeps a treatment inside the working hours', () => {
    // A two-hour treatment after the 10:00 booking and an hour of travel can start at 12:00, and the last start that finishes by 20:00 is 18:00.
    expect(flexible({ bookings: [booking(600)], requestedDurationMinutes: 120 })).toEqual(range(720, 1080))
  })

  it('never offers a time that overlaps blocked time, and keeps the travel to and from a booking clear of it', () => {
    // Lunch from 13:00 to 14:00 before a 15:00 booking.
    expect(flexible({ bookings: [booking(900)], blockedPeriods: [block(780, 840)] })).toEqual([...range(600, 720), ...range(1020, 1140)])
    // A dentist from 12:00 to 13:00 after a 10:00 booking: 13:00 and 13:30 would need the travel to run through the dentist.
    expect(flexible({ bookings: [booking(600)], blockedPeriods: [block(720, 780)] })).toEqual(range(840, 1140))
    // A gym from 13:00 to 13:30 in the hour of travel before a 14:00 booking: nothing can go before that booking.
    expect(flexible({ bookings: [booking(840)], blockedPeriods: [block(780, 810)] })).toEqual(range(960, 1140))
  })

  it('lets a first appointment start as blocked time ends, because there is no travel into it', () => {
    expect(flexible({ bookings: [booking(1080)], blockedPeriods: [block(600, 660)] })).toEqual(range(660, 960))
  })

  it('still follows the first appointment and its release time on a day with no bookings', () => {
    const empty = { workingHours: { start: '10:00', end: '14:00' }, anchor: '12:00', date: '2031-05-07', anchorReleaseMinutes: 17 * 60 }
    expect(flexible({ ...empty, currentTime: '2031-05-06T16:59:00+01:00' })).toEqual(['12:00'])
    expect(flexible({ ...empty, currentTime: '2031-05-06T17:00:00+01:00' })).toEqual(['10:00', '10:30', '11:00', '11:30', '12:00', '12:30', '13:00'])
    // With a booking, the first appointment no longer matters.
    expect(flexible({ ...empty, workingHours: { start: '10:00', end: '20:00' }, bookings: [booking(900)], currentTime: '2031-05-06T16:59:00+01:00' }))
      .toEqual([...range(600, 780), ...range(1020, 1140)])
  })

  it('always offers everything a chain day would, over many combinations of bookings, blocked time, treatment length and travel', () => {
    const bookingSets = [[], [900], [600], [1140], [600, 1080], [600, 840], [780, 900], [660, 840, 1020]]
    const blockSets = [[], [[780, 840]], [[720, 780]], [[780, 810]], [[600, 660]], [[1080, 1140]], [[720, 780], [1020, 1080]]]
    let compared = 0
    for (const starts of bookingSets) {
      for (const blocks of blockSets) {
        for (const requestedDurationMinutes of [60, 90, 120]) {
          for (const travelBufferMinutes of [0, 30, 60]) {
            const input = { bookings: starts.map((start) => booking(start)), blockedPeriods: blocks.map(([from, to]) => block(from, to)), requestedDurationMinutes, travelBufferMinutes }
            expect(flexible(input), JSON.stringify(input)).toEqual(expect.arrayContaining(chain(input)))
            compared += 1
          }
        }
      }
    }
    expect(compared).toBe(8 * 7 * 3 * 3)
  })
})

describe('a chain day with a gap between appointments (owner rule, 11 Dec 2026)', () => {
  const clock = (minutes) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`
  const booking = (start, minutes = 60) => ({ start: clock(start), end: clock(start + minutes) })
  const block = (start, end) => ({ start: clock(start), end: clock(end) })
  // Sunday 13 Dec 2026: working 11:30 to 21:30, bookings 11:30 (90 min), 17:00 (90 min), 19:30 (120 min); 14:00 was cancelled.
  const sunday = {
    workingHours: { start: '11:30', end: '21:30' },
    anchor: null,
    travelBufferMinutes: 60,
    bookings: [booking(690, 90), booking(1020, 90), booking(1170, 120)],
  }
  const times = (minutes, extra) => getAvailableTimes({ ...sunday, requestedDurationMinutes: minutes, ...extra })

  it('offers the freed gap for every length that fits, snug against a neighbour', () => {
    expect(times(60)).toEqual(['14:00', '15:00'])
    expect(times(90)).toEqual(['14:00', '14:30'])
    expect(times(120)).toEqual(['14:00'])
  })

  it('offers nothing in the gap when the length does not fit with travel on both sides', () => {
    expect(times(150)).toEqual([])
  })

  it('counts a time a client is holding as an appointment', () => {
    const holds = [{ start: '14:00', end: '15:00', expiresAt: '2099-01-01T00:00:00Z' }]
    expect(times(60, { holds })).toEqual([])
    const expired = [{ start: '14:00', end: '15:00', expiresAt: '2000-01-01T00:00:00Z' }]
    expect(times(60, { holds: expired })).toEqual(['14:00', '15:00'])
  })

  it('keeps blocked time off the treatment and the travel on both sides', () => {
    expect(times(60, { blockedPeriods: [block(780, 810)] })).toEqual(['15:00']) // 13:00-13:30, travel into 14:00
    expect(times(60, { blockedPeriods: [block(960, 990)] })).toEqual(['14:00']) // 16:00-16:30, travel out of 15:00
    expect(times(60, { blockedPeriods: [block(840, 900)] })).toEqual([]) // 14:00-15:00
  })

  it('still offers the two ends of the day as before', () => {
    const day = { workingHours: { start: '10:00', end: '22:00' }, anchor: null, travelBufferMinutes: 60, requestedDurationMinutes: 60 }
    const bookings = [booking(720), booking(1080)]
    expect(getAvailableTimes({ ...day, bookings })).toEqual(['10:00', '14:00', '16:00', '20:00'])
  })

  it('handles several gaps and overlapping appointments', () => {
    const day = { workingHours: { start: '09:00', end: '22:00' }, anchor: null, travelBufferMinutes: 60, requestedDurationMinutes: 60 }
    const bookings = [booking(600), booking(600, 90), booking(870), booking(1200)]
    // 10:00-11:30 (two people), 14:30-15:30, 20:00-21:00: 12:30 fits the first gap exactly; 16:30 and 18:00 are snug in the second.
    expect(getAvailableTimes({ ...day, bookings })).toEqual(['12:30', '16:30', '18:00'])
  })

  it('does not offer a gap time outside the working hours (and never one in the middle of a gap)', () => {
    const day = { workingHours: { start: '13:00', end: '18:00' }, anchor: null, travelBufferMinutes: 60, requestedDurationMinutes: 60 }
    const bookings = [booking(600), booking(1200)] // Admin booked both outside the hours
    // The snug times would be 12:00 and 18:00, both outside the hours.
    expect(getAvailableTimes({ ...day, bookings })).toEqual([])
  })
})
