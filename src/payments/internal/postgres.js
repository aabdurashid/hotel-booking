import { PaymentStatus } from '../index.js';

// P12b: whether the payments database could not be reached, or stopped answering - the one failure
// that is an answer (Unavailable) rather than a fault. A connection that cannot be opened fails with
// the socket's error code (on an AggregateError with an empty message, when every address of
// localhost refuses); one that is lost midway, or not had in time, fails with one of node-postgres's
// own messages, which carry no code at all. What PostgreSQL itself says counts in two SQLSTATE
// classes only: 08, the connection failed, and 57, the server is shutting down or starting up.
// Anything else - a missing table, a refused INSERT - is a real fault, and is not caught.
const SOCKET_FAILURES = new Set(['ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EHOSTUNREACH', 'EPIPE']);
const CONNECTION_LOST = /^(Connection terminated|timeout exceeded when trying to connect|Client has encountered a connection error)/;
const SERVER_UNREACHABLE = /^(08|57)/;

const unreachable = error => SOCKET_FAILURES.has(error?.code) || CONNECTION_LOST.test(error?.message ?? '')
    || SERVER_UNREACHABLE.test(error?.code ?? '');

// Takes deposits in the payments database, in the request's own transaction there.
//
// main.js creates one per request, as it does a PostgresReservationStore. The transaction begins with
// the first deposit, on a connection of its own from the pool it is given, so a request that takes
// none - a cancel, a read, a retry answered from its key - never connects to the payments database.
// Nothing here commits: the unit of work decides that, for both databases together.
export class PostgresPaymentService {
    #pool;
    #transaction = null; // the connection that holds this request's transaction, from the first deposit on
    #takenFor = null;

    constructor(pool) {
        this.#pool = pool;
    }

    async takeDeposit(reservationId, guestEmail, amount) {
        try {
            const transaction = await this.#begin();

            // Only an account with enough money matches, so a guest who cannot pay changes nothing.
            // The CHECK (balance >= 0) in db/payments.sql would refuse it too; this way it is an
            // answer rather than an error.
            const taken = await transaction.query(
                'UPDATE accounts SET balance = balance - $1 WHERE guest_email = $2 AND balance >= $1', [amount, guestEmail]);

            if (taken.rowCount === 0) return PaymentStatus.Declined;

            await transaction.query(
                'INSERT INTO payments (reservation_id, guest_email, amount) VALUES ($1, $2, $3)', [reservationId, guestEmail, amount]);
        } catch (error) {
            // The payments database is stopped or stopped answering: nothing is known about the money,
            // so the booking must not go ahead. Any other failure is a bug, not an answer.
            if (unreachable(error)) return PaymentStatus.Unavailable;

            throw error;
        }

        this.#takenFor = reservationId;

        return PaymentStatus.Paid;
    }

    // The reservation this request took a deposit for, or null when it took none. The unit of work
    // reads it to know that the request changed two databases, and names the two-phase commit after it.
    get takenFor() {
        return this.#takenFor;
    }

    // The connection that holds this request's transaction, or null when no deposit was asked for.
    // main.js hands it to the two-phase commit.
    get transaction() {
        return this.#transaction;
    }

    // The end of the request, whatever happened in it. The connection is closed rather than handed
    // back to its pool, so PostgreSQL rolls back whatever it still holds that was neither committed
    // nor prepared - a declined deposit, a refused booking - and no later request is ever given a
    // connection that died with a stopped payments database.
    end() {
        this.#transaction?.release(true);
        this.#transaction = null;
    }

    // The transaction begins with the first deposit: a connection of its own, and BEGIN.
    async #begin() {
        if (this.#transaction === null) {
            this.#transaction = await this.#pool.connect();

            // If the payments database stops while this request holds the connection, the next
            // statement sent on it fails, and that is where the failure is answered. node-postgres
            // also reports it as an 'error' event on the connection, and with nobody listening
            // Node.js would end the program.
            this.#transaction.on('error', () => {});

            await this.#transaction.query('BEGIN');
        }

        return this.#transaction;
    }
}
