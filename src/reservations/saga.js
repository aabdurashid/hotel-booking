// P12c Step 3: a booking as a saga - hold the room, charge the card, confirm - three commits on two
// systems, with the progress written to saga_runs in the same hotel transaction as each step.
// A step that is refused is not rolled back: the saga makes amends (lets the room go, refunds the money).
import { ChargeStatus, RefundStatus } from '../payments/index.js';
import { DEPOSIT_PER_NIGHT } from './booking.js';

// The states of a run, as saga_runs.state writes them. JavaScript has no enum keyword: a frozen object
// does the same job.
export const SagaState = Object.freeze({
    // The states a booking that goes well passes through, in order...
    RoomReserved: 'room_reserved',
    Charged: 'charged',
    Done: 'done',
    // ...and the ones a booking that was not made ends in. These describe only the money: the room was let
    // go in the transaction that decided "not booked".
    Compensating: 'compensating',
    Compensated: 'compensated',
    Stuck: 'stuck'
});

export const UNFINISHED = Object.freeze([SagaState.RoomReserved, SagaState.Charged, SagaState.Compensating]);

// What the guest is told - written down with the decision, so a repeat is told the same.
export const Outcome = Object.freeze({
    Booked: 'Booked',
    DepositDeclined: 'DepositDeclined',
    // A charge and its refund are not P12b's Unavailable or NotBooked, which promised "nothing was taken":
    // they get titles of their own, and the old titles keep their meaning.
    RoomWithdrawn: 'RoomWithdrawn',
    DepositUnconfirmed: 'DepositUnconfirmed'
});

// Another driver moved this run first: this driver stops, and the answer is in saga_runs.
export class LostRace extends Error {
    constructor(message) {
        super(message);
        this.name = 'LostRace';
    }
}

// One row of saga_runs. A step never changes the run it was given: with() makes the run as the step
// decided it, everything else as it was.
export class SagaRun {
    constructor({ reservationId, state, guestEmail, amount, chargeRequest, refundRequest = null, outcome = null, note = null }) {
        Object.assign(this, { reservationId, state, guestEmail, amount, chargeRequest, refundRequest, outcome, note });
        Object.freeze(this);
    }

    with(changes) {
        return new SagaRun({ ...this, ...changes });
    }
}

// What a booking request is told: the outcome of the run, or why it never started one.
export class SagaAnswer {
    constructor({ reservationId = null, outcome = null, inProgress = false, keyReused = false, refused = null } = {}) {
        Object.assign(this, { reservationId, outcome, inProgress, keyReused, refused });
        Object.freeze(this);
    }
}

// Everything one hotel transaction works with: the booking service (on that transaction's connection),
// the idempotency keys and saga_runs.
export class HotelWork {
    constructor(service, keys, runs) {
        Object.assign(this, { service, keys, runs });
        Object.freeze(this);
    }
}

// The orchestrator. hotel(work) runs work(HotelWork) in one hotel transaction. afterCharge is where
// Step 4's crash switch stops the app; roomsChanged is called after every committed step that held or
// let go of a room (the search cache).
export class BookingSaga {
    #hotel;
    #card;
    #afterCharge;
    #roomsChanged;

    constructor(hotel, card, { afterCharge = () => {}, roomsChanged = () => {} } = {}) {
        this.#hotel = hotel;
        this.#card = card;
        this.#afterCharge = afterCharge;
        this.#roomsChanged = roomsChanged;
    }

    async book(guest, room, stay, { key = null, requestHash = '' } = {}) {
        const started = await this.#hotel(work => this.#hold(work, guest, room, stay, key, requestHash));

        if (started instanceof SagaAnswer) return started;

        await this.#roomsChanged();
        await this.#drive(started);

        return this.#hotel(async work => answer(await work.runs.find(started.reservationId), started.reservationId));
    }

    // At start, before the app takes requests: every unfinished run, driven on from its state.
    // Answers { reservationId, found, ended } for each: the state it was found in, and the one it ended in.
    async resumeUnfinished() {
        const resumed = [];

        for (const run of await this.#hotel(work => work.runs.unfinished())) {
            await this.#drive(run);

            const after = await this.#hotel(work => work.runs.find(run.reservationId));

            resumed.push({ reservationId: run.reservationId, found: run.state, ended: after.state });
        }

        return resumed;
    }

    // ---------------------------------------------------------------- step 1, in the request's transaction

    // The run when the room is held; otherwise the SagaAnswer to give, with nothing left behind.
    async #hold(work, guest, room, stay, key, requestHash) {
        if (key !== null) {
            const claim = await work.keys.claim(key, requestHash);

            if (!claim.claimed) {
                if (claim.storedHash !== requestHash) return new SagaAnswer({ keyReused: true });

                const made = claim.storedReservationId;

                return answer(made === null ? null : await work.runs.find(made), made);
            }
        }

        const held = await work.service.hold(guest, room, stay);

        if (held.reservationId === null) {
            // Refused before anything was written: a later attempt may try again.
            if (key !== null) await work.keys.release(key);

            return new SagaAnswer({ refused: held.outcome });
        }

        // The reservation (Pending), its run and its key: one transaction, because they share a database.
        const run = new SagaRun({
            reservationId: held.reservationId,
            state: SagaState.RoomReserved,
            guestEmail: guest.email,
            amount: DEPOSIT_PER_NIGHT * stay.nights(),
            chargeRequest: `c-${held.reservationId}`
        });

        await work.runs.start(run);

        if (key !== null) await work.keys.complete(key, held.reservationId);

        return run;
    }

    // ---------------------------------------------------------------- steps 2 to 4

    async #drive(run) {
        // Each step hands on the run as it now stands, so the next step writes what this one decided.
        let current = run;

        try {
            if (current.state === SagaState.RoomReserved) current = await this.#charge(current);
            if (current.state === SagaState.Charged) current = await this.#confirm(current);
            if (current.state === SagaState.Compensating) await this.#refund(current);
        } catch (error) {
            // Another driver has this run; its decision is in saga_runs for the answer.
            if (!(error instanceof LostRace)) throw error;
        }
    }

    async #charge(run) {
        // The request id was made once, in step 1, and is sent unchanged on every attempt: the card company
        // answers a charge it has already made from its own record, and takes nothing twice.
        const charged = await this.#card.charge(run.chargeRequest, run.reservationId, run.guestEmail, run.amount);

        if (charged === ChargeStatus.Charged) {
            await this.#afterCharge(run.chargeRequest);

            const moved = run.with({ state: SagaState.Charged });

            await this.#hotel(work => move(work, moved, SagaState.RoomReserved));

            return moved;
        }

        if (charged === ChargeStatus.Declined) {
            // Nothing was taken, so nothing is owed: straight to compensated.
            return this.#notBooked(
                run.with({ state: SagaState.Compensated, outcome: Outcome.DepositDeclined }),
                SagaState.RoomReserved
            );
        }

        // Unavailable: nobody knows whether the money moved. The amends assume it did - a refund of a charge
        // the card company never made voids it instead.
        return this.#notBooked(
            run.with({
                state: SagaState.Compensating,
                outcome: Outcome.DepositUnconfirmed,
                refundRequest: `r-${run.reservationId}`
            }),
            SagaState.RoomReserved
        );
    }

    async #confirm(run) {
        const decided = await this.#hotel(async work => {
            if (await work.service.canConfirm(run.reservationId)) {
                const booked = run.with({ state: SagaState.Done, outcome: Outcome.Booked });

                await move(work, booked, SagaState.Charged); // the first write of the step
                await work.service.confirm(run.reservationId); // Confirmed, and the outbox row

                return booked;
            }

            // The front desk says no: the room went out of service while the deposit was being taken.
            const refused = run.with({
                state: SagaState.Compensating,
                outcome: Outcome.RoomWithdrawn,
                refundRequest: `r-${run.reservationId}`
            });

            await decideNotBooked(work, refused, SagaState.Charged);

            return refused;
        });

        await this.#roomsChanged();

        return decided;
    }

    async #refund(run) {
        const refundRequest = run.refundRequest ?? `r-${run.reservationId}`;
        const refunded = await this.#card.refund(
            refundRequest,
            run.chargeRequest,
            run.reservationId,
            run.guestEmail,
            run.amount
        );

        if (refunded === RefundStatus.Refunded) {
            await this.#hotel(work => move(work, run.with({ state: SagaState.Compensated }), SagaState.Compensating));
        } else if (refunded === RefundStatus.Refused) {
            // Retrying will not help: the card is closed. Written down, so a person finds it.
            const note = `refund ${refundRequest} refused: the card is closed`;

            await this.#hotel(work => move(work, run.with({ state: SagaState.Stuck, note }), SagaState.Compensating));
        }

        // Unavailable: the run stays compensating, and the next start tries the refund again.
    }

    async #notBooked(decided, fromState) {
        await this.#hotel(work => decideNotBooked(work, decided, fromState));
        await this.#roomsChanged();

        return decided;
    }
}

// The compare-and-set, always a step's first write: if another driver got there first, the whole
// transaction rolls back and this driver stops.
export async function move(work, run, fromState) {
    if (!(await work.runs.move(run, fromState))) throw new LostRace(`${run.reservationId} is no longer ${fromState}`);
}

// The decision "not booked", in one transaction: the run's new state, the room let go, the key freed.
// The room does not wait for the refund - that is the card company's business, and may take a while.
export async function decideNotBooked(work, decided, fromState) {
    await move(work, decided, fromState);
    await work.service.release(decided.reservationId);
    await work.keys.releaseFor(decided.reservationId);
}

// What a request - or a repeat with the same key - is told about one run.
export function answer(run, reservationId) {
    // A key from before the saga: P11's answer.
    if (run === null) return new SagaAnswer({ reservationId, outcome: Outcome.Booked });
    if (run.outcome === null) return new SagaAnswer({ reservationId, inProgress: true });

    return new SagaAnswer({ reservationId, outcome: run.outcome });
}
