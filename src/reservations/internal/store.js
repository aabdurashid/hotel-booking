
// BookingService uchun storage shartnomasi.
//
// Har qanday store quyidagi imkoniyatlarga ega bo'lishi kerak:
// count                       saqlangan bronlar soni
// hasOverlap(room, stay)      shu sanalarda xona bandligini tekshirish
// save(reservation)           bronni saqlash
// find(id)                    ID orqali bronni topish
// countConfirmed(room, stay)  tasdiqlangan bronlar sonini hisoblash
// nextReservationId()         har so'rovga takrorlanmaydigan yangi ID berish (P09)

export class InMemoryReservationStore {
    #rows = [];

    get count() {
        return this.#rows.length;
    }

    hasOverlap(room, stay) {
        return this.#rows.some(row => row.blocks(room, stay));
    }

    save(reservation) {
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
