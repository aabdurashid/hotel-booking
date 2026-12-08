
export class DateRange {
    constructor(checkIn, checkOut) {
        this.checkIn = checkIn;
        this.checkOut = checkOut;
    }

    isValid() {
        return this.checkOut > this.checkIn;
    }

    // P12b: how many nights the stay has; the deposit is charged per night.
    nights() {
        return Math.round((this.checkOut - this.checkIn) / 86_400_000);
    }

    overlaps(other) {
        return this.checkIn < other.checkOut &&
            other.checkIn < this.checkOut;
    }
}

export class Guest {
    constructor(name, email) {
        this.name = name;
        this.email = email;
    }
}

export const ReservationStatus = Object.freeze({
    Confirmed: 'Confirmed',
    Cancelled: 'Cancelled'
});

export class Reservation {
    constructor(id, guest, room, stay) {
        this.id = id;
        this.guest = guest;
        this.room = room;
        this.stay = stay;
        this.status = ReservationStatus.Confirmed;
    }

    blocks(room, stay) {
        return this.status === ReservationStatus.Confirmed &&
            this.room.equals(room) &&
            this.stay.overlaps(stay);
    }

    cancel() {
        if (this.status === ReservationStatus.Cancelled) {
            return false;
        }

        this.status = ReservationStatus.Cancelled;
        return true;
    }
}
