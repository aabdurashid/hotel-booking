// P12c Step 2: the email service. It reads notes from the broker and sends each note's email once,
// however many times the broker hands the note over.
import { describe, reconnectQuietly, wait } from './outbox.js';

// Sends the note's email unless this note was handled before. True if an email went out.
//
// The note id decides, not the broker's entry id: a note the relay published twice arrives as two
// entries with one note id, and must still be one email.
export async function handle(delivery, emails, sender) {
    const { note } = delivery;

    if (!(await emails.record(note.id, note.reservationId))) {
        console.log(`Note ${note.id} again: already handled, no second email.`);
        return false;
    }

    await sender.sendConfirmation(note.confirmation());
    console.log(`Email for ${note.reservationId} sent (note ${note.id}).`);

    return true;
}

// The emails table, on one transaction of the email service's own connection.
export class PostgresEmailLog {
    #db;

    constructor(db) {
        this.#db = db;
    }

    async record(noteId, reservationId) {
        // The primary key answers: a row comes back only if this note id was not there yet.
        const inserted = await this.#db.query(
            'INSERT INTO emails (note_id, reservation_id) VALUES ($1, $2) '
            + 'ON CONFLICT (note_id) DO NOTHING RETURNING note_id',
            [noteId, reservationId]
        );

        return inserted.rowCount > 0;
    }
}

// Reads the broker every 200 ms on its own connections, for as long as the app runs.
//
// inTransaction(work) runs work(db) in one transaction on the email service's own hotel connection -
// never the one a request holds - and commits when work returns; broker is its own connection to the
// broker. main.js gives both.
export class EmailService {
    #inTransaction;
    #broker;
    #sender;

    constructor(inTransaction, broker, sender) {
        this.#inTransaction = inTransaction;
        this.#broker = broker;
        this.#sender = sender;
    }

    // Started, not awaited: the loop runs beside the requests for as long as the app runs. It catches
    // every failure itself, so it never rejects behind the app's back.
    start() {
        void this.#run();
    }

    async passOnce() {
        let handled = 0;

        for (const delivery of await this.#broker.read()) {
            await this.#inTransaction(db => handle(delivery, new PostgresEmailLog(db), this.#sender));

            // Acknowledged only after the commit. Killed before this line, the note stays pending with the
            // broker and is handed back after the restart - and the emails table, not the broker, decides
            // whether that means a second email.
            await this.#broker.acknowledge(delivery);
            handled += 1;
        }

        return handled;
    }

    async #run() {
        let failing = false;
        let ready = false;

        while (true) {
            let handled;

            try {
                if (!ready) {
                    await this.#broker.ensureGroup();
                    ready = true;
                }

                handled = await this.passOnce();
            } catch (error) {
                // The loop's own boundary: every failure is caught here, so the email service never dies.
                if (!failing) console.log(`Email service: ${describe(error)} - trying again every second.`);

                failing = true;
                ready = false;
                await reconnectQuietly(this.#broker);
                await wait(1000);
                continue;
            }

            if (failing) {
                console.log('Email service: reading again.');
                failing = false;
            }

            if (handled === 0) await wait(200);
        }
    }
}
