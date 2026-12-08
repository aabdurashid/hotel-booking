import { SagaRun, UNFINISHED } from '../saga.js';

const COLUMNS = 'reservation_id, state, guest_email, amount, charge_request, refund_request, outcome, note';

// saga_runs in the hotel database, on the connection of the step's own transaction.
export class PostgresSagaLog {
    #db;

    constructor(db) {
        this.#db = db;
    }

    async start(run) {
        await this.#db.query(
            'INSERT INTO saga_runs (reservation_id, state, guest_email, amount, charge_request) '
            + 'VALUES ($1, $2, $3, $4, $5)',
            [run.reservationId, run.state, run.guestEmail, run.amount, run.chargeRequest]
        );
    }

    async move(run, fromState) {
        const changed = await this.#db.query(
            'UPDATE saga_runs SET state = $1, refund_request = $2, outcome = $3, note = $4, '
            + 'updated_at = now() WHERE reservation_id = $5 AND state = $6',
            [run.state, run.refundRequest, run.outcome, run.note, run.reservationId, fromState]
        );

        return changed.rowCount === 1;
    }

    async find(reservationId) {
        const { rows } = await this.#db.query(`SELECT ${COLUMNS} FROM saga_runs WHERE reservation_id = $1`, [reservationId]);

        return rows.length === 0 ? null : toRun(rows[0]);
    }

    async unfinished() {
        const { rows } = await this.#db.query(
            `SELECT ${COLUMNS} FROM saga_runs `
            + "WHERE state IN ('room_reserved', 'charged', 'compensating') ORDER BY reservation_id"
        );

        return rows.map(toRun);
    }
}

function toRun(row) {
    return new SagaRun({
        reservationId: row.reservation_id,
        state: row.state,
        guestEmail: row.guest_email,
        amount: Number(row.amount), // numeric(10,2) comes back as text, such as "240.00"
        chargeRequest: row.charge_request,
        refundRequest: row.refund_request,
        outcome: row.outcome,
        note: row.note
    });
}

// saga_runs in a Map, for the tests and the demo. Same answers as PostgresSagaLog. The compare-and-set
// is what makes two drivers of one run safe: the second move finds the state already changed.
export class InMemorySagaLog {
    #runs = new Map();

    start(run) {
        this.#runs.set(run.reservationId, run);
    }

    move(run, fromState) {
        const stored = this.#runs.get(run.reservationId);

        if (stored === undefined || stored.state !== fromState) return false;

        this.#runs.set(run.reservationId, run);

        return true;
    }

    find(reservationId) {
        return this.#runs.get(reservationId) ?? null;
    }

    unfinished() {
        return [...this.#runs.values()].filter(run => UNFINISHED.includes(run.state));
    }
}
