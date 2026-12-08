// tools/race-http.js
// Sends two POST /reservations for the same room and the same nights at the same moment, and
// prints what each one got back and how many confirmed reservations the room ended up with.
//
//   node tools/race-http.js                          both requests to http://localhost:5080
//   node tools/race-http.js http://localhost:5081    Omar's request to the second instance
//
// Start the app with HOTEL_SLOW_STEP=1 first. Without it the gap between the check and the save is
// too small to land in reliably, and the race shows up only now and then.
//
// Maya's request goes first and Omar's 500 ms later, so the two reach the gap together and leave it
// in a known order. That is what makes the output the same on every run; it is not what makes the
// bug possible. The bug is possible because checking and saving are two separate statements.
//
// A warm-up request is sent before the two bookings: the very first request to a freshly started
// app is always the slowest, and it could otherwise cost more than Maya's head start.
const maya = { guestName: 'Maya', guestEmail: 'maya@example.com', room: 'R7', checkIn: '2026-11-12', checkOut: '2026-11-14' };
const omar = { ...maya, guestName: 'Omar', guestEmail: 'omar@example.com' };
const reasons = { 201: '201 Created', 409: '409 Conflict', 400: '400 Bad Request' };
const wait = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

async function book(base, body) {
    const response = await fetch(`${base}/reservations`, {
        method: 'POST',
        body: JSON.stringify(body),
        headers: { 'Content-Type': 'application/json', Connection: 'close' }
    });
    const padding = response.status === 201 ? '   ' : '  ';
    return `${reasons[response.status] ?? response.status}${padding}${await response.text()}`;
}

const mayaBase = 'http://localhost:5080';
const omarBase = process.argv[2] ?? mayaBase;

await fetch(`${mayaBase}/stats`); // the warm-up: see the note at the top

console.log('Two bookings for R7, 2026-11-12 to 2026-11-14, sent at the same moment.');
if (omarBase !== mayaBase) console.log(`Maya -> ${mayaBase}   Omar -> ${omarBase}`);
console.log();

// Both requests are started before either is awaited: that is what "at the same moment" means here.
const mayaRequest = book(mayaBase, maya);
const omarRequest = wait(500).then(() => book(omarBase, omar)); // Omar clicks a moment after Maya
const [mayaAnswer, omarAnswer] = await Promise.all([mayaRequest, omarRequest]);

console.log(`Maya -> ${mayaAnswer}`);
console.log(`Omar -> ${omarAnswer}`);
console.log();

const accepted = [mayaAnswer, omarAnswer].filter(answer => answer.startsWith('201')).length;
console.log(`Confirmed reservations for R7 on 12-14 Nov: ${accepted}`);
console.log(accepted > 1
    ? 'DOUBLE BOOKED: the room has two confirmed reservations for the same nights.'
    : 'CORRECT: one booking was accepted and one was refused.');
