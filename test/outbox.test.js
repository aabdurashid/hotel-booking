import assert from 'node:assert/strict';
import test from 'node:test';

import { Delivery } from '../src/notifications/internal/broker.js';
import { handle } from '../src/notifications/internal/email-service.js';
import { CONFIRMED_EVENT, Note, relayOne } from '../src/notifications/internal/outbox.js';

const PAYLOAD = JSON.stringify({
    reservationId: 'R101',
    guestEmail: 'maya@example.com',
    room: 'R7',
    checkIn: '2026-11-12',
    checkOut: '2026-11-14'
});

// An outbox in a list: one unsent note, 9001, and a record of what was done to it.
class ListOutbox {
    #events;
    sent = new Set();

    constructor(events) {
        this.#events = events;
    }

    async lockNextUnsent() {
        return this.sent.has(9001) ? null : new Note(9001, CONFIRMED_EVENT, 'R101', PAYLOAD);
    }

    async markSent(noteId) {
        this.#events.push(`mark ${noteId}`);
        this.sent.add(noteId);
    }
}

class ListBroker {
    #events;
    published = [];

    constructor(events) {
        this.#events = events;
    }

    async publish(note) {
        this.#events.push(`publish ${note.id}`);
        this.published.push(note.id);
    }
}

class Crash extends Error {}

const crash = () => {
    throw new Crash('the process dies here');
};

class SetEmailLog {
    #handled = new Set();

    async record(noteId) {
        if (this.#handled.has(noteId)) return false;

        this.#handled.add(noteId);

        return true;
    }
}

class CountingSender {
    sent = 0;

    async sendConfirmation() {
        this.sent += 1;
    }
}

test('the relay publishes a note before it marks it sent', async () => {
    const events = [];
    const outbox = new ListOutbox(events);
    const broker = new ListBroker(events);

    assert.equal(await relayOne(outbox, broker, () => {}), true);
    assert.equal(await relayOne(outbox, broker, () => {}), false, 'nothing left to send');

    assert.deepEqual(events, ['publish 9001', 'mark 9001']);
});

test('a relay that dies before marking publishes the note again', async () => {
    const events = [];
    const outbox = new ListOutbox(events);
    const broker = new ListBroker(events);

    await assert.rejects(relayOne(outbox, broker, crash), Crash); // published, then the process dies
    await relayOne(outbox, broker, () => {}); // the restarted relay finds it unsent

    assert.deepEqual(broker.published, [9001, 9001], 'at least once: the note went out twice');
    assert.deepEqual(outbox.sent, new Set([9001]));
});

test('a note handed over twice sends one email', async () => {
    const emails = new SetEmailLog();
    const sender = new CountingSender();
    const note = new Note(9001, CONFIRMED_EVENT, 'R101', PAYLOAD);

    const first = await handle(new Delivery('1796038504950-0', note), emails, sender);
    const second = await handle(new Delivery('1796038505152-0', note), emails, sender); // the same note, a second entry

    assert.deepEqual([first, second], [true, false]);
    assert.equal(sender.sent, 1);
});
