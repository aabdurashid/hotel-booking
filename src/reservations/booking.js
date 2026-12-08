import { Confirmation } from '../notifications/index.js';
import { Reservation, ReservationStatus } from './domain.js';
import { Comparison, MACHINE, advance, compare, counterOf } from './version.js';

// P12b/c: what a booking takes from the guest's card, per night, in euros. The deposit is not given
// back when a guest cancels: that is the hotel's rule (docs/adr-007-two-phase-commit.md).
export const DEPOSIT_PER_NIGHT = 120;

// Boshqa so'rovlar ishlashi uchun qisqa kutish.
const wait = milliseconds =>
    new Promise(resolve => setTimeout(resolve, milliseconds));

// Store save() ni rad etganda: shu xona shu kechalarga allaqachon band.
export class OverlapRejected extends Error {
    constructor(message) {
        super(message);
        this.name = 'OverlapRejected';
    }
}

export class BookingResult {
    constructor(outcome, reservationId = null, notificationFailed = false) {
        this.outcome = outcome;
        this.reservationId = reservationId;
        this.notificationFailed = notificationFailed;
    }

    toString() {
        return this.reservationId === null
            ? this.outcome
            : `${this.outcome} ${this.reservationId}`;
    }
}

// What a store answers when a special request is locked for an edit.
export class SpecialRequestState {
    constructor(status, text, version) {
        Object.assign(this, { status, text, version });
        Object.freeze(this);
    }
}

// What happened to one special-request edit: Applied, Stale, Clash, Ahead or NotFound.
export class SpecialRequestEdit {
    constructor(outcome, text = null, version = null) {
        Object.assign(this, { outcome, text, version });
        Object.freeze(this);
    }
}

export class BookingService {
    // P12c: the front desk replaces the payment service. The deposit is the saga's business now
    // (src/reservations/saga.js); this service holds, confirms and lets go of rooms.
    constructor(rooms, store, frontDesk, notifications, slowStepMs = 0) {
        this.rooms = rooms;
        this.store = store;
        this.frontDesk = frontDesk;
        this.notifications = notifications;
        this.slowStepMs = slowStepMs;
    }

    async findFreeRooms(stay) {
        const free = [];

        for (const room of this.rooms) {
            if (!(await this.store.hasOverlap(room, stay))) {
                free.push(room);
            }
        }

        return free;
    }

    // Saga step 1: write the reservation as Pending, which holds the room. Nothing is paid yet.
    async hold(guest, room, stay) {
        if (!stay.isValid()) {
            return new BookingResult('InvalidDates');
        }

        if (!(await this.frontDesk.inService(room)) || (await this.store.hasOverlap(room, stay))) {
            return new BookingResult('Unavailable');
        }

        await wait(this.slowStepMs); // zero normally; the race tool makes this step slow

        const reservation = new Reservation(
            await this.store.nextReservationId(), // born Pending
            guest,
            room,
            stay
        );

        try {
            await this.store.save(reservation);
        } catch (error) {
            // Another request saved an overlapping reservation after our check and before our save.
            // The check was honest when it ran; it had simply stopped being true. The guest gets the
            // same answer either way.
            if (error instanceof OverlapRejected) {
                return new BookingResult('Unavailable');
            }

            throw error;
        }

        return new BookingResult('Held', reservation.id);
    }

    // Saga step 3, asked first: is the held room still in service? The front desk has the last word.
    async canConfirm(reservationId) {
        const reservation = await this.store.find(reservationId);

        return reservation !== null && (await this.frontDesk.inService(reservation.room));
    }

    // Saga step 3: the reservation is Confirmed, and its confirmation is written in the same
    // transaction - the outbox row. A note that cannot be written fails the step: nothing here
    // catches it.
    async confirm(reservationId) {
        const reservation = await this.store.find(reservationId);

        if (reservation === null || !reservation.confirm()) {
            throw new Error(`There is no held reservation ${reservationId} to confirm.`);
        }

        // Notifications gets its own message: the five fields it needs, not the Reservation.
        await this.notifications.sendConfirmation(
            new Confirmation(
                reservation.id,
                reservation.guest.email,
                reservation.room.number,
                reservation.stay.checkIn,
                reservation.stay.checkOut
            )
        );
    }

    // The saga decided "not booked": the held room is let go. Already let go is fine.
    async release(reservationId) {
        (await this.store.find(reservationId))?.release();
    }

    // A booking without a deposit, for the demo, the race and the tests that have no card company:
    // hold, then confirm.
    async reserve(guest, room, stay) {
        const held = await this.hold(guest, room, stay);

        if (held.reservationId === null) return held;

        await this.confirm(held.reservationId);

        return new BookingResult('Accepted', held.reservationId);
    }

    // P12c Step 5: compare the version the edit was based on with the stored one, counter by counter.
    async editSpecialRequest(reservationId, text, basedOn) {
        const current = await this.store.lockSpecialRequest(reservationId);

        if (current === null || current.status !== ReservationStatus.Confirmed) {
            return new SpecialRequestEdit('NotFound');
        }

        if (counterOf(basedOn, MACHINE) > counterOf(current.version, MACHINE)) {
            return new SpecialRequestEdit('Ahead'); // only this machine counts its own changes
        }

        const comparison = compare(basedOn, current.version);

        if (comparison === Comparison.Same || comparison === Comparison.Newer) {
            const version = advance(basedOn, current.version);

            await this.store.writeSpecialRequest(reservationId, text, version);

            return new SpecialRequestEdit('Applied', text, version);
        }

        if (comparison === Comparison.Older) {
            // The same edit again, after its reply was lost: it is already stored.
            if (current.text === text) return new SpecialRequestEdit('Applied', current.text, current.version);

            return new SpecialRequestEdit('Stale');
        }

        await this.store.keepClash(reservationId, current, text, basedOn);

        return new SpecialRequestEdit('Clash');
    }

    // P12: one reservation, for the guest's booking page. It is a read, so it may be given a store
    // that is a moment behind.
    async findReservation(reservationId) {
        return await this.store.find(reservationId);
    }

    async cancel(reservationId) {
        return (await this.store.find(reservationId))?.cancel() ?? false;
    }
}
