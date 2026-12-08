import assert from 'node:assert/strict';
import test from 'node:test';

import { InMemoryCardCompany, STARTING_BALANCES } from '../src/payments/internal/in-memory.js';
import { BookingSaga, BookingService, DateRange, Guest, HotelWork } from '../src/reservations/index.js';
import { Outcome } from '../src/reservations/saga.js';
import { InMemoryIdempotencyStore } from '../src/reservations/internal/idempotency-store.js';
import { InMemorySagaLog } from '../src/reservations/internal/saga-log.js';
import { InMemoryReservationStore } from '../src/reservations/internal/store.js';
import { Room } from '../src/rooms/index.js';
import { InMemoryFrontDesk } from '../src/rooms/internal/front-desk.js';

const r8 = new Room('R8', 'Deluxe');
const nora = new Guest('Nora', 'nora@example.com');
const ali = new Guest('Ali', 'ali@example.com');
const stay = new DateRange(new Date('2026-11-20T00:00:00Z'), new Date('2026-11-22T00:00:00Z')); // two nights: 240 EUR

class Crash extends Error {}

// Remembers which reservations it was told to confirm.
class CountingSender {
    sent = [];

    sendConfirmation(confirmation) {
        this.sent.push(confirmation.reservationId);
    }
}

// One hotel - store, keys, saga_runs, front desk, card company - shared by every saga built on it.
class TestHotel {
    store = new InMemoryReservationStore();
    keys = new InMemoryIdempotencyStore();
    runs = new InMemorySagaLog();
    desk = new InMemoryFrontDesk();
    card = new InMemoryCardCompany(STARTING_BALANCES);
    sender = new CountingSender();

    saga({ afterCharge } = {}) {
        const service = new BookingService([r8], this.store, this.desk, this.sender);

        return new BookingSaga(work => work(new HotelWork(service, this.keys, this.runs)), this.card, { afterCharge });
    }

    state(reservationId = 'R101') {
        return this.runs.find(reservationId).state;
    }
}

test('a booking that goes well ends done with one charge', async () => {
    const hotel = new TestHotel();

    const answer = await hotel.saga().book(nora, r8, stay);

    assert.equal(answer.outcome, Outcome.Booked);
    assert.equal(hotel.state(), 'done');
    assert.equal(hotel.store.find('R101').status, 'Confirmed');
    assert.deepEqual(hotel.card.charges, new Map([['c-R101', { kind: 'charge', amount: 240 }]]));
    assert.deepEqual(hotel.sender.sent, ['R101']);
});

test('a declined deposit lets the room go and frees the key', async () => {
    const hotel = new TestHotel();

    const answer = await hotel.saga().book(ali, r8, stay, { key: 'k-ali', requestHash: 'ali' });

    assert.equal(answer.outcome, Outcome.DepositDeclined);
    assert.equal(hotel.state(), 'compensated');
    assert.equal(hotel.store.find('R101').status, 'Cancelled');
    assert.equal(hotel.keys.claim('k-ali', 'ali').claimed, true, 'a later attempt with the key books afresh');
});

test('a room that goes out of service is refunded and let go', async () => {
    const hotel = new TestHotel();

    // Between the charge and the confirm, the front desk takes R8 out of service.
    const answer = await hotel.saga({ afterCharge: () => hotel.desk.outOfService.add('R8') }).book(nora, r8, stay);

    assert.equal(answer.outcome, Outcome.RoomWithdrawn);
    assert.equal(hotel.state(), 'compensated');
    assert.equal(hotel.store.find('R101').status, 'Cancelled');
    assert.deepEqual(hotel.card.calls, ['charge c-R101', 'refund r-R101']);
    assert.equal(hotel.card.balances.get('nora@example.com'), 500, 'charged, then given back');
});

test('a refund the card refuses leaves the run stuck for a person', async () => {
    const hotel = new TestHotel();
    const outOfServiceAndCardClosed = () => {
        hotel.desk.outOfService.add('R8');
        hotel.card.closed.add('nora@example.com');
    };

    const answer = await hotel.saga({ afterCharge: outOfServiceAndCardClosed }).book(nora, r8, stay);

    assert.equal(answer.outcome, Outcome.RoomWithdrawn, 'the guest is told what was decided');
    assert.equal(hotel.state(), 'stuck');
    assert.equal(hotel.runs.find('R101').note, 'refund r-R101 refused: the card is closed');
    assert.equal(hotel.store.find('R101').status, 'Cancelled', 'the room does not wait for the money');
    assert.equal(hotel.card.balances.get('nora@example.com'), 260, 'the 240 is still owed');
});

test('a run resumed after a crash charges the card once', async () => {
    const hotel = new TestHotel();
    const crash = chargeRequest => {
        throw new Crash(chargeRequest);
    };

    await assert.rejects(hotel.saga({ afterCharge: crash }).book(nora, r8, stay), Crash); // charged, then the app dies
    assert.equal(hotel.state(), 'room_reserved', 'the run never heard about the charge');

    const resumed = await hotel.saga().resumeUnfinished(); // the restarted app

    assert.deepEqual(resumed, [{ reservationId: 'R101', found: 'room_reserved', ended: 'done' }]);
    assert.deepEqual(hotel.card.calls, ['charge c-R101', 'charge c-R101'], 'the same request id, sent again');
    assert.deepEqual(hotel.card.charges, new Map([['c-R101', { kind: 'charge', amount: 240 }]]), 'and taken once');
});
