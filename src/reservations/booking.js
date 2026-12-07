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

    findFreeRooms(stay) {
        return this.rooms.filter(
            room => !this.store.hasOverlap(room, stay)
        );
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

        // Avval bron saqlanadi.
        this.store.save(reservation);

        // Keyin xabarnoma yuboriladi.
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
            // Xabarnoma xatosi bronni bekor qilmaydi.
            return new BookingResult('Accepted', reservation.id, true);
        }

        return new BookingResult('Accepted', reservation.id);
    }

    cancel(reservationId) {
        return this.store.find(reservationId)?.cancel() ?? false;
    }
}
