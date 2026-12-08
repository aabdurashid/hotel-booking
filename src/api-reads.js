// P12: where a read can go.
//
// The primary takes every write and always has the latest answer; the replica copies the primary a
// moment later and takes the reads that may be a moment old. The values are what the
// Hotel-Read-From header says.
export const ReadFrom = Object.freeze({ Replica: 'replica', Primary: 'primary' });

// Which database answered a read. Diagnostic, for watching the replica in the lab; a search that
// Redis answered has none.
export const READ_FROM_HEADER = 'Hotel-Read-From';

// Read your own writes. After a guest books or cancels, her reads go to the primary for a few
// seconds, because the replica may not have her change yet. Everyone else keeps reading the replica.
//
// The note lives in a cookie on the guest's side, not in this process: it comes back with her next
// request to whichever instance answers it, and it ends with her session - open the site on another
// device and she is a new reader, like everybody else.
export const COOKIE_NAME = 'hotel-wrote-at';

// The latest time a cookie can name: the largest a JavaScript Date can hold. Anything larger is not a
// time this server wrote.
const LATEST_MS = 8.64e15;

// Digits only, and no more of them than LATEST_MS has: Number() would also take '', ' 5', '0x1F' and
// '1e3'.
const WHOLE_MS = /^[0-9]{1,16}$/;

// The value of one cookie in the Cookie header, or undefined. Express reads cookies only through a
// middleware this app does not use, and one name is all the router needs.
function cookieValue(request, name) {
    for (const pair of (request.get('Cookie') ?? '').split(';')) {
        const [key, ...value] = pair.split('=');

        if (key.trim() === name) return value.join('=').trim();
    }

    return undefined;
}

// now() is the clock in milliseconds since 1970 (main.js passes Date.now; a test passes its own), and
// windowSeconds is in whole seconds.
export class ReadYourWrites {
    #now;
    #windowSeconds;

    constructor(now, windowSeconds) {
        this.#now = now;
        this.#windowSeconds = windowSeconds;
    }

    // Called after a booking or a cancel has been saved on the primary. The header is written by
    // hand: Express's response.cookie() would add an Expires date read from its own clock, not this
    // one.
    remember(response) {
        response.append(
            'Set-Cookie',
            `${COOKIE_NAME}=${this.#now()}; Max-Age=${this.#windowSeconds}; Path=/; SameSite=Lax; HttpOnly`
        );
    }

    // The primary while her note is younger than the window, the replica otherwise. A note this
    // server cannot read is no note: the worst a forged cookie can do is send its own reads to the
    // primary.
    choose(request) {
        const text = cookieValue(request, COOKIE_NAME);

        if (text === undefined || !WHOLE_MS.test(text) || Number(text) > LATEST_MS) {
            return ReadFrom.Replica;
        }

        const ageMs = this.#now() - Number(text);

        return ageMs < this.#windowSeconds * 1000 ? ReadFrom.Primary : ReadFrom.Replica;
    }
}
