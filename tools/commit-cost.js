// P12b Step 4: what two-phase commit costs on this laptop.
//
// The same small job - one row in the hotel database, one row in the payments database - done 200 times
// each way, on scratch tables of its own:
//
//   one after the other   INSERT, COMMIT in the hotel database; then INSERT, COMMIT in payments
//   two-phase commit      INSERT in both; PREPARE TRANSACTION in both; the decision row;
//                         COMMIT PREPARED in both
//
// The two ways take turns, so a laptop that slows down halfway slows both alike. The first 20 of each
// are a warm-up and are not counted. The scratch tables are dropped at the end; the hotel's own tables
// are never touched.
//
//   node tools/commit-cost.js          (HOTEL_DB_PORT 5433 and HOTEL_PAYMENTS_PORT 5435 by default)
import pg from 'pg';

const ROUNDS = 200;
const WARM_UP = 20;

// One connection to each database, not a pool: every statement goes to the server as written, BEGIN
// and COMMIT included, so what is timed is exactly the SQL below and nothing the driver adds.
async function connect(portVariable, defaultPort, database) {
    const client = new pg.Client({
        host: 'localhost',
        port: Number(process.env[portVariable] ?? defaultPort),
        database,
        user: 'hotel',
        password: 'hotel'
    });

    await client.connect();

    return client;
}

async function oneAfterTheOther(hotel, payments, job) {
    await hotel.query('BEGIN');
    await hotel.query('INSERT INTO cost_bookings VALUES ($1)', [job]);
    await hotel.query('COMMIT');
    await payments.query('BEGIN');
    await payments.query('INSERT INTO cost_payments VALUES ($1)', [job]);
    await payments.query('COMMIT');
}

async function twoPhase(hotel, payments, job) {
    await hotel.query('BEGIN');
    await hotel.query('INSERT INTO cost_bookings VALUES ($1)', [job]);
    await hotel.query(`PREPARE TRANSACTION 'cost-booking-${job}'`);
    await payments.query('BEGIN');
    await payments.query('INSERT INTO cost_payments VALUES ($1)', [job]);
    await payments.query(`PREPARE TRANSACTION 'cost-payment-${job}'`);
    await hotel.query("INSERT INTO cost_decisions VALUES ($1, 'commit')", [job]);
    await hotel.query(`COMMIT PREPARED 'cost-booking-${job}'`);
    await payments.query(`COMMIT PREPARED 'cost-payment-${job}'`);
}

// A run that was stopped halfway can leave a promise behind, and a promise holds its table: the
// DROP TABLE below would wait for it forever. Undo any the last run left.
async function forgetOldRuns(client) {
    const { rows } = await client.query("SELECT gid FROM pg_prepared_xacts WHERE gid LIKE 'cost-%'");

    for (const { gid } of rows) await client.query(`ROLLBACK PREPARED '${gid}'`);
}

// The median and the 95th percentile: the time 190 of the 200 jobs stayed under.
function summary(milliseconds) {
    const ordered = [...milliseconds].sort((a, b) => a - b);
    const middle = Math.floor(ordered.length / 2);
    const median = (ordered[middle - 1] + ordered[middle]) / 2;

    return { median, slow: ordered[Math.floor(ordered.length * 0.95) - 1] };
}

const hotel = await connect('HOTEL_DB_PORT', '5433', 'hotel');
const payments = await connect('HOTEL_PAYMENTS_PORT', '5435', 'payments');

await forgetOldRuns(hotel);
await forgetOldRuns(payments);
await hotel.query('DROP TABLE IF EXISTS cost_bookings, cost_decisions');
await hotel.query('CREATE TABLE cost_bookings (id int PRIMARY KEY)');
await hotel.query('CREATE TABLE cost_decisions (id int PRIMARY KEY, decision text NOT NULL)');
await payments.query('DROP TABLE IF EXISTS cost_payments');
await payments.query('CREATE TABLE cost_payments (id int PRIMARY KEY)');

const timings = { 'one after the other': [], 'two-phase commit': [] };
const ways = [['one after the other', oneAfterTheOther], ['two-phase commit', twoPhase]];
let job = 0;

for (let turn = 0; turn < WARM_UP + ROUNDS; turn += 1) {
    for (const [name, run] of ways) {
        job += 1;

        const started = performance.now();

        await run(hotel, payments, job);

        if (turn >= WARM_UP) timings[name].push(performance.now() - started);
    }
}

await hotel.query('DROP TABLE cost_bookings, cost_decisions');
await payments.query('DROP TABLE cost_payments');
await hotel.end();
await payments.end();

console.log(`Booking and deposit, ${ROUNDS} times each way, after ${WARM_UP} to warm up:`);

const medians = {};

for (const [name, milliseconds] of Object.entries(timings)) {
    const { median, slow } = summary(milliseconds);

    medians[name] = median;
    console.log(`  ${name.padEnd(20)}  median ${median.toFixed(1)} ms   95th percentile ${slow.toFixed(1)} ms`);
}

const extra = medians['two-phase commit'] - medians['one after the other'];

console.log(`Two-phase commit adds ${extra.toFixed(1)} ms to the median booking.`);
