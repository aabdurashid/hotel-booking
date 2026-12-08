# What two-phase commit costs

Measured with `tools/commit-cost.js`: the same job - one row in each database - 200 times each way,
after 20 to warm up, both databases in Docker Desktop on one laptop (my own numbers).

| Run | One after the other (median) | Two-phase commit (median) | Two-phase adds |
|-----|------------------------------|---------------------------|----------------|
| 1   | 4.6 ms                       | 8.4 ms                    | 3.9 ms         |
| 2   | 3.9 ms                       | 7.2 ms                    | 3.3 ms         |
| 3   | 4.2 ms                       | 7.8 ms                    | 3.7 ms         |

Why about one and a half to two times (the lecture's laptop: two and a half): one after the other
writes to disk twice (two commits). Two-phase commit writes five times - two PREPAREs, the decision
row, two COMMIT PREPAREDs - and each waits for its own disk. The exact ratio depends on how fast the
disk is; the five writes against two do not change.

What the number does not show: for the whole 8 ms the room and the guest's money are locked, not
for a moment at the end. With the two databases in different cities, every one of those writes
would also wait for the network.
