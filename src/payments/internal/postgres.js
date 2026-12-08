// P12c: the card company - given whole, because in real life it is somebody else's code.
//
// Read it for one idea: every call carries a request id, and the card company writes down what it decided
// for that id in the same transaction as the money. Asked again, it answers from that record.
import { ChargeStatus, RefundStatus } from '../index.js';

// Whether the card company could not be reached, or stopped answering - the one failure that is an
// answer (Unavailable) rather than a fault. A connection that cannot be opened fails with the socket's
// error code (on an AggregateError with an empty message, when every address of localhost refuses); one
// that is lost midway, or not had in time, fails with one of node-postgres's own messages, which carry no
// SQLSTATE at all. What PostgreSQL itself says counts in two SQLSTATE classes only: 08, the connection
// failed, and 57, the server is shutting down or starting up. Anything else - a deadlock, a missing
// table - is a real fault, and the request answers 500.
const SOCKET_FAILURES = new Set(['ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EHOSTUNREACH', 'EPIPE']);
const CONNECTION_LOST = /^(Connection terminated|timeout exceeded when trying to connect|Client has encountered a connection error)/;
const SERVER_UNREACHABLE = /^(08|57)/;

const unreachable = error => SOCKET_FAILURES.has(error?.code) || CONNECTION_LOST.test(error?.message ?? '')
    || SERVER_UNREACHABLE.test(error?.code ?? '');

// Thrown inside the refund's transaction to roll it back: the card cannot take the money.
class RefundRefused extends Error {
    constructor(requestId) {
        super(`refund ${requestId} refused`);
        this.name = 'RefundRefused';
    }
}

// The card company's database (the payments service in docker-compose.yml). Every call is one
// transaction on a connection of its own, committed before it answers - nothing waits for the hotel.
//
// pool is main.js's pool for the payments database. Each call's connection is closed when the call ends
// rather than handed back, because node-postgres's pool cannot test a connection before handing it out:
// after the card company's database was stopped and started again, a pooled connection could fail the
// next booking. A new one is opened for every call instead.
export class PostgresCardCompany {
    #pool;

    constructor(pool) {
        this.#pool = pool;
    }

    async charge(requestId, reservationId, guestEmail, amount) {
        try {
            return await this.#inOneTransaction(async transaction => {
                // 1. Claim the request id. Seen before: the answer is whatever was decided then.
                const claimed = await transaction.query(
                    "INSERT INTO charges (request_id, reservation_id, guest_email, kind, amount) VALUES ($1, $2, $3, 'charge', $4) "
                    + 'ON CONFLICT (request_id) DO NOTHING RETURNING request_id',
                    [requestId, reservationId, guestEmail, amount]
                );

                if (claimed.rowCount === 0) {
                    return (await kindOf(transaction, requestId)) === 'charge' ? ChargeStatus.Charged : ChargeStatus.Declined;
                }

                // 2. Take the money - only from an open card with enough on it.
                const taken = await transaction.query(
                    'UPDATE accounts SET balance = balance - $1 WHERE guest_email = $2 AND NOT closed AND balance >= $1',
                    [amount, guestEmail]
                );

                if (taken.rowCount === 0) {
                    // A decline is a decision too, kept under the same id: asked again, it stays Declined.
                    await transaction.query("UPDATE charges SET kind = 'declined', amount = 0 WHERE request_id = $1", [requestId]);
                    return ChargeStatus.Declined;
                }

                return ChargeStatus.Charged;
            });
        } catch (error) {
            if (!unreachable(error)) throw error; // a real fault, not an answer: the request answers 500

            return ChargeStatus.Unavailable;
        }
    }

    async refund(requestId, chargeRequest, reservationId, guestEmail, amount) {
        try {
            return await this.#refund(requestId, chargeRequest, reservationId, guestEmail, amount);
        } catch (error) {
            // Rolled back: no refund row, so the hotel still owes this money.
            if (error instanceof RefundRefused) return RefundStatus.Refused;
            if (!unreachable(error)) throw error;

            return RefundStatus.Unavailable;
        }
    }

    #refund(requestId, chargeRequest, reservationId, guestEmail, amount) {
        return this.#inOneTransaction(async transaction => {
            // 1. Void the charge id first. A row back means it was never charged - and now never will be: a
            //    charge still on its way meets this row and answers Declined.
            const voided = await transaction.query(
                "INSERT INTO charges (request_id, reservation_id, guest_email, kind, amount) VALUES ($1, $2, $3, 'void', 0) "
                + 'ON CONFLICT (request_id) DO NOTHING RETURNING request_id',
                [chargeRequest, reservationId, guestEmail]
            );

            if (voided.rowCount > 0) return RefundStatus.Refunded;

            if ((await kindOf(transaction, chargeRequest)) !== 'charge') {
                return RefundStatus.Refunded; // declined or already voided: nothing was taken
            }

            // 2. Claim the refund's own id: seen before means it was already given back.
            const claimed = await transaction.query(
                "INSERT INTO charges (request_id, reservation_id, guest_email, kind, amount) VALUES ($1, $2, $3, 'refund', $4) "
                + 'ON CONFLICT (request_id) DO NOTHING RETURNING request_id',
                [requestId, reservationId, guestEmail, amount]
            );

            if (claimed.rowCount === 0) return RefundStatus.Refunded;

            // 3. Give the money back - a closed card cannot take it.
            const given = await transaction.query(
                'UPDATE accounts SET balance = balance + $1 WHERE guest_email = $2 AND NOT closed',
                [amount, guestEmail]
            );

            // Thrown, not returned: the transaction below rolls back when the work throws, so the refund's
            // row goes too.
            if (given.rowCount === 0) throw new RefundRefused(requestId);

            return RefundStatus.Refunded;
        });
    }

    // One call: BEGIN, the work, COMMIT - or ROLLBACK when the work throws - on a connection of its own.
    async #inOneTransaction(work) {
        const transaction = await this.#pool.connect();

        // A connection that breaks while this call holds it reports the failure to the query that was
        // running, which is where it is answered, and also as an 'error' event. With nobody listening to
        // that event, Node.js would end the program.
        transaction.on('error', () => {});

        try {
            await transaction.query('BEGIN');

            const answer = await work(transaction);

            await transaction.query('COMMIT');

            return answer;
        } catch (error) {
            // If even the ROLLBACK fails, the connection is gone, and PostgreSQL rolls back what it held.
            await transaction.query('ROLLBACK').catch(() => {});
            throw error;
        } finally {
            transaction.release(true); // closed, never handed out again
        }
    }
}

// What the card company decided for a request id it has already seen.
async function kindOf(transaction, requestId) {
    const { rows } = await transaction.query('SELECT kind FROM charges WHERE request_id = $1', [requestId]);

    return rows[0].kind;
}
