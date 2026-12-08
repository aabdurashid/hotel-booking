import { Confirmation } from '../notifications/index.js';
import { PaymentStatus } from '../payments/index.js';
import { Reservation } from './domain.js';

// P12b: what a booking takes from the guest's account, per night, in euros. The deposit is not given
// back when a guest cancels: that is the hotel's rule (docs/adr-007-two-phase-commit.md).
const DEPOSIT_PER_NIGHT = 120;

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

export class BookingService {
    constructor(rooms, store, payments, notifications, slowStepMs = 0) {
        this.rooms = rooms;
        this.store = store;
        this.payments = payments;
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

    async reserve(guest, room, stay) {
        if (!stay.isValid()) {
            return new BookingResult('InvalidDates');
        }

        if (await this.store.hasOverlap(room, stay)) {
            return new BookingResult('Unavailable');
        }

        await wait(this.slowStepMs);

        const reservation = new Reservation(
            await this.store.nextReservationId(),
            guest,
            room,
            stay
        );

        // P12b: the deposit comes before the save, so a guest who cannot pay leaves nothing behind -
        // in a list in memory as well as in PostgreSQL. In PostgreSQL the two writes are in two
        // databases, and the unit of work in main.js commits them both or neither.
        const paid = await this.payments.takeDeposit(
            reservation.id,
            guest.email,
            DEPOSIT_PER_NIGHT * stay.nights()
        );

        if (paid === PaymentStatus.Declined) return new BookingResult('DepositDeclined');
        if (paid === PaymentStatus.Unavailable) return new BookingResult('PaymentsUnavailable');

        try {
            await this.store.save(reservation);
        } catch (error) {
            // Another request saved an overlapping reservation after our check and before our save.
            // The check was honest when it ran; it had simply stopped being true.
            if (error instanceof OverlapRejected) {
                return new BookingResult('Unavailable');
            }

            throw error;
        }

        // P12c: the note is part of the booking now (a row in the booking's own transaction), so a
        // note that cannot be written must fail the booking. P10's rule - "a failed message must
        // not undo the booking" - was right for a queue in memory and is wrong for a row in the
        // same commit.
        await this.notifications.sendConfirmation(
            new Confirmation(
                reservation.id,
                guest.email,
                room.number,
                stay.checkIn,
                stay.checkOut
            )
        );

        return new BookingResult('Accepted', reservation.id);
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
