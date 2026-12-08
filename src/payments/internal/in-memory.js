import { ChargeStatus, RefundStatus } from '../index.js';

// The guests' cards, as db/payments.sql creates them in the card company's database. Euros, in whole
// numbers: every deposit is 120 a night, so no amount here ever needs a cent.
export const STARTING_BALANCES = Object.freeze({
    'maya@example.com': 500,
    'omar@example.com': 500,
    'nora@example.com': 500,
    'ali@example.com': 100
});

// The card company in a Map, for the demo, the race and the tests. Same answers as
// PostgresCardCompany: one decision per request id, a refund of nothing voids the charge id.
//
// No lock, and none is needed: Node runs one request's code at a time, and there is no await inside a
// call, so nothing else can run between reading a balance and writing the new one.
export class InMemoryCardCompany {
    balances; // guest email -> what her card holds
    closed; // the guests whose card is closed
    charges = new Map(); // request id -> { kind, amount }
    calls = []; // every call, in order: what a test reads

    // Starts from a copy of balances, so STARTING_BALANCES itself never changes.
    constructor(balances, closed = []) {
        this.balances = new Map(Object.entries(balances));
        this.closed = new Set(closed);
    }

    charge(requestId, reservationId, guestEmail, amount) {
        this.calls.push(`charge ${requestId}`);

        const decided = this.charges.get(requestId);

        if (decided !== undefined) return decided.kind === 'charge' ? ChargeStatus.Charged : ChargeStatus.Declined;

        const balance = this.balances.get(guestEmail);

        if (balance === undefined || balance < amount || this.closed.has(guestEmail)) {
            this.charges.set(requestId, { kind: 'declined', amount: 0 });
            return ChargeStatus.Declined;
        }

        this.balances.set(guestEmail, balance - amount);
        this.charges.set(requestId, { kind: 'charge', amount });

        return ChargeStatus.Charged;
    }

    refund(requestId, chargeRequest, reservationId, guestEmail, amount) {
        this.calls.push(`refund ${requestId}`);

        const charged = this.charges.get(chargeRequest);

        if (charged === undefined) {
            this.charges.set(chargeRequest, { kind: 'void', amount: 0 });
            return RefundStatus.Refunded;
        }

        if (charged.kind !== 'charge' || this.charges.has(requestId)) return RefundStatus.Refunded;
        if (this.closed.has(guestEmail)) return RefundStatus.Refused;

        this.balances.set(guestEmail, this.balances.get(guestEmail) + amount);
        this.charges.set(requestId, { kind: 'refund', amount });

        return RefundStatus.Refunded;
    }
}
