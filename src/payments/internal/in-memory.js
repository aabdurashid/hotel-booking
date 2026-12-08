import { PaymentStatus } from '../index.js';

// P12b: the four guests' accounts, as db/payments.sql creates them in the payments database. Euros,
// in whole numbers: every deposit is 120 a night, so no amount here ever needs a cent.
export const STARTING_BALANCES = Object.freeze({
    'maya@example.com': 500,
    'omar@example.com': 500,
    'nora@example.com': 500,
    'ali@example.com': 100
});

// The payments database in a Map, for the demo, the race and the tests.
//
// It has no transactions, like InMemoryReservationStore: a deposit taken for a booking that the store
// then refuses stays taken here. In PostgreSQL the unit of work rolls the two back together.
export class InMemoryPaymentService {
    // Each service gets its own copy of the balances it is given, so one test's bookings never spend
    // another test's money.
    balances;
    taken = new Map(); // reservation id -> the deposit taken for it

    constructor(balances) {
        this.balances = new Map(Object.entries(balances));
    }

    // No lock, and none is needed: Node runs one request's code at a time, and there is no await
    // between reading the balance and writing the new one.
    takeDeposit(reservationId, guestEmail, amount) {
        const balance = this.balances.get(guestEmail);

        if (balance === undefined || balance < amount) return PaymentStatus.Declined;

        this.balances.set(guestEmail, balance - amount);
        this.taken.set(reservationId, amount);

        return PaymentStatus.Paid;
    }
}
