// P12b: the coordinator. A booking that took a deposit changed two databases; they commit together
// or neither does (two-phase commit). docs/adr-007-two-phase-commit.md says where it is used.

export const Outcome = Object.freeze({
    Committed: 'Committed',
    Aborted: 'Aborted'
});

// The decision could not be written: it is unknown whether it was, so nobody is told anything and a
// person decides (docs/two-databases.md).
export class DecisionNotWritten extends Error {
    constructor(transaction) {
        super(`The decision for ${transaction} may not be written.`);
        this.name = 'DecisionNotWritten';
    }
}

const UNDEFINED_OBJECT = '42704'; // ROLLBACK PREPARED of a name nobody prepared

const oneLine = error => String(error?.message || error?.code || error).replace(/\s+/g, ' ');

export class TwoPhaseCommit {
    #log;
    #betweenPhases;

    // betweenPhases is called after the decision is written and before anybody is told.
    // HOTEL_CRASH_BETWEEN_PHASES makes it stop the process there (Step 5); otherwise it does nothing.
    constructor(log, betweenPhases = () => {}) {
        this.#log = log;
        this.#betweenPhases = betweenPhases;
    }

    // Commits the work every participant holds for this request, or none of it.
    //
    // transaction names the job (R101); each participant's global transaction is
    // "<its name>-<transaction>", booking-R101 and payment-R101.
    async commit(transaction, participants) {
        // Phase one: everybody promises, or nobody commits.
        const asked = [];

        for (const participant of participants) {
            asked.push(participant);

            if (!(await participant.prepare(`${participant.name}-${transaction}`))) {
                await this.#abort(transaction, asked);
                return Outcome.Aborted;
            }
        }

        // The decision, on the coordinator's own table, before anybody is told. If it cannot be
        // written, it is unknown whether it was: both stay prepared, and a person decides.
        if (!(await this.#log.write(transaction, 'commit'))) {
            const names = participants.map(participant => `${participant.name}-${transaction}`).join(' and ');

            console.log(`Not finished: ${names} are prepared and the decision for ${transaction} may not be written; `
                + 'read the decisions table and finish both by hand (docs/two-databases.md).');

            throw new DecisionNotWritten(transaction);
        }

        this.#betweenPhases(transaction);

        // Phase two: a participant that promised may not refuse, and the decision may not be taken
        // back. One that does not answer is finished later, by hand - never undone.
        for (const participant of participants) {
            const gid = `${participant.name}-${transaction}`;

            if (!(await participant.commitPrepared(gid))) {
                console.log(`Not finished: COMMIT PREPARED '${gid}' did not go through. The decision is commit, `
                    + 'so finish it by hand (docs/two-databases.md).');
            }
        }

        return Outcome.Committed;
    }

    async #abort(transaction, asked) {
        // Nobody was told to commit, so undoing is safe. The row is for people reading the log: with
        // no row at all the answer would be the same, because "commit" is always written first.
        await this.#log.write(transaction, 'abort');

        // Every participant that was asked, the one that did not promise included: if its answer was
        // lost on the way back, its promise may have landed. Each one knows which: a participant that
        // PostgreSQL answered "no" has nothing under that name, and leaves it alone.
        for (const participant of asked) {
            await participant.rollbackPrepared(`${participant.name}-${transaction}`);
        }
    }
}

// One PostgreSQL database in a two-phase commit, holding one request's open transaction.
//
// transaction is the request's own connection there, in the middle of its transaction: PREPARE
// TRANSACTION turns that transaction into a promise. commits is the coordinator's own pool to the
// same database: COMMIT PREPARED may not run inside a transaction block, and it must never wait for a
// connection a request is still holding.
//
// Each method catches every failure of its one statement, whatever it is: a database that cannot say
// yes has not promised, and a promise that cannot be finished is finished by hand. An error that
// escaped from here would stop the coordinator halfway, with the other database's promise and
// nobody to finish it.
export class PostgresParticipant {
    #transaction;
    #commits;
    // True when PostgreSQL itself answered PREPARE with an error. Then this transaction made no
    // promise, and the name may even be another transaction's (42710, "already in use").
    #answeredNo = false;

    constructor(name, transaction, commits) {
        this.name = name;
        this.#transaction = transaction;
        this.#commits = commits;
    }

    async prepare(gid) {
        try {
            // gid is built from a reservation id the sequence handed out (R101), never from a request.
            await this.#transaction.query(`PREPARE TRANSACTION '${gid}'`);
            return true;
        } catch (error) {
            // node-postgres gives PostgreSQL's own errors a severity; a lost connection has none.
            // Classes 08 and 57 mean the answer never really came; any other is PostgreSQL saying no.
            this.#answeredNo = typeof error?.severity === 'string' && typeof error?.code === 'string'
                && !/^(08|57)/.test(error.code);

            console.log(`${gid} did not promise (${oneLine(error)}).`);
            return false;
        }
    }

    // pool.query sends one statement on a connection of the coordinator's own, outside any
    // transaction block, and hands the connection back when it has answered.
    async commitPrepared(gid) {
        try {
            await this.#commits.query(`COMMIT PREPARED '${gid}'`);
            return true;
        } catch (error) {
            console.log(`COMMIT PREPARED '${gid}' failed (${oneLine(error)}).`);
            return false;
        }
    }

    async rollbackPrepared(gid) {
        // It said no out loud, so there is no promise of ours under this name - and undoing the name
        // could undo somebody else's job. Only a lost answer may hide a promise that landed.
        if (this.#answeredNo) return;

        try {
            await this.#commits.query(`ROLLBACK PREPARED '${gid}'`);
        } catch (error) {
            if (error?.code === UNDEFINED_OBJECT) return; // it never promised: nothing to undo

            console.log(`Not finished: ROLLBACK PREPARED '${gid}' failed (${oneLine(error)}); undo it by hand.`);
        }
    }
}

// The coordinator's log: the decisions table in the hotel database (db/init.sql).
//
// Each decision is its own short transaction on the coordinator's own pool, so it is committed -
// and readable by anybody - before either database is told to finish.
export class PostgresDecisionLog {
    #commits;

    constructor(commits) {
        this.#commits = commits;
    }

    async write(transaction, decision) {
        try {
            // One statement sent outside BEGIN is a transaction of its own, committed when it answers.
            await this.#commits.query('INSERT INTO decisions (reservation_id, decision) VALUES ($1, $2)', [transaction, decision]);
            return true;
        } catch (error) {
            console.log(`The decision ${decision} for ${transaction} was not written (${oneLine(error)}).`);
            return false;
        }
    }
}
