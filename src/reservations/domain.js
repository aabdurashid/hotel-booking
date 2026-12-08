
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
    // P12c: held while the saga is still taking the deposit and asking the front desk. Not booked yet,
    // but the room is held: nobody else can book those nights until it is Confirmed or Cancelled.
    Pending: 'Pending',
    Confirmed: 'Confirmed',
    Cancelled: 'Cancelled'
});

// The statuses that hold a room. Pending is the semantic lock: the database does not know what it
// means, so every query that asks "is this room free?" has to count it.
export const HOLDS_THE_ROOM = Object.freeze([ReservationStatus.Pending, ReservationStatus.Confirmed]);

export class Reservation {
    constructor(id, guest, room, stay, status = ReservationStatus.Pending) {
        this.id = id;
        this.guest = guest;
        this.room = room;
        this.stay = stay;
        this.status = status;
        // P12c Step 5: what the guest asked for (null: nothing), and one counter per machine that changed it.
        this.specialRequest = null;
        this.version = {};
    }

    // A reservation blocks a request when it holds the same room and shares a night.
    blocks(room, stay) {
        return HOLDS_THE_ROOM.includes(this.status) &&
            this.room.equals(room) &&
            this.stay.overlaps(stay);
    }

    // P12c: the saga's last step. Only a held reservation can be confirmed.
    confirm() {
        if (this.status !== ReservationStatus.Pending) return false;

        this.status = ReservationStatus.Confirmed;
        return true;
    }

    // P12c: the saga decided "not booked", so the held room is let go.
    release() {
        if (this.status !== ReservationStatus.Pending) return false;

        this.status = ReservationStatus.Cancelled;
        return true;
    }

    // The guest's own cancel: only a Confirmed reservation.
    cancel() {
        if (this.status !== ReservationStatus.Confirmed) {
            return false;
        }

        this.status = ReservationStatus.Cancelled;
        return true;
    }
}
