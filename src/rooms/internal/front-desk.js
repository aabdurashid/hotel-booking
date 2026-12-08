// P12c: the front desk knows which rooms are out of service today - a burst pipe, a broken lock.
// It is asked live, every time: a room can go out of service while a booking of it is being made.
// A front desk keeps one promise:
//
//   inService(room)   true unless the room is out of service. A front desk that asks a database
//                     answers with a Promise; BookingService awaits it

// Reads rooms.in_service on the caller's connection, so the answer is part of that transaction.
export class PostgresFrontDesk {
    #db;

    // db is the connection main.js opened the step's transaction on (or the pool, for a read).
    constructor(db) {
        this.#db = db;
    }

    async inService(room) {
        const { rows } = await this.#db.query('SELECT in_service FROM rooms WHERE number = $1', [room.number]);

        return rows.length > 0 && rows[0].in_service === true;
    }
}

// The front desk in a Set, for the demo and the tests: add a room number to outOfService to take it
// out of service.
export class InMemoryFrontDesk {
    outOfService = new Set();

    inService(room) {
        return !this.outOfService.has(room.number);
    }
}
