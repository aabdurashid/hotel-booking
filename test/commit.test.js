import assert from 'node:assert/strict';
import test from 'node:test';

import { Outcome, TwoPhaseCommit } from '../src/api-commit.js';

// A participant that records each message in the SQL a real one would run, and votes as told. It
// answers with a Promise, as a real database does, so a coordinator that forgot to wait for an
// answer would take the Promise itself for a yes - and fail these tests.
class RecordingDatabase {
    #events;
    #votesYes;

    constructor(name, events, votesYes = true) {
        this.name = name;
        this.#events = events;
        this.#votesYes = votesYes;
    }

    async prepare(gid) {
        this.#events.push(`PREPARE TRANSACTION '${gid}'`);
        return this.#votesYes;
    }

    async commitPrepared(gid) {
        this.#events.push(`COMMIT PREPARED '${gid}'`);
        return true;
    }

    async rollbackPrepared(gid) {
        this.#events.push(`ROLLBACK PREPARED '${gid}'`);
    }
}

class RecordingLog {
    #events;

    constructor(events) {
        this.#events = events;
    }

    async write(transaction, decision) {
        this.#events.push(`decisions: ${transaction} ${decision}`);
        return true;
    }
}

test('the decision is written before anybody is told to commit', async () => {
    const events = [];
    const coordinator = new TwoPhaseCommit(new RecordingLog(events));

    const outcome = await coordinator.commit('R101', [
        new RecordingDatabase('booking', events),
        new RecordingDatabase('payment', events)
    ]);

    assert.equal(outcome, Outcome.Committed);
    assert.deepEqual(events, [
        "PREPARE TRANSACTION 'booking-R101'",
        "PREPARE TRANSACTION 'payment-R101'",
        'decisions: R101 commit',
        "COMMIT PREPARED 'booking-R101'",
        "COMMIT PREPARED 'payment-R101'"
    ]);
});

test('a no from payments undoes the promise of bookings', async () => {
    const events = [];
    const coordinator = new TwoPhaseCommit(new RecordingLog(events));

    const outcome = await coordinator.commit('R101', [
        new RecordingDatabase('booking', events),
        new RecordingDatabase('payment', events, false)
    ]);

    assert.equal(outcome, Outcome.Aborted);

    // The payments database is told to undo too: its promise may have landed even if its answer
    // did not. Nobody is ever told to commit.
    assert.deepEqual(events, [
        "PREPARE TRANSACTION 'booking-R101'",
        "PREPARE TRANSACTION 'payment-R101'",
        'decisions: R101 abort',
        "ROLLBACK PREPARED 'booking-R101'",
        "ROLLBACK PREPARED 'payment-R101'"
    ]);
});
