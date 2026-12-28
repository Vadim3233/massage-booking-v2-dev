import { describe, expect, it } from 'vitest'
import { afterClient, afterRadio, STEP } from './nextStep.js'

describe('the next step in New booking', () => {
  it('goes to Treatment once the address and area are known, and otherwise to what is missing', () => {
    expect(afterClient({ address: '1 Example Street', areaId: 'a' })).toBe(STEP.treatment)
    expect(afterClient({ address: ' ', areaId: 'a' })).toBe(STEP.address)
    expect(afterClient({ address: undefined, areaId: '' })).toBe(STEP.address)
    expect(afterClient({ address: '1 Example Street', areaId: '' })).toBe(STEP.area)
  })
  it('goes from the treatment to the length, and from the length to the time', () => {
    expect(afterRadio('admin-treatment', 1)).toBe(STEP.length)
    expect(afterRadio('admin-length-0', 1)).toBe(STEP.time)
    expect(afterRadio('admin-payment', 1)).toBe(STEP.summary)
  })
  it('asks the length of each person before the time', () => {
    expect(afterRadio('admin-length-0', 2)).toBe('.anb-session[data-session="1"]')
    expect(afterRadio('admin-length-1', 2)).toBe(STEP.time)
  })
  it('stays put for any other choice, such as the address', () => expect(afterRadio('booking-address', 1)).toBe(''))
})
