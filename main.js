import pg from 'pg';
import { EmailNotificationSender } from './src/notifications/internal/email.js';
import { RedisStreamBroker } from './src/notifications/internal/broker.js';
import { EmailService } from './src/notifications/internal/email-service.js';
import { OutboxNotificationSender, OutboxRelay } from './src/notifications/internal/outbox.js';
import {
    BookingService,
    DateRange,
    Guest
} from './src/reservations/index.js';
import { InMemoryReservationStore } from './src/reservations/internal/store.js';
import { PostgresIdempotencyStore } from './src/reservations/internal/postgres-idempotency-store.js';
import { PostgresReservationStore } from './src/reservations/internal/postgres-store.js';
import { Room } from './src/rooms/index.js';
import { InMemoryRoomCatalog } from './src/rooms/internal/catalog.js';
import { PostgresRoomCatalog } from './src/rooms/internal/postgres-catalog.js';
import { createApi, Stats, CountingReservationStore, problemAnswer } from './src/api.js';
import { InMemoryPaymentService, STARTING_BALANCES } from './src/payments/internal/in-memory.js';
import { PostgresPaymentService } from './src/payments/internal/postgres.js';
import { Outcome, PostgresDecisionLog, PostgresParticipant, TwoPhaseCommit } from './src/api-commit.js';
import { createClient } from 'redis';
import { AvailabilityCache, RedisKeyValueStore } from './src/api-cache.js';
import { ReadFrom, ReadYourWrites } from './src/api-reads.js';

const r7 = new Room('R7', 'Standard');
const r8 = new Room('R8', 'Deluxe');

const maya = new Guest('Maya', 'maya@example.com');
const omar = new Guest('Omar', 'omar@example.com');
const nora = new Guest('Nora', 'nora@example.com');

const catalog = new InMemoryRoomCatalog([r7, r8]);

const nov = (checkIn, checkOut) =>
    new DateRange(
        new Date(Date.UTC(2026, 10, checkIn)),
        new Date(Date.UTC(2026, 10, checkOut))
    );

const names = rooms => rooms.map(room => room.number).join(', ');

const wait = milliseconds =>
    new Promise(resolve => setTimeout(resolve, milliseconds));

const boolText = value => value ? 'True' : 'False';

// DEMO
async function runDemo() {
    const store = new InMemoryReservationStore();
    const email = new EmailNotificationSender();

    const service = new BookingService(
        catalog.all(),
        store,
        new InMemoryPaymentService(STARTING_BALANCES),
        email
    );

    console.log(
        `Free rooms 12-14 Nov: ${names(await service.findFreeRooms(nov(12, 14)))}`
    );

    console.log(
        `Maya books R7 12-14 Nov: ${await service.reserve(maya, r7, nov(12, 14))}`
    );

    console.log(
        `Omar books R7 13-15 Nov: ${await service.reserve(omar, r7, nov(13, 15))}`
    );

    console.log(
        `Nora books R7 14-16 Nov: ${await service.reserve(nora, r7, nov(14, 16))}`
    );

    console.log(
        `Omar books R8 15-15 Nov: ${await service.reserve(omar, r8, nov(15, 15))}`
    );

    console.log(
        `Free rooms 12-14 Nov: ${names(await service.findFreeRooms(nov(12, 14)))}`
    );

    console.log(`Maya cancels R101: ${boolText(await service.cancel('R101'))}`);

    console.log(
        `Free rooms 12-14 Nov: ${names(await service.findFreeRooms(nov(12, 14)))}`
    );

    console.log(`Confirmation emails sent: ${email.sent}`);
}

// RACE
async function runRace() {
    const store = new InMemoryReservationStore();

    const service = new BookingService(
        catalog.all(),
        store,
        new InMemoryPaymentService(STARTING_BALANCES),
        new EmailNotificationSender(),
        500
    );

    const stay = nov(12, 14);

    console.log(
        'Maya and Omar both book R7 for 12-14 Nov at the same moment...'
    );

    const mayaRequest = service.reserve(maya, r7, stay);

    await wait(100);

    const omarRequest = service.reserve(omar, r7, stay);

    const [mayaResult, omarResult] = await Promise.all([
        mayaRequest,
        omarRequest
    ]);

    console.log(`Maya: ${mayaResult}`);
    console.log(`Omar: ${omarResult}`);

    const confirmed = await store.countConfirmed(r7, stay);

    console.log(
        `Confirmed reservations for R7 on 12-14 Nov: ${confirmed}`
    );

    console.log(
        confirmed > 1
            ? 'Double booking! Both requests checked before either one saved.'
            : 'Only one guest has R7.'
    );
}

// POSTGRESQL API
async function runApi() {
    const hotelDatabase = {
        host: '127.0.0.1',
        port: Number(process.env.HOTEL_DB_PORT ?? 5433),
        database: 'hotel',
        user: 'hotel',
        password: 'hotel'
    };
    const pool = new pg.Pool(hotelDatabase);

    // P12b: the payments database, a second PostgreSQL that commits on its own. A stopped one must
    // answer at once, so a booking is refused in two seconds rather than hanging. node-postgres's
    // pool cannot test a connection before handing it out, so none is handed out twice: each
    // booking closes its own when the request ends (PostgresPaymentService), and a payments
    // database that was stopped and started again is simply connected to afresh.
    const paymentsDatabase = {
        host: '127.0.0.1',
        port: Number(process.env.HOTEL_PAYMENTS_PORT ?? 5435),
        database: 'payments',
        user: 'hotel',
        password: 'hotel',
        connectionTimeoutMillis: 2000
    };
    const payments = new pg.Pool(paymentsDatabase);

    // P12b: the coordinator's own small pools, one per database. COMMIT PREPARED and the decision
    // never wait for a connection a request is holding, and nothing connects until it is needed.
    // maxUses: 1 closes each connection after its one statement, for the same reason as above.
    const hotelCommits = new pg.Pool({ ...hotelDatabase, max: 2, maxUses: 1 });
    const paymentsCommits = new pg.Pool({ ...paymentsDatabase, max: 2, maxUses: 1 });

    // A connection that its database closes while the pool is closing it is reported as an 'error'
    // on the pool, and with nobody listening Node.js would end the program. Nothing more to do:
    // the connection was finished with, and the next request opens a new one.
    for (const database of [payments, hotelCommits, paymentsCommits]) database.on('error', () => {});

    // HOTEL_CRASH_BETWEEN_PHASES (Step 5) stops the process after the decision is written and
    // before either database is told to finish. Without it, nothing happens there.
    const coordinator = new TwoPhaseCommit(
        new PostgresDecisionLog(hotelCommits),
        transaction => {
            if (process.env.HOTEL_CRASH_BETWEEN_PHASES === '1') {
                console.log(`HOTEL_CRASH_BETWEEN_PHASES: booking-${transaction} and payment-${transaction} are prepared `
                    + 'and the decision is written; stopping before either database is told.');
                process.exit(1); // stops at once, as a crash does: nothing unwinds, nothing more is sent
            }
        }
    );
    const redis = await createClient({
        socket: {
            host: 'localhost',
            port: Number(process.env.HOTEL_REDIS_PORT ?? 6379)
        }
    })
        .on('error', error => console.error(error))
        .connect();

    const cache = new AvailabilityCache(
        new RedisKeyValueStore(redis)
    );

    try {
        const rooms = await new PostgresRoomCatalog(pool).all();
        // P10: HOTEL_EMAIL_SECONDS makes the sender as slow as a real mail server. Since P12c the
        // booking does not send anything: it writes a note in its own transaction, and the email
        // service sends it from the broker, so a slow mail server never touches a request.
        const email = new EmailNotificationSender(
            Number(process.env.HOTEL_EMAIL_SECONDS ?? 0)
        );
        const stats = new Stats();

        // Step 1 widens the gap between the check and the save, so the race happens on every run.
        const slowStepMs = Number(process.env.HOTEL_SLOW_STEP ?? 0) * 1000;

        // P12: the same tables on the replica, through a second pool: one pool is one database. It
        // connects on the first read, not now, so the app starts even while the replica is down. A
        // stopped replica must cost a reader one second at most before the primary answers.
        const replica = new pg.Pool({
            host: '127.0.0.1',
            port: Number(process.env.HOTEL_REPLICA_PORT ?? 5434),
            database: 'hotel',
            user: 'hotel',
            password: 'hotel',
            connectionTimeoutMillis: 1000
        });

        // When the replica stops it closes the connections this pool keeps open between reads; with
        // nobody listening, Node.js would end the program. The next read opens a new connection,
        // or falls back to the primary and prints the one line that says so.
        replica.on('error', () => {});

        // P12: how long a guest's own reads stay on the primary after she writes. It must be far
        // longer than the lag measured in docs/replica-lag.md; HOTEL_READ_YOUR_WRITES_SECONDS
        // changes it.
        const ownWrites = new ReadYourWrites(
            Date.now,
            Number(process.env.HOTEL_READ_YOUR_WRITES_SECONDS ?? 5)
        );

        // An error that came from the database or the connection to it, not from our own code.
        const cameFromPostgres = error =>
            typeof error?.code === 'string' || /connect|connection|timeout/i.test(error?.message ?? '');

        // One read, on the database the API asked for. No transaction and nothing to save: a read
        // changes nothing, so the store is given the pool itself, and each query borrows a
        // connection and hands it straight back. If the replica fails to answer - stopped,
        // restarting, refusing connections - the read is asked again on the primary, which always
        // has the answer, and Hotel-Read-From says so.
        const readOn = (database, work) => work(
            new BookingService(rooms, new CountingReservationStore(new PostgresReservationStore(database, rooms), stats), null, null)
        );

        const reads = async (wanted, work) => {
            if (wanted === ReadFrom.Replica) {
                try {
                    return { answer: await readOn(replica, work), from: ReadFrom.Replica };
                } catch (error) {
                    if (!cameFromPostgres(error)) throw error;

                    console.log(`The replica did not answer (${error.message || error.code}); reading from the primary.`);
                }
            }

            return { answer: await readOn(pool, work), from: ReadFrom.Primary };
        };

        // One request: a fresh store, counted for GET /stats; save what changed at the end. P11 wraps
        // it in one transaction on one pooled client, shared by the reservations and the
        // idempotency keys, and commits only when the answer is 2xx - so a refused booking leaves
        // no key behind, and a crash midway leaves neither the key nor the booking.
        // P12b adds a second transaction, in the payments database, begun only when a deposit is
        // taken - so a cancel or a read never needs the payments database. deposits.end() closes
        // its connection whatever happened, and PostgreSQL rolls back what it held that was
        // neither committed nor prepared.
        const unitOfWork = async work => {
            const client = await pool.connect();
            const deposits = new PostgresPaymentService(payments);
            let broken = false;

            try {
                await client.query('BEGIN');

                const store = new PostgresReservationStore(client, rooms);
                const keys = new PostgresIdempotencyStore(client);

                const answer = await work(
                    new BookingService(rooms, new CountingReservationStore(store, stats), deposits, new OutboxNotificationSender(client), slowStepMs),
                    keys
                );

                await store.saveChanges();

                // A booking answer carries an HTTP status; anything else (a search, a cancel) is
                // not a refusal.
                const refused = typeof answer?.status === 'number' && (answer.status < 200 || answer.status >= 300);

                if (refused) {
                    await client.query('ROLLBACK'); // and the payments transaction, if any, when deposits ends below
                    return answer;
                }

                if (deposits.takenFor === null) {
                    // A cancel, or a retry answered from its key: only the hotel database changed.
                    await client.query('COMMIT');
                    return answer;
                }

                // P12b: two databases changed. They commit together, or neither does.
                const outcome = await coordinator.commit(deposits.takenFor, [
                    new PostgresParticipant('booking', client, hotelCommits),
                    new PostgresParticipant('payment', deposits.transaction, paymentsCommits)
                ]);

                if (outcome === Outcome.Aborted) {
                    broken = true; // a PREPARE that failed leaves this connection in a failed transaction
                    return problemAnswer(503, 'NotBooked',
                        'The two databases could not both promise to commit, so nothing was booked.');
                }

                // Committed, by COMMIT PREPARED on the coordinator's own connections. PREPARE
                // TRANSACTION ended both of this request's transactions, so nothing more is sent
                // on either connection.
                return answer;
            } catch (error) {
                // Undo whatever this request wrote. If even that fails, the connection itself is
                // broken, and release(true) tells the pool to close it rather than reuse it.
                // P12b: after a PREPARE TRANSACTION there is nothing left here to undo: ROLLBACK
                // only warns, and the promise stays for the coordinator - or a person - to finish.
                await client.query('ROLLBACK').catch(() => { broken = true; });
                throw error;
            } finally {
                client.release(broken);
                deposits.end();
            }
        };

        // Step 4 starts a second instance with HOTEL_PORT=5081, against the same database.
        const port = Number(process.env.HOTEL_PORT ?? 5080);

        // P12c Step 2: the relay and the email service, each on its own connections - one to the hotel
        // database, one to the broker - so neither ever waits for a connection a request is holding.
        // Each has a pool of one hotel connection, and maxUses: 1 closes that connection after every
        // pass: node-postgres cannot test a connection before handing it out, so one that died when
        // the database restarted is never used again. A stopped database fails a pass in two
        // seconds, and the loop says so once. The broker file gives the broker two seconds for
        // anything and retries nothing.
        const ownPool = () => {
            const own = new pg.Pool({ ...hotelDatabase, max: 1, maxUses: 1, connectionTimeoutMillis: 2000 });
            own.on('error', () => {});
            return own;
        };
        const relayPool = ownPool();
        const emailPool = ownPool();
        const brokerPort = Number(process.env.HOTEL_BROKER_PORT ?? 6380);

        // One transaction on a pool of its own: BEGIN, the work, COMMIT.
        const inTransaction = async (own, work) => {
            const connection = await own.connect();

            try {
                await connection.query('BEGIN');
                const result = await work(connection);
                await connection.query('COMMIT');
                return result;
            } catch (error) {
                await connection.query('ROLLBACK').catch(() => {});
                throw error;
            } finally {
                connection.release(true);
            }
        };

        // Step 2: the relay dies after the broker has the note and before the outbox says so.
        // process.exit stops the program at once, the way a crash does: nothing unwinds, and the
        // pass never commits.
        const beforeMark = noteId => {
            if (process.env.HOTEL_CRASH_BEFORE_MARK === '1') {
                console.log(`HOTEL_CRASH_BEFORE_MARK: note ${noteId} is published and not marked sent - stopping now.`);
                process.exit(1);
            }
        };

        new OutboxRelay(work => inTransaction(relayPool, work), new RedisStreamBroker(brokerPort), beforeMark).start();
        new EmailService(work => inTransaction(emailPool, work), new RedisStreamBroker(brokerPort), email).start();

        createApi(rooms, unitOfWork, reads, ownWrites, stats, cache)
            .listen(port, 'localhost', () => {
                console.log(`Listening on http://localhost:${port}`);
            });
    } catch (error) {
        if (redis.isOpen) {
            await redis.quit();
        }

        await pool.end();
        throw error;
    }
}

// MODE SELECTION
if (process.argv.includes('--race')) {
    runRace();
} else if (process.argv.includes('--demo')) {
    runDemo();
} else {
    runApi().catch(error => {
        console.error(error);
        process.exitCode = 1;
    });
}
