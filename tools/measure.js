import http from 'node:http';

const baseUrl = 'http://localhost:5080';

const checkIn = process.argv[2] ?? '2026-11-12';
const checkOut = process.argv[3] ?? '2026-11-14';

function get(path) {
    return new Promise((resolve, reject) => {
        const request = http.get(`${baseUrl}${path}`, response => {
            let body = '';

            response.setEncoding('utf8');
            response.on('data', chunk => body += chunk);
            response.on('end', () => {
                if (response.statusCode !== 200) {
                    reject(new Error(`HTTP ${response.statusCode}: ${body}`));
                    return;
                }

                resolve(body);
            });
        });

        request.on('error', reject);
    });
}

const before = JSON.parse(await get('/stats'));

const times = [];

for (let i = 0; i < 1000; i++) {
    const start = performance.now();

    await get(
        `/rooms/availability?checkIn=${checkIn}&checkOut=${checkOut}`
    );

    times.push(performance.now() - start);
}

const after = JSON.parse(await get('/stats'));

times.sort((a, b) => a - b);

const total = times.reduce((sum, value) => sum + value, 0);
const p95 = times[Math.ceil(times.length * 0.95) - 1];

console.log(`Searches: ${times.length}`);
console.log(`Average: ${(total / times.length).toFixed(2)} ms`);
console.log(`p95: ${p95.toFixed(2)} ms`);
console.log(`Total: ${total.toFixed(2)} ms`);

console.log('\nCounter differences:');

for (const key of [
    'searches',
    'databaseQueries',
    'cacheHits',
    'cacheMisses'
]) {
    console.log(`${key}: ${after[key] - before[key]}`);
}
