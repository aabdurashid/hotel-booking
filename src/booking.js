
import { Reservation } from './domain.js';

// Race condition tajribasi uchun kutish.
const wait = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

export class BookingResult {
    constructor(outcome, reservationId = null) {
        this.outcome = outcome;
        this.reservationId = reservationId;
    }

    toString() {
        return this.reservationId === null
            ? this.outcome
            : `${this.outcome} ${this.reservationId}`;
    }
}

// BookingService konkret class'larga emas,
// storage va notification shartnomalariga tayanadi.
export class BookingService {
    constructor(rooms, store, notifications, slowStepMs = 0) {
        this.rooms = rooms;
        this.store = store;
        this.notifications = notifications;
        this.slowStepMs = slowStepMs;
    }

    findFreeRooms(stay) {
        return this.rooms.filter(room => !this.store.hasOverlap(room, stay));
    }

    async reserve(guest, room, stay) {
        if (!stay.isValid()) {
            return new BookingResult('InvalidDates');
        }

        if (this.store.hasOverlap(room, stay)) {
            return new BookingResult('Unavailable');
        }

        await wait(this.slowStepMs);

        const reservation = new Reservation(
            `R${101 + this.store.count}`,
            guest,
            room,
            stay
        );

        this.store.save(reservation);
        this.notifications.sendConfirmation(reservation);

        return new BookingResult('Accepted', reservation.id);
    }

    cancel(reservationId) {
        return this.store.find(reservationId)?.cancel() ?? false;
    }
}
