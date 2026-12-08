// P12c Step 2: the outbox. "Somebody must be told" is written as a row in the booking's own
// transaction, and a relay carries it to the broker afterwards (docs/outbox-trace.md).
import { Confirmation } from '../index.js';

export const CONFIRMED_EVENT = 'BookingConfirmed';

const wait = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

// The broker could not be reached, or did not answer in time.
export class BrokerUnavailable extends Error {
    constructor(cause) {
        super('the broker did not answer', { cause });
        this.name = 'BrokerUnavailable';
    }
}

// One note: a fact somebody must be told. payload is its JSON text, as the outbox table holds it.
export class Note {
    constructor(id, event, reservationId, payload) {
        Object.assign(this, { id, event, reservationId, payload });
        Object.freeze(this);
    }

    // The confirmation this note stands for, for the email service.
    confirmation() {
        const details = JSON.parse(this.payload);

        return new Confirmation(
            details.reservationId,
            details.guestEmail,
            details.room,
            new Date(details.checkIn),
            new Date(details.checkOut)
        );
    }
}

// A date as the text that goes in the payload: 2026-11-12.
export const textOf = date => new Date(date).toISOString().slice(0, 10);

// What a failed loop says: the same words every pass, so it can say them once.
export const describe = error =>
    error instanceof BrokerUnavailable
        ? error.message
        : String(error?.message || error?.code || error).replace(/\s+/g, ' ');

// After any error: drop the broker connection, so the next command opens a new one. Never throws.
export async function reconnectQuietly(broker) {
    try {
        broker.reconnect?.();
    } catch {
        // nothing more to do: the next command opens a connection of its own
    }
}

export { wait };

// Keeps the NotificationSender promise by writing a row, not by sending anything.
//
// It writes on the connection it is given - the booking's own, in the middle of its transaction - so the
// note and the booking commit together or not at all. There is no try/catch here on purpose: a note that
// cannot be written must fail the booking, or the booking would commit with nothing remembering that an
// email is owed.
export class OutboxNotificationSender {
    #db;

    constructor(db) {
        this.#db = db;
    }

    async sendConfirmation(confirmation) {
        const payload = {
            reservationId: confirmation.reservationId,
            guestEmail: confirmation.guestEmail,
            room: confirmation.roomNumber,
            checkIn: textOf(confirmation.checkIn),
            checkOut: textOf(confirmation.checkOut)
        };

        await this.#db.query(
            'INSERT INTO outbox (event, reservation_id, payload) VALUES ($1, $2, $3::jsonb)',
            [CONFIRMED_EVENT, confirmation.reservationId, JSON.stringify(payload)]
        );
    }
}

// Publishes the oldest unsent note, then marks it sent. False when there was none.
//
// The order is the whole point. Marking first and crashing would lose the note for ever; publishing
// first and crashing only sends it twice - and the email service skips a note it has already handled.
// beforeMark is where Step 2's crash switch stops the app.
export async function relayOne(outbox, broker, beforeMark) {
    const note = await outbox.lockNextUnsent();

    if (note === null) return false;

    await broker.publish(note); // 1. tell the broker
    beforeMark(note.id);
    await outbox.markSent(note.id); // 2. only then write down that it was told

    return true;
}

// The relay's view of the outbox table for one pass: one transaction, one note.
export class PostgresOutbox {
    #db;

    constructor(db) {
        this.#db = db;
    }

    async lockNextUnsent() {
        // FOR UPDATE SKIP LOCKED: the row stays locked until this pass commits, and a second relay (a
        // second app instance) skips it instead of publishing it at the same moment.
        const { rows } = await this.#db.query(
            'SELECT id, event, reservation_id, payload::text AS payload FROM outbox '
            + 'WHERE NOT sent ORDER BY id LIMIT 1 FOR UPDATE SKIP LOCKED'
        );

        if (rows.length === 0) return null;

        const [row] = rows;

        // bigint comes back as text, because a JavaScript number cannot hold every bigint; a note id can.
        return new Note(Number(row.id), row.event, row.reservation_id, row.payload);
    }

    async markSent(noteId) {
        await this.#db.query('UPDATE outbox SET sent = true WHERE id = $1', [noteId]);
    }
}

// Runs relayOne every 200 ms on its own connection, for as long as the app runs.
//
// A relay that stopped at its first error would be the lost email again, so an error is printed and the
// next pass simply tries again.
//
// inTransaction(work) runs work(db) in one transaction on the relay's own hotel connection - never the
// one a request holds - and commits when work returns; main.js gives it.
export class OutboxRelay {
    #inTransaction;
    #broker;
    #beforeMark;

    constructor(inTransaction, broker, beforeMark) {
        this.#inTransaction = inTransaction;
        this.#broker = broker;
        this.#beforeMark = beforeMark;
    }

    // Started, not awaited: the loop runs beside the requests for as long as the app runs. It catches
    // every failure itself, so it never rejects behind the app's back.
    start() {
        void this.#run();
    }

    passOnce() {
        return this.#inTransaction(db => relayOne(new PostgresOutbox(db), this.#broker, this.#beforeMark));
    }

    async #run() {
        let failing = false;

        while (true) {
            let published;

            try {
                published = await this.passOnce();
            } catch (error) {
                // The loop's own boundary: every failure is caught here, so the relay never dies.
                // Said once, not every second: the relay keeps trying quietly until it works again.
                if (!failing) console.log(`Relay: ${describe(error)} - trying again every second.`);

                failing = true;
                await reconnectQuietly(this.#broker);
                await wait(1000);
                continue;
            }

            if (failing) {
                console.log('Relay: publishing again.');
                failing = false;
            }

            if (!published) await wait(200); // nothing to send; after a note, look again at once
        }
    }
}
