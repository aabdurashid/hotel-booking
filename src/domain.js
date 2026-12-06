
export class DateRange {
    constructor(checkIn, checkOut) {
        this.checkIn = checkIn;
        this.checkOut = checkOut;
    }

    isValid() {
        return this.checkOut > this.checkIn;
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

export class Room {
    constructor(number, type) {
        this.number = number;
        this.type = type;
    }

    equals(other) {
        return this.number === other.number &&
            this.type === other.type;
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
