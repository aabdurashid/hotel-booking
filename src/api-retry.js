// P11 Step 6: retrying without making the problem worse.
//
// Two rules, and a third that matters more than both.
//   backoff   wait longer after each failure - 100 ms, 200, 400 ... up to a 3200 ms ceiling
//   jitter    wait a RANDOM time between 0 and that ceiling, so clients that failed together do
//             not come back together and re-create the overload that caused the failure
//   deadline  stop when the next wait would pass the moment the caller stops waiting
//
// The deadline is the rule people leave out, and it is the one that stops a retry loop running
// long after nobody is listening for the answer. It is measured on a clock, so it counts the
// attempts as well as the waits: an attempt that takes 5 s to fail uses 5 s of a 10 s deadline.
//
// Retry only what might succeed next time: a timeout, a connection failure, a 503. Never a 400 or
// a 422 - the request is wrong, and sending it again will be wrong again, in larger numbers.
export const BASE_MS = 100;
export const CEILING_MS = 3200;

// Full jitter: anywhere from 0 to the ceiling, both included.
const anyWaitUpTo = ceiling => Math.floor(Math.random() * (ceiling + 1));

const pauseFor = milliseconds =>
    new Promise(resolve => setTimeout(resolve, milliseconds));

// A monotonic clock in milliseconds: unlike Date.now(), it never jumps back.
const monotonicNow = () => performance.now();

// Runs operation until it answers without throwing, or until the deadline. The last failure is
// rethrown: a caller that has run out of budget is told why, not given a silent null.
// wait picks the pause for a ceiling, sleep takes it and now reads the clock in milliseconds;
// a test passes its own to count them.
export async function withBackoff(
    operation,
    deadlineMs,
    { wait = anyWaitUpTo, sleep = pauseFor, now = monotonicNow } = {}
) {
    const start = now();
    let ceiling = BASE_MS;

    while (true) {
        try {
            return await operation();
        } catch (error) {
            const pause = wait(ceiling);

            // Ask BEFORE waiting: a wait that ends past the deadline is time spent on an answer
            // nobody will read. The clock has also run during the attempt itself.
            if (now() - start + pause > deadlineMs) throw error;

            await sleep(pause);

            // Doubled up to the ceiling rather than computed as a power of two, the same in every
            // course language: in C#, Java and Go that power would overflow an int one day.
            ceiling = Math.min(ceiling * 2, CEILING_MS);
        }
    }
}
