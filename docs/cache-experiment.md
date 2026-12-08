# Cache experiment

| Configuration | Searches | Average | p95 | Total | Database queries | Cache hits | Cache misses |
|---|---:|---:|---:|---:|---:|---:|---:|
| No cache | 1,000 | 1.44 ms | 2.26 ms | 1,438.27 ms | 2,000 | 0 | 0 |
| With cache | 1,000 | 0.99 ms | 1.33 ms | 985.80 ms | 2 | 999 | 1 |

Both runs meet S1 (p95 ≤ 1 s).
The cache removed 1,998 of 2,000 database queries.