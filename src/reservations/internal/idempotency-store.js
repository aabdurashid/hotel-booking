import { KeyClaim } from '../idempotency.js';

// Keeps idempotency keys in a Map, the way InMemoryReservationStore keeps reservations in a list.
// The tests use it; the real app uses PostgresIdempotencyStore.
//
// The Map is the whole table here, and that is this store's version of the primary key: Node runs
// one request's code at a time, and there is no await between the check and the set in claim, so
// two simultaneous claims cannot both succeed.
export class InMemoryIdempotencyStore {
    #keys = new Map(); // each key and { requestHash, reservationId }

    claim(key, requestHash) {
        const stored = this.#keys.get(key);

        if (stored) {
            return new KeyClaim(false, stored.requestHash, stored.reservationId);
        }

        this.#keys.set(key, { requestHash, reservationId: null });
        return new KeyClaim(true);
    }

    complete(key, reservationId) {
        this.#keys.get(key).reservationId = reservationId;
    }

    // The booking was refused, so the key must not stay: a later attempt has to be free to try
    // again. In PostgreSQL the rolled-back transaction does this; here it is explicit.
    release(key) {
        this.#keys.delete(key);
    }

    // P12c: the saga decided "not booked" for this reservation: free the key it was made under.
    releaseFor(reservationId) {
        for (const [key, stored] of this.#keys) {
            if (stored.reservationId === reservationId) this.#keys.delete(key);
        }
    }
}
