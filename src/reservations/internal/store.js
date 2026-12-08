
// BookingService uchun storage shartnomasi.
//
// Har qanday store quyidagi imkoniyatlarga ega bo'lishi kerak:
// count                       saqlangan bronlar soni
// hasOverlap(room, stay)      shu sanalarda xona bandligini tekshirish
// save(reservation)           bronni saqlash
// find(id)                    ID orqali bronni topish
// countConfirmed(room, stay)  tasdiqlangan bronlar sonini hisoblash
// nextReservationId()         har so'rovga takrorlanmaydigan yangi ID berish (P09)
import { OverlapRejected } from '../booking.js';

export class InMemoryReservationStore {
    #rows = [];

    get count() {
        return this.#rows.length;
    }

    hasOverlap(room, stay) {
        return this.#rows.some(row => row.blocks(room, stay));
    }

    // No lock, and none is needed: Node runs one request's code at a time, and there is no await
    // between the check and the push, so no other request can run in the middle of this method.
    // This check is the list store's version of the exclusion constraint.
    save(reservation) {
        if (this.hasOverlap(reservation.room, reservation.stay)) {
            throw new OverlapRejected(
                `${reservation.room.number} already has a confirmed reservation for these nights.`
            );
        }

        this.#rows.push(reservation);
    }

    // Safe here for the same reason save is: nothing else can run between the read and the use.
    nextReservationId() {
        return `R${101 + this.#rows.length}`;
    }

    find(id) {
        return this.#rows.find(row => row.id === id) ?? null;
    }

    countConfirmed(room, stay) {
        return this.#rows.filter(row => row.blocks(room, stay)).length;
    }
}
