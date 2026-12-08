// Takes confirmations off the request and gives them to a background worker.
//
// It keeps the sender promise, so BookingService cannot tell the difference: the booking hands over
// a Confirmation and carries on. What changes is when the email is sent, and what happens when
// there are more of them than the worker can keep up with.
//
// The queue is bounded. When it is full a confirmation is refused and counted rather than waited
// for, because making the booking wait is the thing this class exists to stop. A refused
// confirmation is not a failed booking - the room is already the guest's - but it is not free
// either, and the rejected counter is what makes that cost visible instead of invisible.
//
// No locks anywhere, and none are needed: Node runs one request's code at a time, so pushing onto
// the array and reading its length cannot be interleaved with anything.
const wait = milliseconds =>
    new Promise(resolve => setTimeout(resolve, milliseconds));

export class QueuedNotificationSender {
    #sender;
    #capacity;
    #jobs = [];
    #accepted = 0;
    #rejected = 0;
    #completed = 0;
    #stopping = false;
    #workers;

    constructor(sender, capacity = 10, workers = 1) {
        this.#sender = sender;
        this.#capacity = capacity;
        this.#workers = Array.from({ length: workers }, () => this.#drain());
    }

    // Never waits and never throws: the whole point is that the booking is not held up.
    sendConfirmation(confirmation) {
        if (this.#jobs.length >= this.#capacity) {
            this.#rejected += 1;
            return;
        }

        this.#jobs.push(confirmation);
        this.#accepted += 1;
    }

    counts() {
        return {
            accepted: this.#accepted,
            rejected: this.#rejected,
            completed: this.#completed,
            queued: this.#jobs.length
        };
    }

    // Stop the workers. With drain the queue is emptied first, so a polite shutdown owes nobody an
    // email; without it, whatever is still queued dies with the process.
    async close({ drain = true } = {}) {
        if (drain) {
            while (this.#jobs.length) await wait(10);
        }

        this.#stopping = true;
        await Promise.all(this.#workers);
    }

    async #drain() {
        while (!this.#stopping) {
            const confirmation = this.#jobs.shift();

            if (confirmation === undefined) {
                await wait(5);
                continue;
            }

            try {
                await this.#sender.sendConfirmation(confirmation);
                this.#completed += 1;
            } catch {
                // A confirmation that could not be sent is lost, and saying so is the point: it stays
                // counted as accepted but never completed, so accepted !== completed + queued, which
                // is exactly the signal that work went missing.
            }
        }
    }
}
