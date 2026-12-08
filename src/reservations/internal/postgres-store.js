import { DateRange, Guest, Reservation } from '../domain.js';
import { OverlapRejected } from '../booking.js';

const day = date => date.toISOString().slice(0, 10);

// The name of the exclusion constraint in db/init.sql. node-postgres puts it in error.constraint,
// so the store recognises this one violation and leaves every other error alone.
const NO_OVERLAP_CONSTRAINT = 'reservations_no_overlap';

// PostgreSQL's SQLSTATE for a deadlock: one of the two transactions is told to try again.
const DEADLOCK = '40P01';

const confirmedOverlaps =
    "FROM reservations WHERE room = $1 AND status = 'Confirmed' AND check_in < $3 AND $2 < check_out";

export class PostgresReservationStore {
    #db;
    #rooms;
    #loaded = new Map();

    constructor(db, rooms) {
        this.#db = db; // P11: the client of the request's transaction
        this.#rooms = rooms;
    }

    get count() {
        return this.#number('SELECT count(*) FROM reservations');
    }

    async hasOverlap(room, stay) {
        return (await this.#number(
            `SELECT count(*) ${confirmedOverlaps}`,
            [room.number, day(stay.checkIn), day(stay.checkOut)]
        )) > 0;
    }

    // nextval never hands the same number to two callers, and it does not wait for, or roll back
    // with, the transaction that asked for it. That is exactly what an id needs.
    async nextReservationId() {
        const { rows } = await this.#db.query("SELECT nextval('reservation_ids') AS id");
        return `R${rows[0].id}`;
    }

    // INSERT now: a second R101 is refused here, and so is a stay that overlaps one already saved.
    // P11: the request runs inside one transaction, so a refused INSERT must not poison it. The
    // SAVEPOINT lets the refusal undo only this statement. A deadlock is retried once.
    async save(reservation) {
        for (let attempt = 1; ; attempt += 1) {
            await this.#db.query('SAVEPOINT save_reservation');

            try {
                await this.#db.query(
                    'INSERT INTO reservations VALUES ($1, $2, $3, $4, $5, $6, $7)',
                    [
                        reservation.id,
                        reservation.guest.name,
                        reservation.guest.email,
                        reservation.room.number,
                        day(reservation.stay.checkIn),
                        day(reservation.stay.checkOut),
                        reservation.status
                    ]
                );

                await this.#db.query('RELEASE SAVEPOINT save_reservation');
                return;
            } catch (error) {
                await this.#db.query('ROLLBACK TO SAVEPOINT save_reservation');

                if (error.constraint === NO_OVERLAP_CONSTRAINT) {
                    throw new OverlapRejected(
                        `${reservation.room.number} already has a confirmed reservation for these nights.`
                    );
                }

                if (error.code === DEADLOCK && attempt === 1) continue;

                throw error; // a duplicate id, or anything else: a real fault, not a double booking
            }
        }
    }

    async find(id) {
        const { rows } = await this.#db.query(
            `SELECT guest_name, guest_email, room,
             check_in::text, check_out::text, status
             FROM reservations WHERE id = $1`,
            [id]
        );

        if (rows.length === 0) return null;

        const [row] = rows;
        const room = this.#rooms.find(
            candidate => candidate.number === row.room
        );

        const stay = new DateRange(
            new Date(`${row.check_in}T00:00:00Z`),
            new Date(`${row.check_out}T00:00:00Z`)
        );

        const reservation = new Reservation(
            id,
            new Guest(row.guest_name, row.guest_email),
            room,
            stay
        );

        reservation.status = row.status;
        this.#loaded.set(reservation, row.status);

        return reservation;
    }

    countConfirmed(room, stay) {
        return this.#number(
            `SELECT count(*) ${confirmedOverlaps}`,
            [room.number, day(stay.checkIn), day(stay.checkOut)]
        );
    }

    async saveChanges() {
        for (const [reservation, statusInDatabase] of this.#loaded) {
            if (reservation.status !== statusInDatabase) {
                await this.#db.query(
                    'UPDATE reservations SET status = $1 WHERE id = $2',
                    [reservation.status, reservation.id]
                );
            }
        }
    }

    async #number(sql, values = []) {
        const { rows } = await this.#db.query(sql, values);
        return Number(rows[0].count);
    }
}