# Cache experiment

| Configuration | Searches | Average | p95 | Total | Database queries | Cache hits | Cache misses |
|---|---:|---:|---:|---:|---:|---:|---:|
| No cache | 1,000 | 1.44 ms | 2.26 ms | 1,438.27 ms | 2,000 | 0 | 0 |
| With cache | 1,000 | 0.99 ms | 1.33 ms | 985.80 ms | 2 | 999 | 1 |

Both runs meet S1 (p95 ≤ 1 s).
The cache removed 1,998 of 2,000 database queries.

## Stale result (Step 5, before invalidation)

1. Empty cache. Search 12–14 Nov: R7 and R8 (a miss: the answer is cached for 30 s).
2. Maya books R7 for 12–14 Nov: 201 R101.
3. Search again within 30 s: R7 and R8. STALE: R7 is booked.
4. Omar asks for R7 for 13–15 Nov: 409 Unavailable. Booking reads PostgreSQL,
   not the cache, so the booking rule still holds.


## After invalidation (Step 6)

1. Search 12–14 Nov: R7 and R8 (cache miss).
2. Maya books R7 for 12–14 Nov: 201 R101.
3. Search again: only R8 is returned. The availability version increments,
   creating a new cache key.
4. Omar asks for R7 for 13–15 Nov: 409 Unavailable.
   PostgreSQL still enforces the booking rule.