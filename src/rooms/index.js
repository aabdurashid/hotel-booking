
// Rooms: the hotel's room catalog public contract.

export class Room {
    constructor(number, type) {
        this.number = number;
        this.type = type;
    }

    equals(other) {
        return this.number === other.number && this.type === other.type;
    }
}
