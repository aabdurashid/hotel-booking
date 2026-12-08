# How far behind the replica runs

Measured on my laptop, PostgreSQL 18 in Docker, one replica on the same machine
(primary on port 5433, replica on 5434).

## One burst, measured in psql on the primary

| Moment | replay_lag | bytes_behind |
| --- | --- | --- |
| Nothing happening | empty (caught up, nothing written for a while) | 0 |
| Straight after inserting 200 000 rows | 3 ms (old) | 32 110 640 |
| One second later | 2.9 ms | 0 |

## Three more bursts, timed until the replica had the last row

| Run | Quiet replay_lag | Straight after the burst: replay_lag / bytes_behind | Until the replica had the last row | One second later: replay_lag |
| --- | --- | --- | --- | --- |
| 1 | 1.2 ms | 119 ms / 26 657 056 | 98 ms | 82 ms |
| 2 | 1.7 ms | 31 ms / 25 202 704 | 87 ms | 76 ms |
| 3 | 1.4 ms | 40 ms / 27 914 808 | 75 ms | 60 ms |

A few milliseconds when quiet, and between 75 and 98 ms until the replica holds
the last row of a 200 000-row burst.

Straight after the first burst, replay_lag still showed the last quiet
measurement (3 ms) while 32 MB of log were still waiting to be applied:
replay_lag is the lag of the last change the replica confirmed, not of the
change it is still applying. bytes_behind is the honest number at that moment.

So a read sent to the replica within about 100 ms of a large write can miss it,
and a read within a millisecond or two of a single booking can too.

**Which column I would trust right after a large write:** bytes_behind, because
it is a distance between two positions in the same log and cannot go stale,
while replay_lag only describes the last change the replica has already confirmed.
