// Payments: deposits and whether they were paid. This file is the module's public contract.
//
// A payment service keeps one promise (JavaScript has no interface keyword):
//
//   takeDeposit(reservationId, guestEmail, amount)   takes the deposit for one reservation from the
//                                                    guest's account, amount in euros, and returns a
//                                                    PaymentStatus. Declined when the guest has no
//                                                    account or not enough money in it; nothing is
//                                                    taken then. A service that asks a database
//                                                    answers with a Promise; BookingService awaits it
//
// P12b: a booking takes its deposit through it.
export const PaymentStatus = Object.freeze({
    Paid: 'Paid',
    Declined: 'Declined',
    // P12b: the payments database did not answer, so nothing is known about the money.
    Unavailable: 'Unavailable'
});
