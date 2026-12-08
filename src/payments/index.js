// Payments: the card company the hotel takes deposits through. This file is the module's public contract.
//
// P12c: the money is with a card company now - another company's system. It commits every charge and
// refund at once and offers exactly two calls, each carrying a request id the hotel made. It will never
// hold a transaction open for the hotel, so two-phase commit is off the table and the booking is a saga.
//
// A card company keeps this promise (JavaScript has no interface keyword). A request id it has seen is
// answered from its own record and never acted on twice, so the hotel may send the same call as often as
// it likes. Amounts are in euros. A card company that asks a database answers with a Promise; the saga
// awaits every answer.
//
//   charge(requestId, reservationId, guestEmail, amount)
//       takes the amount from the guest's card and answers a ChargeStatus. Declined: nothing was taken,
//       and this request id will always answer Declined
//   refund(requestId, chargeRequest, reservationId, guestEmail, amount)
//       gives back what chargeRequest took and answers a RefundStatus. A charge the card company never
//       received is voided instead, so it can never be taken later; that answers Refunded too - nothing
//       is owed

// JavaScript has no enum keyword: a frozen object does the same job.
export const ChargeStatus = Object.freeze({
    Charged: 'Charged',
    Declined: 'Declined',
    // The card company did not answer: nothing is known about the money.
    Unavailable: 'Unavailable'
});

export const RefundStatus = Object.freeze({
    Refunded: 'Refunded',
    // The card company said no - the card is closed - and asking again will not change that.
    Refused: 'Refused',
    Unavailable: 'Unavailable'
});
