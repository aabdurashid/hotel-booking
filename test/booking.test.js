// P04: P03 dasturining hozirgi ishlashini tekshiruvchi testlar.

import assert from 'node:assert/strict';
import test from 'node:test';

import { BookingService } from '../src/booking.js';
import { DateRange, Guest, Room } from '../src/domain.js';
import { EmailNotificationSender } from '../src/notifications.js';
import { InMemoryReservationStore } from '../src/stores.js';


const r7 = new Room('R7', 'Standard');
const r8 = new Room('R8', 'Deluxe');

const maya = new Guest('Maya', 'maya@example.com');
const omar = new Guest('Omar', 'omar@example.com');
const nora = new Guest('Nora', 'nora@example.com');

const nov = (checkIn, checkOut) =>
    new DateRange(
        new Date(Date.UTC(2026, 10, checkIn)),
        new Date(Date.UTC(2026, 10, checkOut))
    );

    
function newService() {
    const store = new InMemoryReservationStore();
    const email = new EmailNotificationSender();

    return {
        service: new BookingService([r7, r8], store, email),
        store,
        email
    };
}


test('Maya gets R7 when it is free', async () => {
    const { service } = newService();

    assert.equal(
        String(await service.reserve(maya, r7, nov(12, 14))),
        'Accepted R101'
    );
});

test('Omar is refused when a night is shared', async () => {
    const { service, store } = newService();

    await service.reserve(maya, r7, nov(12, 14));

    assert.equal(
        String(await service.reserve(omar, r7, nov(13, 15))),
        'Unavailable'
    );

    assert.equal(store.count, 1);
});

test('Nora can arrive on the day Maya leaves', async () => {
    const { service } = newService();

    await service.reserve(maya, r7, nov(12, 14));

    assert.equal(
        String(await service.reserve(nora, r7, nov(14, 16))),
        'Accepted R102'
    );
});

test('check-out must be after check-in', async () => {
    const { service, store } = newService();

    assert.equal(
        String(await service.reserve(omar, r8, nov(15, 15))),
        'InvalidDates'
    );

    assert.equal(store.count, 0);
});

test('cancelling frees the room again', async () => {
    const { service } = newService();

    await service.reserve(maya, r7, nov(12, 14));

    assert.equal(service.cancel('R101'), true);

    assert.ok(
        service.findFreeRooms(nov(12, 14)).some(room => room.equals(r7))
    );
});

test('one confirmation per accepted booking', async () => {
    const { service, email } = newService();

    await service.reserve(maya, r7, nov(12, 14));
    await service.reserve(omar, r7, nov(13, 15));
    await service.reserve(nora, r7, nov(14, 16));

    assert.equal(email.sent, 2);
});
