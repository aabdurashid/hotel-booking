
// BookingService uchun storage shartnomasi.
//
// Har qanday store quyidagi imkoniyatlarga ega bo'lishi kerak:
// count                       saqlangan bronlar soni
// hasOverlap(room, stay)      shu sanalarda xona bandligini tekshirish
// save(reservation)           bronni saqlash
// find(id)                    ID orqali bronni topish
// countConfirmed(room, stay)  tasdiqlangan bronlar sonini hisoblash
// nextReservationId()         har so'rovga takrorlanmaydigan yangi ID berish (P09)
import { OverlapRejected, SpecialRequestState } from '../booking.js';

export class InMemoryReservationStore {
    #rows = [];
    clashes = []; // P12c Step 5: the edits kept for the front desk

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

    // P12c Step 5: no lock is needed here, for the same reason save needs none.
    lockSpecialRequest(reservationId) {
        const found = this.find(reservationId);

        return found === null ? null : new SpecialRequestState(found.status, found.specialRequest, found.version);
    }

    writeSpecialRequest(reservationId, text, version) {
        const found = this.find(reservationId);

        found.specialRequest = text;
        found.version = version;
    }

    // The same edit sent twice is still one clash.
    keepClash(reservationId, kept, otherText, otherVersion) {
        const entry = {
            reservationId,
            keptText: kept.text,
            keptVersion: kept.version,
            otherText,
            otherVersion
        };
        const known = this.clashes.some(clash => clash.reservationId === reservationId
            && clash.otherText === otherText
            && JSON.stringify(clash.otherVersion) === JSON.stringify(otherVersion));

        if (!known) this.clashes.push(entry);
    }

    countConfirmed(room, stay) {
        return this.#rows.filter(row => row.blocks(room, stay)).length;
    }
}
