import { KeyClaim } from '../idempotency.js';

// PostgreSQL's SQLSTATE for "this row already exists". node-postgres puts it in error.code, and it
// is the signal that this is a retry.
const UNIQUE_VIOLATION = '23505';

// Keeps idempotency keys in PostgreSQL, on the SAME client as the reservations - one connection
// holding one transaction, which is what puts the key and the booking in one transaction.
export class PostgresIdempotencyStore {
    #db;

    // db is the client main.js opened the request's transaction on.
    constructor(db) {
        this.#db = db;
    }

    async claim(key, requestHash) {
        // A SAVEPOINT, so a refused INSERT rolls back only this statement. Without it the whole
        // request's transaction would be aborted, and the SELECT below could not run.
        await this.#db.query('SAVEPOINT claim_key');

        try {
            await this.#db.query(
                'INSERT INTO idempotency_keys (key, request_hash) VALUES ($1, $2)',
                [key, requestHash]
            );
        } catch (error) {
            if (error.code !== UNIQUE_VIOLATION) throw error; // anything else is a real fault, not a retry

            await this.#db.query('ROLLBACK TO SAVEPOINT claim_key');

            const { rows } = await this.#db.query(
                'SELECT request_hash, reservation_id FROM idempotency_keys WHERE key = $1',
                [key]
            );

            return new KeyClaim(false, rows[0].request_hash, rows[0].reservation_id);
        }

        await this.#db.query('RELEASE SAVEPOINT claim_key');
        return new KeyClaim(true);
    }

    async complete(key, reservationId) {
        await this.#db.query(
            'UPDATE idempotency_keys SET reservation_id = $2 WHERE key = $1',
            [key, reservationId]
        );
    }

    async release(key) {
        await this.#db.query('DELETE FROM idempotency_keys WHERE key = $1', [key]);
    }

    // P12c: the saga decided "not booked" for this reservation: free the key it was made under.
    async releaseFor(reservationId) {
        await this.#db.query('DELETE FROM idempotency_keys WHERE reservation_id = $1', [reservationId]);
    }
}
