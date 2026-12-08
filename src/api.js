import crypto from 'node:crypto';
import fs from 'node:fs';
import express from 'express';
import { READ_FROM_HEADER } from './api-reads.js';
import { DateRange, Guest } from './reservations/index.js';
import { Outcome } from './reservations/saga.js';

const fields = ['guestName', 'guestEmail', 'room', 'checkIn', 'checkOut'];
const bodyDetail = 'The body must be JSON with guestName, guestEmail, room, checkIn and checkOut.';
const editDetail = 'The body must be JSON with specialRequest (text of 1 to 200 characters, or null) and basedOn (an object of whole-number counters).';
const SPECIAL_REQUEST_LIMIT = 200;
const MAX_COUNTER = 1_000_000;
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

    // P12c Step 5: the special-request edit's three store calls.
    lockSpecialRequest(reservationId) {
        this.#stats.databaseQueries++;
        return this.#store.lockSpecialRequest(reservationId);
    }

    writeSpecialRequest(reservationId, text, version) {
        this.#stats.databaseQueries++;
        return this.#store.writeSpecialRequest(reservationId, text, version);
    }

    keepClash(reservationId, kept, otherText, otherVersion) {
        this.#stats.databaseQueries++;
        return this.#store.keepClash(reservationId, kept, otherText, otherVersion);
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

// P11: the hash of what a booking asks for, stored next to its Idempotency-Key.
const requestHash = (...parts) =>
    crypto.createHash('md5').update(parts.join('|')).digest('hex');

// An answer is decided inside the unit of work, so it can commit on 2xx and roll back otherwise.
const jsonAnswer = (status, body) => ({ status, body, problem: false });

export const problemAnswer = (status, title, detail) =>
    ({ status, body: { title, status, detail }, problem: true });

// Turns the saga's answer into an HTTP status code and a JSON body (L04).
function toHttp(answer) {
    if (answer.outcome === Outcome.Booked) {
        // The confirmation is a row in the same commit as the booking (the outbox): it cannot fail apart.
        return jsonAnswer(201, { id: answer.reservationId, status: 'Confirmed', notificationFailed: false });
    }

    if (answer.outcome === Outcome.DepositDeclined) {
        return problemAnswer(402, 'DepositDeclined',
            'The card company declined the deposit for this stay. Nothing was taken.');
    }

    if (answer.outcome === Outcome.RoomWithdrawn) {
        return problemAnswer(409, 'RoomWithdrawn',
            'The room went out of service before the booking could be confirmed. '
            + 'Any deposit taken is being refunded.');
    }

    if (answer.outcome === Outcome.DepositUnconfirmed) {
        return problemAnswer(503, 'DepositUnconfirmed',
            'The card company did not answer, so nothing was booked. '
            + 'Any deposit it took will be refunded.');
    }

    if (answer.inProgress) {
        return {
            ...problemAnswer(409, 'BookingInProgress',
                'This booking is still being made. Send the same request again in a moment.'),
            headers: { 'Retry-After': '1' }
        };
    }

    if (answer.keyReused) {
        return problemAnswer(422, 'IdempotencyKeyReused', 'This key was used for a different request.');
    }

    if (answer.refused === 'Unavailable') {
        return problemAnswer(409, 'Unavailable',
            'The room is booked, or out of service, for at least one night of this stay.');
    }

    return problemAnswer(400, 'InvalidDates', 'checkOut must be after checkIn.');
}

function sendAnswer(response, answer) {
    if (answer.headers) response.set(answer.headers);

    return answer.problem
        ? problem(response, answer.status, answer.body.title, answer.body.detail)
        : response.status(answer.status).json(answer.body);
}

// P12c Step 5: what happened to one special-request edit.
function editToHttp(edit, reservationId) {
    if (edit.outcome === 'Applied') {
        return jsonAnswer(200, { id: reservationId, specialRequest: edit.text, version: edit.version });
    }

    if (edit.outcome === 'Stale') {
        return problemAnswer(409, 'VersionStale',
            "Your copy is older than the reservation's: read it again, then make your change.");
    }

    if (edit.outcome === 'Clash') {
        return problemAnswer(409, 'EditClash',
            "This change and the reservation's were made without seeing each other. "
            + 'Both are kept; the front desk will decide.');
    }

    if (edit.outcome === 'Ahead') {
        return problemAnswer(400, 'InvalidRequest',
            'basedOn counts changes on machine A that machine A never made.');
    }

    return problemAnswer(404, 'NotFound', `There is no confirmed reservation ${reservationId}.`);
}

// The special request and the version it was based on, or null if the body is not that. A special
// request is counted in characters, as PostgreSQL's char_length counts them - not in the UTF-16 units
// a JavaScript string's length counts.
function parseEdit(body) {
    if (typeof body !== 'object' || body === null
        || !Object.hasOwn(body, 'specialRequest') || !Object.hasOwn(body, 'basedOn')) {
        return null;
    }

    const { specialRequest: text, basedOn } = body;

    // null is the only way to say "nothing": an empty text is refused, not stored as a second "nothing".
    if (text !== null && (typeof text !== 'string' || text === '' || [...text].length > SPECIAL_REQUEST_LIMIT)) {
        return null;
    }

    if (typeof basedOn !== 'object' || basedOn === null || Array.isArray(basedOn)
        || !Object.values(basedOn).every(count => Number.isInteger(count) && count >= 0 && count <= MAX_COUNTER)) {
        return null;
    }

    return { text, basedOn };
}

// A date as the booking page shows it: 2026-11-12.
const day = date => date.toISOString().slice(0, 10);

// P12: a read answers with which database it came from, then the answer itself.
function answered(response, { answer, from }) {
    response.set(READ_FROM_HEADER, from);
    return sendAnswer(response, answer);
}

// notificationCounts is optional: when the app is wired with a queue it answers the queue's four counters.
// reads(wanted, work) runs one read on the database asked for and answers { answer, from }.
// ownWrites decides, for each read, whether this client has just written (and so must read the primary).
export function createApi(rooms, saga, unitOfWork, reads, ownWrites, stats, cache, notificationCounts = null) {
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

            // P12: a cache miss is a read that may be a moment old, so it goes to the replica -
            // unless this client has just written. Then it goes to the primary, and its answer goes
            // into Redis like any other.
            const read = await reads(ownWrites.choose(request), service => service.findFreeRooms(stay));

            free = read.answer;
            response.set(READ_FROM_HEADER, read.from);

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

        const guest = new Guest(body.guestName, body.guestEmail);
        const stay = new DateRange(start, end);

        // P11: no Idempotency-Key header means exactly the P10 behaviour. Only a request that
        // carries one takes the new path.
        const key = request.get('Idempotency-Key');
        const hash = requestHash(body.guestName, body.guestEmail, body.room, body.checkIn, body.checkOut);

        // P12c: the booking is a saga - hold, charge, confirm - and the saga claims the key itself, in
        // the same transaction as the hold (src/reservations/saga.js).
        const answer = toHttp(await saga.book(guest, room, stay, {
            key: key ?? null,
            requestHash: hash
        }));

        if (answer.status === 201) {
            await cache.invalidate(); // after the unit of work: the booking is saved in PostgreSQL
            ownWrites.remember(response); // P12: her next reads go to the primary for a while
        }

        sendAnswer(response, answer);
    });

    // P12: one reservation - the guest's booking page. It reads the replica, except for a guest who
    // has just written: she reads the primary, which certainly has her booking.
    app.get('/reservations/:id', async (request, response) => {
        const { id } = request.params;

        answered(response, await reads(ownWrites.choose(request), async service => {
            const found = await service.findReservation(id);

            if (!found) return problemAnswer(404, 'NotFound', `There is no reservation ${id}.`);

            return jsonAnswer(200, {
                id: found.id,
                room: found.room.number,
                checkIn: day(found.stay.checkIn),
                checkOut: day(found.stay.checkOut),
                status: found.status,
                specialRequest: found.specialRequest,
                version: found.version
            });
        }));
    });

    // P12c Step 5: the guest's special request, with the version it was based on.
    app.put('/reservations/:id/special-request', async (request, response) => {
        const { id } = request.params;
        const edit = parseEdit(request.body);

        if (edit === null) return problem(response, 400, 'InvalidRequest', editDetail);

        const answer = await unitOfWork(async service =>
            editToHttp(await service.editSpecialRequest(id, edit.text, edit.basedOn), id)
        );

        // P12: her next read must show her new version, not the replica's old one.
        if (answer.status === 200) ownWrites.remember(response);

        sendAnswer(response, answer);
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
        ownWrites.remember(response); // a cancel is a write too

        response.status(204).end();
    });

    // A body that is not JSON at all never reaches an endpoint, so the detail is chosen here, by path.
    app.use((error, request, response, next) => {
        if (error.type !== 'entity.parse.failed') return next(error);

        return problem(response, 400, 'InvalidRequest',
            request.path.endsWith('/special-request') ? editDetail : bodyDetail);
    });

    return app;
}
