// tools/burst.js
// Sends a burst of bookings as fast as it can, then reads GET /stats.
//
//   node tools/burst.js
//
// Every booking is for a different room and night - R7 and R8, one night each, 1 to 15 December -
// so all 30 are legal under P09's exclusion constraint and nothing is refused by the booking rule.
// Whatever is refused here was refused by the notification queue, which is the thing being measured.
//
// Start the app with HOTEL_EMAIL_SECONDS=1 first, so the confirmation sender is as slow as a real
// mail server.
const BASE = 'http://localhost:5080';
const BURST = 30;

async function book(night, room) {
    const body = {
        guestName: `Guest${night}${room}`,
        guestEmail: `guest${night}${room}@example.com`,
        room,
        checkIn: `2026-12-${String(night).padStart(2, '0')}`,
        checkOut: `2026-12-${String(night + 1).padStart(2, '0')}`
    };
    const started = performance.now();
    const response = await fetch(`${BASE}/reservations`, {
        method: 'POST',
        body: JSON.stringify(body),
        headers: { 'Content-Type': 'application/json', Connection: 'close' }
    });
    await response.text();
    return { status: response.status, ms: performance.now() - started };
}

console.log(`Sending ${BURST} bookings, one after another...`);
console.log();

let accepted = 0;
let rejected = 0;
let slowest = 0;
const started = performance.now();

for (let index = 0; index < BURST; index += 1) {
    const night = 1 + Math.floor(index / 2);
    const room = index % 2 === 0 ? 'R7' : 'R8';
    const { status, ms } = await book(night, room);
    slowest = Math.max(slowest, ms);
    if (status === 201) accepted += 1; else rejected += 1;
}

const total = (performance.now() - started) / 1000;

console.log(`Accepted: ${accepted}`);
console.log(`Rejected: ${rejected}`);
console.log(`Slowest booking: ${slowest.toFixed(0)} ms`);
console.log(`Total: ${total.toFixed(1)} s`);
console.log();
console.log('GET /stats');
console.log(await (await fetch(`${BASE}/stats`)).text());
