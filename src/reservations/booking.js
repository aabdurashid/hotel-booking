import { Confirmation } from '../notifications/index.js';
import { Reservation } from './domain.js';

// Boshqa so'rovlar ishlashi uchun qisqa kutish.
const wait = milliseconds =>
    new Promise(resolve => setTimeout(resolve, milliseconds));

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

        await this.store.save(reservation);

        try {
            this.notifications.sendConfirmation(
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

    async cancel(reservationId) {
        return (await this.store.find(reservationId))?.cancel() ?? false;
    }
}
