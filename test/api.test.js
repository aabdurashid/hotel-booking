import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';

import { createApi, Stats, CountingReservationStore } from '../src/api.js';
import { READ_FROM_HEADER, ReadFrom, ReadYourWrites } from '../src/api-reads.js';
import { Confirmation } from '../src/notifications/index.js';
import { EmailNotificationSender } from '../src/notifications/internal/email.js';
import { QueuedNotificationSender } from '../src/notifications/internal/queued.js';
import { BookingSaga, BookingService, DateRange, Guest, HotelWork, OverlapRejected, Reservation } from '../src/reservations/index.js';
import { InMemoryReservationStore } from '../src/reservations/internal/store.js';
import { Room } from '../src/rooms/index.js';
import { AvailabilityCache } from '../src/api-cache.js';
import { withBackoff } from '../src/api-retry.js';
import { InMemoryCardCompany, STARTING_BALANCES } from '../src/payments/internal/in-memory.js';
import { InMemorySagaLog } from '../src/reservations/internal/saga-log.js';
import { InMemoryFrontDesk } from '../src/rooms/internal/front-desk.js';
import { InMemoryIdempotencyStore } from '../src/reservations/internal/idempotency-store.js';

const rooms = [new Room('R7', 'Standard'), new Room('R8', 'Deluxe')];

const search = '/rooms/availability?checkIn=2026-11-12&checkOut=2026-11-14';

const maya = {
    guestName: 'Maya',
    guestEmail: 'maya@example.com',
    room: 'R7',
    checkIn: '2026-11-12',
    checkOut: '2026-11-14'
};

const omar = {
    guestName: 'Omar',
    guestEmail: 'omar@example.com',
    room: 'R7',
    checkIn: '2026-11-13',
    checkOut: '2026-11-15'
};

const bothFree = '{"checkIn":"2026-11-12","checkOut":"2026-11-14","rooms":[{"number":"R7","type":"Standard"},{"number":"R8","type":"Deluxe"}],"next":null}';

const onlyR8 = '{"checkIn":"2026-11-12","checkOut":"2026-11-14","rooms":[{"number":"R8","type":"Deluxe"}],"next":null}';

class InMemoryKeyValueStore {
    #values = new Map();

    async get(key) {
        return this.#values.get(key) ?? null;
    }

    async set(key, value) {
        this.#values.set(key, value);
    }

    async increment(key) {
        const value = Number(await this.get(key) ?? 0) + 1;
        this.#values.set(key, String(value));
        return value;
    }
}

// P12: replicaIsBehind gives the app a replica that never receives a write - a replica whose replay
// is paused, as Step 3 pauses the real one. Otherwise the replica is the primary's own store: a
// replica that is never behind, which is what every test before P12 assumes.
// now is the clock the read-your-writes window is measured on.
async function startApp(t, slowStepMs = 0, { replicaIsBehind = false, now = Date.now, card = new InMemoryCardCompany(STARTING_BALANCES), afterCharge } = {}) {
    const stats = new Stats();
    const cache = new AvailabilityCache(new InMemoryKeyValueStore());

    const store = new InMemoryReservationStore();
    const keys = new InMemoryIdempotencyStore(); // one store for the whole test, as one table serves a whole run

    const runs = new InMemorySagaLog(); // saga_runs
    const desk = new InMemoryFrontDesk();

    const service = new BookingService(
        rooms,
        new CountingReservationStore(store, stats),
        desk,
        new EmailNotificationSender(),
        slowStepMs
    );

    // P12c: a booking is a saga - hold, charge, confirm - on the card company the test was given.
    const saga = new BookingSaga(work => work(new HotelWork(service, keys, runs)), card, { afterCharge });

    const replica = replicaIsBehind
        ? new BookingService(
            rooms,
            new CountingReservationStore(new InMemoryReservationStore(), stats),
            desk,
            new EmailNotificationSender()
        )
        : service;

    const server = createApi(
        rooms,
        saga,
        work => work(service), // a list in memory has nothing to save at the end of a request
        async (wanted, work) => ({
            answer: await work(wanted === ReadFrom.Primary ? service : replica),
            from: wanted
        }),
        new ReadYourWrites(now, 5),
        stats,
        cache
    ).listen(0, 'localhost');

    await once(server, 'listening');

    t.after(() => server.close());

    const send = (method, path, body, headers = {}) => fetch(
        `http://localhost:${server.address().port}${path}`,
        {
            method,
            body: body && JSON.stringify(body),
            headers: {
                'Content-Type': 'application/json',
                Connection: 'close',
                ...headers
            }
        }
    );

    send.store = store;
    send.runs = runs;

    return send;
}

test('search answers 200 with the free rooms', async t => {
    const send = await startApp(t);

    const response = await send('GET', search);

    assert.equal(response.status, 200);

    assert.equal(
        await response.text(),
        '{"checkIn":"2026-11-12","checkOut":"2026-11-14","rooms":[{"number":"R7","type":"Standard"},{"number":"R8","type":"Deluxe"}],"next":null}'
    );
});

test('booking answers 201, then 409 for a shared night', async t => {
    const send = await startApp(t);

    const first = await send('POST', '/reservations', maya);

    assert.equal(first.status, 201);

    assert.equal(
        await first.text(),
        '{"id":"R101","status":"Confirmed","notificationFailed":false}'
    );

    const second = await send('POST', '/reservations', omar);

    assert.equal(second.status, 409);

    assert.equal((await second.json()).title, 'Unavailable');
});

test('wrong dates answer 400 with problem details', async t => {
    const send = await startApp(t);

    const response = await send('POST', '/reservations', {
        ...maya,
        checkOut: '2026-11-12'
    });

    assert.equal(response.status, 400);

    assert.match(
        response.headers.get('content-type'),
        /^application\/problem\+json/
    );

    assert.equal(
        await response.text(),
        '{"title":"InvalidDates","status":400,"detail":"checkOut must be after checkIn."}'
    );
});

test('cancel answers 204, then 404', async t => {
    const send = await startApp(t);

    await send('POST', '/reservations', maya);

    assert.equal(
        (await send('DELETE', '/reservations/R101')).status,
        204
    );

    const second = await send('DELETE', '/reservations/R101');

    assert.equal(second.status, 404);

    assert.equal((await second.json()).title, 'NotFound');
});

test('the second search is answered by the cache', async t => {
    const send = await startApp(t);

    const first = await (await send('GET', search)).text();

    assert.equal(await (await send('GET', search)).text(), first);

    assert.equal(
        await (await send('GET', '/stats')).text(),
        '{"searches":2,"databaseQueries":2,"cacheHits":1,"cacheMisses":1}'
    );
});

test('a booking and a cancel make the next search fresh', async t => {
    const send = await startApp(t);

    assert.equal(await (await send('GET', search)).text(), bothFree);

    assert.equal(
        (await send('POST', '/reservations', maya)).status,
        201
    );

    assert.equal(await (await send('GET', search)).text(), onlyR8);

    assert.equal(
        (await send('DELETE', '/reservations/R101')).status,
        204
    );

    assert.equal(await (await send('GET', search)).text(), bothFree);
});

// ---------------------------------------------------------------- P09
test('two bookings at the same moment give the room one reservation', async t => {
    // Step 1's race, as a test. Both requests pass the pre-check; only one may be saved.
    const send = await startApp(t, 300);
    const sameStay = { ...omar, checkIn: '2026-11-12', checkOut: '2026-11-14' };

    // Started together, awaited together: Omar's check runs while Maya is still in the gap.
    const [first, second] = await Promise.all([
        send('POST', '/reservations', maya),
        send('POST', '/reservations', sameStay)
    ]);

    assert.deepEqual([first.status, second.status].sort(), [201, 409]);

    const stay = new DateRange(
        new Date('2026-11-12T00:00:00Z'),
        new Date('2026-11-14T00:00:00Z')
    );

    assert.equal(send.store.countConfirmed(rooms[0], stay), 1);
});

test('the store refuses an overlapping save even without the pre-check', () => {
    // The promise the exclusion constraint keeps in PostgreSQL, kept by the list store too.
    // Nothing calls hasOverlap here: save itself must refuse.
    const store = new InMemoryReservationStore();

    const stay = new DateRange(
        new Date('2026-11-12T00:00:00Z'),
        new Date('2026-11-14T00:00:00Z')
    );

    store.save(new Reservation('R101', new Guest('Maya', 'maya@example.com'), rooms[0], stay));

    const overlapping = new Reservation(
        'R102',
        new Guest('Omar', 'omar@example.com'),
        rooms[0],
        new DateRange(
            new Date('2026-11-13T00:00:00Z'),
            new Date('2026-11-15T00:00:00Z')
        )
    );

    assert.throws(() => store.save(overlapping), OverlapRejected);
    assert.equal(store.countConfirmed(rooms[0], stay), 1);
});

// ---------------------------------------------------------------- P10
const confirmation = number => new Confirmation(
    `R${100 + number}`,
    `guest${number}@example.com`,
    'R7',
    new Date('2026-12-01T00:00:00Z'),
    new Date('2026-12-02T00:00:00Z')
);

test('a booking does not wait for a slow confirmation', async () => {
    // The whole point of the queue: a one-second email must not cost the guest a second.
    const slow = new EmailNotificationSender(1);
    const notifications = new QueuedNotificationSender(slow, 10, 1);

    const started = performance.now();
    notifications.sendConfirmation(confirmation(1));
    const handedOver = performance.now() - started;

    assert.ok(handedOver < 100, 'handing the email to the queue must be immediate');
    assert.equal(slow.sent, 0, 'and the email has not been sent yet');
    assert.equal(notifications.counts().accepted, 1);

    await notifications.close({ drain: false });
});

test('a burst larger than the bound is refused and counted', async () => {
    // Thirty confirmations into a queue of ten. The exact split depends on whether the worker got a
    // turn during the burst, so what is asserted is what the bound promises rather than a number.
    const notifications = new QueuedNotificationSender(new EmailNotificationSender(1), 10, 1);

    for (let number = 0; number < 30; number += 1) {
        notifications.sendConfirmation(confirmation(number));
    }

    const counts = notifications.counts();

    assert.equal(counts.accepted + counts.rejected, 30, 'every confirmation is accounted for');
    assert.ok(counts.queued <= 10, 'the queue never grows past its bound');
    assert.ok(counts.rejected > 0, 'and the bound really did refuse some');

    // Not an equality: a worker may be part-way through sending one job, so it is neither queued
    // nor completed yet. At most one per worker can be in flight.
    const inFlight = counts.accepted - counts.completed - counts.queued;

    assert.ok(inFlight >= 0 && inFlight <= 1, 'at most one job per worker can be in flight');

    await notifications.close({ drain: false });
});

test('a drained shutdown finishes everything it accepted', async () => {
    const slow = new EmailNotificationSender(0.02);
    const notifications = new QueuedNotificationSender(slow, 10, 1);

    for (let number = 0; number < 10; number += 1) {
        notifications.sendConfirmation(confirmation(number));
    }

    await notifications.close({ drain: true });

    const counts = notifications.counts();

    assert.equal(counts.accepted, 10);
    assert.equal(counts.completed, 10);
    assert.equal(counts.queued, 0);
    assert.equal(slow.sent, 10);
});

// ---------------------------------------------------------------- P11: safe retries

// A POST carrying an Idempotency-Key header, as a retry would send it.
const booking = (send, key, body) =>
    send('POST', '/reservations', body, { 'Idempotency-Key': key });

test('the same key twice makes one booking and returns the same id', async t => {
    const send = await startApp(t);

    const first = await booking(send, 'k-7f3a', maya);
    const retry = await booking(send, 'k-7f3a', maya);

    assert.equal(first.status, 201);
    assert.equal(retry.status, 201);
    assert.equal(await retry.text(), await first.text());
    assert.equal(send.store.count, 1, 'the retry did not book again');
});

test('a key reused for a different request is refused with 422', async t => {
    const send = await startApp(t);

    const first = await booking(send, 'k-7f3a', maya);
    const reused = await booking(send, 'k-7f3a', { ...maya, room: 'R8' });

    assert.equal(first.status, 201);
    assert.equal(reused.status, 422);

    assert.equal(
        await reused.text(),
        '{"title":"IdempotencyKeyReused","status":422,"detail":"This key was used for a different request."}'
    );

    assert.equal(send.store.count, 1, 'the reused key booked nothing');
});

test('two different keys make two bookings', async t => {
    const send = await startApp(t);

    const first = await booking(send, 'k-one', maya);
    const second = await booking(send, 'k-two', { ...maya, room: 'R8' });

    assert.equal(first.status, 201);
    assert.equal(second.status, 201);
    assert.notEqual(await first.text(), await second.text());
    assert.equal(send.store.count, 2, 'ordinary bookings still work');
});

test('the retry helper stops at its deadline', async () => {
    let attempts = 0;
    let slept = 0;
    let clock = 0;

    // The clock is fake too: sleeping moves it on.
    const fakeTime = {
        wait: ceiling => ceiling,
        sleep: milliseconds => { slept += milliseconds; clock += milliseconds; },
        now: () => clock
    };

    // Always fails, so only the deadline can end this. The waits are fixed at the ceiling and the
    // sleeping is counted rather than done, so the test is fast and its result is exact. The
    // attempts here take no time.
    await assert.rejects(
        withBackoff(() => {
            attempts += 1;
            throw new Error('the server never answered');
        }, 1000, fakeTime),
        { message: 'the server never answered' }
    );

    assert.equal(attempts, 4, 'waits of 100, 200, 400 fit in 1000 ms; the 800 after the fourth does not');
    assert.equal(slept, 700, '100 + 200 + 400, and then it stopped');

    // Now each attempt takes 300 ms to fail: the deadline must count the attempts as well as the waits.
    attempts = 0;
    slept = 0;
    clock = 0;

    await assert.rejects(
        withBackoff(() => {
            attempts += 1;
            clock += 300;
            throw new Error('the server never answered');
        }, 1000, fakeTime),
        { message: 'the server never answered' }
    );

    assert.equal(attempts, 3, 'ends at 300, 700, 1200; at 1200 the 400 ms wait would pass 1000 ms');
    assert.equal(slept, 300, '100 + 200, and then it stopped');
});

// ---------------------------------------------------------------- P12: a second database

// A GET that sends back the cookie an earlier answer set, the way a browser would.
const read = (send, path, after = null) => send('GET', path, undefined, after
    ? { Cookie: after.headers.getSetCookie().map(cookie => cookie.split(';')[0]).join('; ') }
    : {});

const answeredBy = response => response.headers.get(READ_FROM_HEADER);

test('a booking can be read back', async t => {
    const send = await startApp(t);

    await send('POST', '/reservations', maya);

    const page = await send('GET', '/reservations/R101');

    assert.equal(page.status, 200);

    assert.equal(
        await page.text(),
        '{"id":"R101","room":"R7","checkIn":"2026-11-12","checkOut":"2026-11-14","status":"Confirmed","specialRequest":null,"version":{}}'
    );

    assert.equal((await send('GET', '/reservations/R999')).status, 404);
});

test('a guest sees her own booking while the replica is behind', async t => {
    const send = await startApp(t, 0, { replicaIsBehind: true });
    const booked = await send('POST', '/reservations', maya);

    const page = await read(send, '/reservations/R101', booked);

    assert.equal(page.status, 200, 'in Step 3 this is 404: the replica does not have it yet');
    assert.equal(answeredBy(page), 'primary');
});

// A clock the test moves by hand, for the read-your-writes window.
class TestClock {
    ms = Date.UTC(2026, 10, 12, 9, 0, 0);

    now = () => this.ms;
}

test('someone who has not written reads the replica', async t => {
    const send = await startApp(t, 0, { replicaIsBehind: true });

    await send('POST', '/reservations', maya);

    // No cookie: Omar, or Maya on her laptop. The replica answers, and it is truthfully behind.
    const page = await send('GET', '/reservations/R101');

    assert.equal(page.status, 404);
    assert.equal(answeredBy(page), 'replica');
});

test('her reads go back to the replica when the window ends', async t => {
    const clock = new TestClock();
    const send = await startApp(t, 0, { replicaIsBehind: true, now: clock.now });
    const booked = await send('POST', '/reservations', maya);

    clock.ms += 4900;
    assert.equal(answeredBy(await read(send, '/reservations/R101', booked)), 'primary');

    clock.ms += 200; // 5.1 s after the booking: the window has ended
    assert.equal(answeredBy(await read(send, '/reservations/R101', booked)), 'replica');
});

// P12c: a booking takes 120 EUR a night from the guest's card, or is not made.
test('a booking takes the deposit', async t => {
    const card = new InMemoryCardCompany(STARTING_BALANCES);
    const send = await startApp(t, 0, { card });

    const booked = await send('POST', '/reservations', maya); // R7, 12-14 November: two nights

    assert.equal(booked.status, 201);
    assert.deepEqual(card.charges, new Map([['c-R101', { kind: 'charge', amount: 240 }]]));
    assert.equal(card.balances.get('maya@example.com'), 260, '500 - 240');
    assert.equal(send.runs.find('R101').state, 'done');
});

test('a declined deposit books nothing and lets the room go', async t => {
    const card = new InMemoryCardCompany(STARTING_BALANCES);
    const send = await startApp(t, 0, { card });

    // Ali has 100 EUR on his card; two nights cost 240.
    const refused = await send('POST', '/reservations', { ...maya, guestName: 'Ali', guestEmail: 'ali@example.com' });

    assert.equal(refused.status, 402);
    assert.equal((await refused.json()).title, 'DepositDeclined');
    assert.equal(send.store.find('R101').status, 'Cancelled', 'the held room was let go');
    assert.equal(card.balances.get('ali@example.com'), 100, 'and no money was taken');

    const again = await send('POST', '/reservations', maya);

    assert.equal(again.status, 201, 'the room is free for the next guest');
});

// Stands in for the app dying after the card company took the money.
class CrashForTest extends Error {}

test('a repeat while the booking is unfinished is told to wait', async t => {
    const crash = chargeRequest => {
        throw new CrashForTest(chargeRequest);
    };
    const send = await startApp(t, 0, { afterCharge: crash });

    // The crash ends the first request with a fault: Express answers 500 (and prints the CrashForTest).
    assert.equal((await booking(send, 'k-7f3a', maya)).status, 500);

    const repeat = await booking(send, 'k-7f3a', maya);

    assert.equal(repeat.status, 409);
    assert.equal((await repeat.json()).title, 'BookingInProgress');
    assert.equal(repeat.headers.get('Retry-After'), '1');
});

// P12c Step 5: one counter per machine, compared on every edit.
const editRequest = (send, text, basedOn) =>
    send('PUT', '/reservations/R101/special-request', { specialRequest: text, basedOn });

test('an edit based on the stored version is accepted and counted', async t => {
    const send = await startApp(t);
    await send('POST', '/reservations', maya);

    const accepted = await editRequest(send, 'late checkout', {});

    assert.equal(accepted.status, 200);
    assert.deepEqual(await accepted.json(), { id: 'R101', specialRequest: 'late checkout', version: { A: 1 } });
});

test('an edit based on an older version is refused', async t => {
    const send = await startApp(t);
    await send('POST', '/reservations', maya);
    await editRequest(send, 'late checkout', {});

    const stale = await editRequest(send, 'early check-in', {}); // read before the late checkout was saved

    assert.equal(stale.status, 409);
    assert.equal((await stale.json()).title, 'VersionStale');
});

test('two edits that never saw each other are both kept', async t => {
    const send = await startApp(t);
    await send('POST', '/reservations', maya);
    await editRequest(send, 'late checkout', {}); // machine A: now { A: 1 }

    const clash = await editRequest(send, 'extra bed', { B: 1 }); // the tablet, machine B, offline

    assert.equal(clash.status, 409);
    assert.equal((await clash.json()).title, 'EditClash');
    assert.deepEqual(send.store.clashes, [{
        reservationId: 'R101',
        keptText: 'late checkout',
        keptVersion: { A: 1 },
        otherText: 'extra bed',
        otherVersion: { B: 1 }
    }]);
    assert.equal((await (await send('GET', '/reservations/R101')).json()).specialRequest, 'late checkout');
});
