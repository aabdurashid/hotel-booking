
import pg from 'pg';

import { EmailNotificationSender } from './src/notifications/internal/email.js';
import { BookingService, DateRange, Guest } from './src/reservations/index.js';
import { PostgresReservationStore } from './src/reservations/internal/postgres-store.js';
import { PostgresRoomCatalog } from './src/rooms/internal/postgres-catalog.js';
import { createApi } from './src/api.js';

const { Pool } = pg;

const pool = new Pool({
    host: '127.0.0.1',
    port: 5433,
    database: 'hotel',
    user: 'hotel',
    password: 'hotel'
});

const catalog = new PostgresRoomCatalog(pool);

async function unitOfWork(work) {
    const rooms = await catalog.all();
    const store = new PostgresReservationStore(pool, rooms);
    const service = new BookingService(
        rooms,
        store,
        new EmailNotificationSender()
    );

    const result = await work(service);
    await store.saveChanges();

    return result;
}

async function runApi() {
    const pool = new pg.Pool({
        host: '127.0.0.1',
        port: Number(process.env.HOTEL_DB_PORT ?? 5433),
        database: 'hotel',
        user: 'hotel',
        password: 'hotel'
    });

    const rooms = await new PostgresRoomCatalog(pool).all();
    const email = new EmailNotificationSender();

    const unitOfWork = async work => {
        const store = new PostgresReservationStore(pool, rooms);
        const result = await work(
            new BookingService(rooms, store, email)
        );
        await store.saveChanges();
        return result;
    };

    createApi(rooms, unitOfWork)
        .listen(5080, 'localhost', () => {
            console.log('Listening on http://localhost:5080');
        });
}

runApi().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
