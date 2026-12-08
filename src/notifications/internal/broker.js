// P12c Step 2: the message broker - Redis Streams, on the broker service in docker-compose.yml.
//
// A stream is a log with acknowledgements. Every note published stays in it; a reader is handed the
// notes it has not been handed yet; and a note handed over but never acknowledged is handed back when
// the same reader asks again from the start - which is what saves an email whose reader was killed.
import { ErrorReply, createClient } from 'redis';
import { BrokerUnavailable, Note } from './outbox.js';

export const STREAM = 'notes';
export const GROUP = 'email'; // one group per kind of reader; today the email service is the only one
export const CONSUMER = 'hotel'; // a fixed name: after a restart this reader is handed back what it never acknowledged

// The longest the broker is given to connect, and to answer one command.
const BROKER_TIMEOUT_MS = 2000;

// How the broker's connection is opened. node-redis waits and retries by default, which would hide a
// broker that is down from the relay and the email service, so each of those defaults is turned off -
// a broker that is down then shows up in their own loops, which say so once and try every second:
//
//   connectTimeout       a broker that does not take the connection fails in two seconds
//   reconnectStrategy    false: a connection that breaks is not reopened behind the loop's back. The
//                        client closes, the next command fails at once, and the loop opens a new one
//   disableOfflineQueue  a command sent while there is no connection fails at once, rather than
//                        waiting in a queue for a connection that may never come
//   timeout and          a command the broker took and did not answer fails after two seconds.
//   rejectInFlight       Without rejectInFlight the timeout covers only the wait before it is sent
const clientOptions = port => ({
    socket: { host: 'localhost', port, connectTimeout: BROKER_TIMEOUT_MS, reconnectStrategy: false },
    disableOfflineQueue: true,
    commandOptions: { timeout: BROKER_TIMEOUT_MS, rejectInFlight: true }
});

// One note as the broker handed it over. entryId is the broker's id for this copy: a note published
// twice is two entries carrying the same note id.
export class Delivery {
    constructor(entryId, note) {
        Object.assign(this, { entryId, note });
        Object.freeze(this);
    }
}

// Publish, read and acknowledge, and nothing else: the only file that knows the broker is Redis.
//
// Every command fails with BrokerUnavailable when the broker cannot be reached; an error the broker
// itself answered (BUSYGROUP, NOGROUP) stays the ErrorReply node-redis made of it.
export class RedisStreamBroker {
    #port;
    #redis = null; // the open connection; null before the first command and after reconnect

    // Nothing connects until the first command, so the app starts even while the broker is down.
    constructor(port) {
        this.#port = port;
    }

    async ensureGroup() {
        // From id 0, so notes published before the email service first started are read too. The group
        // already existing is the normal case after the first start.
        try {
            await this.#send(redis => redis.xGroupCreate(STREAM, GROUP, '0', { MKSTREAM: true }));
        } catch (error) {
            if (!(error instanceof ErrorReply && error.message.startsWith('BUSYGROUP'))) throw error;
        }
    }

    async publish(note) {
        // With appendfsync always, XADD answers only once the note is on the broker's disk.
        await this.#send(redis => redis.xAdd(STREAM, '*', {
            note: String(note.id),
            event: note.event,
            reservation: note.reservationId,
            payload: note.payload
        }));
    }

    async read() {
        // This reader's own unacknowledged notes first (id 0), then new ones (">"). No BLOCK: the email
        // service asks again every 200 ms.
        //
        // node-redis does not time out a command the server calls blocking once it is sent, and the server
        // calls XREADGROUP blocking even without BLOCK - so each read carries its own two-second signal.
        for (const start of ['0', '>']) {
            const answer = await this.#send(redis => redis
                .withAbortSignal(AbortSignal.timeout(BROKER_TIMEOUT_MS))
                .xReadGroup(GROUP, CONSUMER, { key: STREAM, id: start }, { COUNT: 10 }));
            const deliveries = deliveriesIn(answer);

            if (deliveries.length > 0) return deliveries;
        }

        return [];
    }

    async acknowledge(delivery) {
        await this.#send(redis => redis.xAck(STREAM, GROUP, delivery.entryId));
    }

    // After any error: drop the connection, so the next command opens a new one and a broker that was
    // restarted is simply connected to afresh. Never throws.
    reconnect() {
        this.#redis?.destroy();
        this.#redis = null;
    }

    // One command, on the open connection or a new one. Every command is awaited here, at once: a
    // Promise that rejects while nobody waits for it is an unhandled rejection, and that ends a Node.js
    // program.
    async #send(command) {
        try {
            this.#redis ??= await this.#connect();
            return await command(this.#redis);
        } catch (error) {
            if (error instanceof ErrorReply) throw error; // the broker answered: the connection is fine

            throw new BrokerUnavailable(error);
        }
    }

    // node-redis's connectTimeout covers only opening the connection. The handshake it sends next (HELLO,
    // CLIENT SETINFO) waits for an answer without any limit, so a broker that took the connection and
    // then said nothing would hold the loop for as long as it stayed silent. The whole connect gets the
    // same two seconds here.
    async #connect() {
        // node-redis reports a broken connection as an 'error' event as well as to the command that was
        // waiting, and an 'error' event nobody listens to ends a Node.js program. The loops say what
        // happened, once, so this listener says nothing.
        const redis = createClient(clientOptions(this.#port)).on('error', () => {});
        let timer;
        const tooLate = new Promise((resolve, reject) => {
            timer = setTimeout(() => reject(new Error(`no answer within ${BROKER_TIMEOUT_MS} ms`)), BROKER_TIMEOUT_MS);
        });

        try {
            await Promise.race([redis.connect(), tooLate]);
            return redis;
        } catch (error) {
            redis.destroy();
            throw error;
        } finally {
            clearTimeout(timer);
        }
    }
}

// XREADGROUP's answer as node-redis hands it over: null when there is nothing new at all, otherwise one
// { name, messages } per stream, each message { id, message } with the note's fields in message. An
// entry deleted after it was handed over comes back with message null; it is skipped.
function deliveriesIn(answer) {
    return (answer ?? []).flatMap(({ messages }) => messages
        .filter(({ message }) => message !== null && Object.keys(message).length > 0)
        .map(({ id, message }) => new Delivery(
            id,
            new Note(Number(message.note), message.event, message.reservation, message.payload)
        )));
}
