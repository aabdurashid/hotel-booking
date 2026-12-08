import fs from 'node:fs';
import express from 'express';
import { DateRange, Guest } from './reservations/index.js';

const fields = ['guestName', 'guestEmail', 'room', 'checkIn', 'checkOut'];
const bodyDetail = 'The body must be JSON with guestName, guestEmail, room, checkIn and checkOut.';
const dateDetail = 'checkIn and checkOut must be dates such as 2026-11-12.';


export class Stats {
    searches = 0;
    databaseQueries = 0;
    cacheHits = 0;
    cacheMisses = 0;
}

export class CountingReservationStore {
    #store;
    #stats;

    constructor(store, stats) {
        this.#store = store;
        this.#stats = stats;
    }

    get count() {
        this.#stats.databaseQueries++;
        return this.#store.count;
    }

    hasOverlap(room, stay) {
        this.#stats.databaseQueries++;
        return this.#store.hasOverlap(room, stay);
    }

    save(reservation) {
        this.#stats.databaseQueries++;
        return this.#store.save(reservation);
    }

    nextReservationId() {
        return this.#store.nextReservationId();
    }

    find(id) {
        this.#stats.databaseQueries++;
        return this.#store.find(id);
    }

    countConfirmed(room, stay) {
        this.#stats.databaseQueries++;
        return this.#store.countConfirmed(room, stay);
    }
}


const problem = (response, status, title, detail) =>
    response.status(status).type('application/problem+json')
        .send(JSON.stringify({ title, status, detail }));

function parseDate(text) {
    if (typeof text !== 'string' || !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(text)) return null;

    const day = new Date(`${text}T00:00:00Z`);

    return !Number.isNaN(day.getTime()) && day.toISOString().startsWith(text)
        ? day
        : null;
}

function toHttp(response, result) {
    if (result.outcome === 'Accepted') {
        return response.status(201).json({
            id: result.reservationId,
            status: 'Confirmed',
            notificationFailed: result.notificationFailed
        });
    }

    if (result.outcome === 'Unavailable') {
        return problem(response, 409, 'Unavailable',
            'The room is booked for at least one night of this stay.');
    }

    return problem(response, 400, 'InvalidDates',
        'checkOut must be after checkIn.');
}

// notificationCounts is optional: when the app is wired with a queue it answers the queue's four counters.
export function createApi(rooms, unitOfWork, stats, cache, notificationCounts = null) {
    const app = express();

    app.use(express.json());

    app.get('/openapi.yaml', (request, response) => {
        const yaml = fs.readFileSync('docs/openapi.yaml', 'utf8');
        response.type('text/html').send(`<pre>${yaml.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</pre>`);
    });

    app.get('/stats', (request, response) => {
        const { searches, databaseQueries, cacheHits, cacheMisses } = stats;
        const body = { searches, databaseQueries, cacheHits, cacheMisses };

        if (notificationCounts) {
            const counts = notificationCounts();

            body.notificationsAccepted = counts.accepted;
            body.notificationsRejected = counts.rejected;
            body.notificationsCompleted = counts.completed;
            body.notificationsQueued = counts.queued;
        }

        response.json(body);
    });

    app.get('/rooms/availability', async (request, response) => {
        const { checkIn, checkOut, limit = '20', after = '' } = request.query;

        const start = parseDate(checkIn);
        const end = parseDate(checkOut);

        if (!start || !end) {
            return problem(response, 400, 'InvalidDates', dateDetail);
        }

        const stay = new DateRange(start, end);

        if (!stay.isValid()) {
            return problem(response, 400, 'InvalidDates',
                'checkOut must be after checkIn.');
        }

        if (
            typeof limit !== 'string' ||
            !/^[0-9]{1,3}$/.test(limit) ||
            Number(limit) < 1 ||
            Number(limit) > 100
        ) {
            return problem(response, 400, 'InvalidRequest',
                'limit must be a whole number from 1 to 100.');
        }

        stats.searches++;

        const key = await cache.key(checkIn, checkOut);
        const cached = await cache.get(key);

        let free;

        if (cached !== null) {
            stats.cacheHits++;

            const numbers = cached === '' ? [] : cached.split(',');

            free = rooms.filter(room => numbers.includes(room.number));
        } else {
            stats.cacheMisses++;

            free = await unitOfWork(service => service.findFreeRooms(stay));

            const value = free
                .map(room => room.number)
                .sort()
                .join(',');

            await cache.set(key, value);
        }

        const rest = free
            .filter(room => room.number > after)
            .sort((a, b) => (a.number < b.number ? -1 : 1));

        const page = rest.slice(0, Number(limit));

        response.json({
            checkIn,
            checkOut,
            rooms: page.map(room => ({
                number: room.number,
                type: room.type
            })),
            next: rest.length > page.length ? page.at(-1).number : null
        });
    });


    app.post('/reservations', async (request, response) => {
        const body = request.body;

        if (
            typeof body !== 'object' ||
            body === null ||
            !fields.every(field =>
                typeof body[field] === 'string' && body[field] !== ''
            )
        ) {
            return problem(response, 400, 'InvalidRequest', bodyDetail);
        }

        const start = parseDate(body.checkIn);
        const end = parseDate(body.checkOut);

        if (!start || !end) {
            return problem(response, 400, 'InvalidDates', dateDetail);
        }

        const room = rooms.find(candidate => candidate.number === body.room);

        if (!room) {
            return problem(response, 400, 'UnknownRoom',
                `There is no room ${body.room}.`);
        }

        const result = await unitOfWork(service =>
            service.reserve(
                new Guest(body.guestName, body.guestEmail),
                room,
                new DateRange(start, end)
            )
        );

        if (result.outcome === 'Accepted') {
            await cache.invalidate();
        }

        toHttp(response, result);
    });

    app.delete('/reservations/:id', async (request, response) => {
        const cancelled = await unitOfWork(service =>
            service.cancel(request.params.id)
        );

        if (!cancelled) {
            return problem(
                response,
                404,
                'NotFound',
                `There is no confirmed reservation ${request.params.id}.`
            );
        }

        await cache.invalidate();

        response.status(204).end();
    });

    return app;
}
