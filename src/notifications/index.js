export class Confirmation {
    constructor(reservationId, guestEmail, roomNumber, checkIn, checkOut) {
        Object.assign(this, {
            reservationId,
            guestEmail,
            roomNumber,
            checkIn,
            checkOut
        });
        Object.freeze(this);
    }
}
