
import { Room } from '../index.js';

// In-memory room catalog.
export class InMemoryRoomCatalog {
    #rooms;

    constructor(rooms) {
        this.#rooms = rooms.map(room => new Room(room.number, room.type));
    }

    all() {
        return [...this.#rooms];
    }
}
