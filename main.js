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
import { createApi, Stats, CountingReservationStore } from './src/api.js';
import { PostgresCardCompany } from './src/payments/internal/postgres.js';
import { PostgresFrontDesk, InMemoryFrontDesk } from './src/rooms/internal/front-desk.js';
import { BookingSaga, HotelWork } from './src/reservations/saga.js';
import { PostgresSagaLog } from './src/reservations/internal/saga-log.js';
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
        new InMemoryFrontDesk(),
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
        new InMemoryFrontDesk(),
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

    // P12c Step 3: the card company's database. A stopped one must answer at once, so a booking is
    // refused in two seconds rather than hanging (connectionTimeoutMillis is for connecting; once
    // connected, a statement may wait on a lock as long as the lock is held). Each call opens a
    // connection of its own and closes it when it ends (PostgresCardCompany), so a card company that
    // was stopped and started again is simply connected to afresh.
    const paymentsPool = new pg.Pool({
        host: '127.0.0.1',
        port: Number(process.env.HOTEL_PAYMENTS_PORT ?? 5435),
        database: 'payments',
        user: 'hotel',
        password: 'hotel',
        connectionTimeoutMillis: 2000
    });

    // A connection that its database closes while the pool is closing it is reported as an 'error' on
    // the pool, and with nobody listening Node.js would end the program. Nothing more to do: the
    // connection was finished with, and the next call opens a new one.
    paymentsPool.on('error', () => {});

    const card = new PostgresCardCompany(paymentsPool);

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
            new BookingService(rooms, new CountingReservationStore(new PostgresReservationStore(database, rooms), stats), new PostgresFrontDesk(database), null)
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

        // One transaction on a pool: BEGIN, the work, COMMIT - or ROLLBACK when the work throws.
        // discard: close the connection afterwards instead of handing it back (the relay's and the
        // email service's pools, where maxUses: 1 does the same).
        const inTransaction = async (own, work, discard = true) => {
            const connection = await own.connect();
            let broken = discard;

            try {
                await connection.query('BEGIN');
                const result = await work(connection);
                await connection.query('COMMIT');
                return result;
            } catch (error) {
                // If even the ROLLBACK fails, the connection itself is broken: close it rather than
                // hand it to the next step.
                await connection.query('ROLLBACK').catch(() => { broken = true; });
                throw error;
            } finally {
                connection.release(broken);
            }
        };

        // P12c: one step of the saga is one hotel transaction - the reservations, the keys and
        // saga_runs on one connection. It commits when work returns; an exception rolls everything
        // back. A step holds a connection only inside its own transaction, never across a call to
        // the card company.
        const hotel = work => inTransaction(pool, async connection => {
            const store = new PostgresReservationStore(connection, rooms);
            const service = new BookingService(
                rooms,
                new CountingReservationStore(store, stats),
                new PostgresFrontDesk(connection),
                new OutboxNotificationSender(connection),
                slowStepMs
            );
            const done = await work(new HotelWork(service, new PostgresIdempotencyStore(connection), new PostgresSagaLog(connection)));

            await store.saveChanges();

            return done;
        }, false);

        // The guest's own cancel is a hotel step too: one transaction, nothing to pay back (the
        // deposit is not returned when a guest cancels).
        const unitOfWork = work => hotel(hotelWork => work(hotelWork.service));

        // Step 4: the card company has taken the money, and the saga has not written it down yet.
        const afterCharge = chargeRequest => {
            if (process.env.HOTEL_CRASH_AFTER_CHARGE === '1') {
                console.log(`HOTEL_CRASH_AFTER_CHARGE: ${chargeRequest} is charged and the run still says room_reserved - stopping now.`);
                process.exit(1);
            }
        };

        // P12c: the search cache must not decide a booking. A cache that cannot be reached is said
        // once per step and skipped: the answer it could not clear expires by itself within 30 seconds.
        const roomsChanged = async () => {
            try {
                await cache.invalidate();
            } catch {
                console.log('Search cache: not cleared - a search can be up to 30 seconds old.');
            }
        };

        const saga = new BookingSaga(hotel, card, { afterCharge, roomsChanged });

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

        // P12c Step 4: before the app takes a single request, every booking a crash left halfway is
        // carried on from what saga_runs says - the same code a request runs, so a resumed charge
        // is the same charge.
        for (const { reservationId, found, ended } of await saga.resumeUnfinished()) {
            console.log(`Recovery: ${reservationId} was ${found}, now ${ended}.`);
        }

        createApi(rooms, saga, unitOfWork, reads, ownWrites, stats, cache)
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
