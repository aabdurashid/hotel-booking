import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';

import { createApi, Stats, CountingReservationStore } from '../src/api.js';
import { EmailNotificationSender } from '../src/notifications/internal/email.js';
import { BookingService } from '../src/reservations/index.js';
import { InMemoryReservationStore } from '../src/reservations/internal/store.js';
import { Room } from '../src/rooms/index.js';
import { AvailabilityCache } from '../src/api-cache.js';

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

async function startApp(t) {
    const stats = new Stats();
    const cache = new AvailabilityCache(new InMemoryKeyValueStore());

    const service = new BookingService(
        rooms,
        new CountingReservationStore(
            new InMemoryReservationStore(),
            stats
        ),
        new EmailNotificationSender()
    );

    const server = createApi(
        rooms,
        work => work(service),
        stats,
        cache
    ).listen(0, 'localhost');

    await once(server, 'listening');

    t.after(() => server.close());

    return (method, path, body) => fetch(
        `http://localhost:${server.address().port}${path}`,
        {
            method,
            body: body && JSON.stringify(body),
            headers: {
                'Content-Type': 'application/json',
                Connection: 'close'
            }
        }
    );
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