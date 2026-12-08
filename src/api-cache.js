export const CACHE_TTL_SECONDS = 30;
export const AVAILABILITY_VERSION_KEY = 'availability:version';

export class RedisKeyValueStore {
    #redis;

    constructor(redis) {
        this.#redis = redis;
    }

    get(key) {
        return this.#redis.get(key);
    }

    set(key, value, seconds) {
        return this.#redis.set(key, value, {
            expiration: { type: 'EX', value: seconds }
        });
    }

    increment(key) {
        return this.#redis.incr(key);
    }
}

export class AvailabilityCache {
    #store;

    constructor(store) {
        this.#store = store;
    }

    async key(checkIn, checkOut) {
        const version = await this.#store.get(AVAILABILITY_VERSION_KEY) ?? '0';
        return `availability:v${version}:${checkIn}:${checkOut}`;
    }

    get(key) {
        return this.#store.get(key);
    }

    set(key, value) {
        return this.#store.set(key, value, CACHE_TTL_SECONDS);
    }

    invalidate() {
        return this.#store.increment(AVAILABILITY_VERSION_KEY);
    }
}