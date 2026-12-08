import { DateRange, Guest, Reservation } from '../domain.js';

const day = date => date.toISOString().slice(0, 10);

const confirmedOverlaps =
    "FROM reservations WHERE room = $1 AND status = 'Confirmed' AND check_in < $3 AND $2 < check_out";

export class PostgresReservationStore {
    #pool;
    #rooms;
    #loaded = new Map();

    constructor(pool, rooms) {
        this.#pool = pool;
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
        const { rows } = await this.#pool.query("SELECT nextval('reservation_ids') AS id");
        return `R${rows[0].id}`;
    }

    async save(reservation) {
        await this.#pool.query(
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
    }

    async find(id) {
        const { rows } = await this.#pool.query(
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
                await this.#pool.query(
                    'UPDATE reservations SET status = $1 WHERE id = $2',
                    [reservation.status, reservation.id]
                );
            }
        }
    }

    async #number(sql, values = []) {
        const { rows } = await this.#pool.query(sql, values);
        return Number(rows[0].count);
    }
}