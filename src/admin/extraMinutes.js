// Extra time on a booking, counted from the booking alone. Kept apart from extendApi.js so the server can use the messages that name it.
export const extensionsOf = booking => booking?.booking_extensions || []
// The extra time still to be paid by transfer (not the cash, free or received ones): what a reminder or To check names.
export const owedExtraMinutes = booking => extensionsOf(booking).filter(item => item.pay_by === 'transfer' && !item.received_at)
  .reduce((sum, item) => sum + Number(item.minutes || 0), 0)
