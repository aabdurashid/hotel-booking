import { Room } from '../index.js';

// Reads the hotel's rooms from the rooms table.
export class PostgresRoomCatalog {
    #pool;

    constructor(pool) {
        this.#pool = pool;
    }

    async all() {
        const { rows } = await this.#pool.query(
            'SELECT number, type FROM rooms'
        );

        return rows.map(row => new Room(row.number, row.type));
    }
}