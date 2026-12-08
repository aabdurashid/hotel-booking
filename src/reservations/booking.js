import { Confirmation } from '../notifications/index.js';
import { Reservation } from './domain.js';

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
    constructor(rooms, store, notifications, slowStepMs = 0) {
        this.rooms = rooms;
        this.store = store;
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

        try {
            await this.notifications.sendConfirmation(
                new Confirmation(
                    reservation.id,
                    guest.email,
                    room.number,
                    stay.checkIn,
                    stay.checkOut
                )
            );
        } catch {
            return new BookingResult('Accepted', reservation.id, true);
        }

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
