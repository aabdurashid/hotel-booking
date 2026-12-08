# The interleaving that double-books R7

## What I ran

`tools/race-http.js` sends two `POST /reservations` for room R7, 2026-11-12 to
2026-11-14, at the same moment: one for Maya, one for Omar. The app was started
with `HOTEL_SLOW_STEP=1`, so the gap between checking and saving is one second wide.

```
Two bookings for R7, 2026-11-12 to 2026-11-14, sent at the same moment.

Maya -> 201 Created   {"id":"R103","status":"Confirmed","notificationFailed":false}
Omar -> 201 Created   {"id":"R104","status":"Confirmed","notificationFailed":false}

Confirmed reservations for R7 on 12-14 Nov: 2
DOUBLE BOOKED: the room has two confirmed reservations for the same nights.
```

And in the database:

```
  id  | room |  check_in  | check_out  |  status
------+------+------------+------------+-----------
 R103 | R7   | 2026-11-12 | 2026-11-14 | Confirmed
 R104 | R7   | 2026-11-12 | 2026-11-14 | Confirmed
(2 rows)
```

(The ids start at R103 because R101 and R102 were already used by earlier work.)

## The interleaving, statement by statement

| # | Maya's request | Omar's request | What the database holds |
|---|---|---|---|
| 1 | `BEGIN` | | no confirmed reservation for R7 on these nights |
| 2 | `SELECT count(*)` -> 0 | | unchanged |
| 3 | | `BEGIN` | unchanged |
| 4 | | `SELECT count(*)` -> 0 | unchanged: Maya has inserted nothing yet |
| 5 | `INSERT R103` | | R103 exists, uncommitted and invisible to Omar |
| 6 | | `INSERT R104` | both rows exist, each invisible to the other |
| 7 | `COMMIT` | | R103 is now visible to everyone |
| 8 | | `COMMIT` | R103 and R104 are both Confirmed for the same nights |

Both requests read "no clash", and both were telling the truth when they read it.
The gap between step 2 and step 5 is the whole bug: the check and the save are two
separate statements, and another transaction fits between them.

## Which anomaly this is

Write skew: each transaction reads a set of rows (the confirmed reservations that
overlap the stay), finds it empty, and then inserts a different row. Nothing is
overwritten, so it is not a lost update.

## Why Repeatable Read does not stop it

Repeatable Read promises that a row you read does not change under you. No row that
either request read changed (there were none), so the promise is never broken and
nothing is aborted. Serializable would stop it by detecting the pattern.

## The invariant this breaks

> A room never has two Confirmed reservations covering the same night.

## Why `SELECT ... FOR UPDATE` on the reservations does not help

At step 2 there is no overlapping reservation to lock. `FOR UPDATE` locks the rows a
query returns, and this query returns none. You cannot lock a row that does not exist yet.

## Step 4: a second instance brings it back

Two copies of the app (ports 5080 and 5081, both with `HOTEL_SLOW_STEP=1`) against the
same PostgreSQL, and Omar's request sent to the second one with
`node tools/race-http.js http://localhost:5081`:

```
Two bookings for R7, 2026-11-12 to 2026-11-14, sent at the same moment.
Maya -> http://localhost:5080   Omar -> http://localhost:5081

Maya -> 201 Created   {"id":"R103","status":"Confirmed","notificationFailed":false}
Omar -> 201 Created   {"id":"R104","status":"Confirmed","notificationFailed":false}

Confirmed reservations for R7 on 12-14 Nov: 2
DOUBLE BOOKED: the room has two confirmed reservations for the same nights.
```

Not one line of code changed. A lock is a promise about one program's own threads; a
second copy has a second lock in its own memory and neither waits for the other. On this
path the lock was never involved anyway: the real app uses the PostgreSQL store, where
nothing enforced the rule.

**Where does a rule have to live if several processes must obey it?** In the one place
they all share: the database.

## Step 5: `SELECT ... FOR UPDATE` on a guard row

A guard table with one row per room, owned by Reservations:

```sql
CREATE TABLE room_booking_guard (
    room    text PRIMARY KEY,
    version integer NOT NULL DEFAULT 0
);
INSERT INTO room_booking_guard (room) VALUES ('R7'), ('R8');
```

Two database sessions (Maya = A, Omar = B), run side by side, Maya holding her
transaction open for one second:

```
 0.03s  Maya   BEGIN
 0.03s  Maya   SELECT ... FOR UPDATE returned, Maya holds the lock on R7
 0.03s  Maya   overlap check sees 0
 0.13s  Omar   BEGIN
 0.13s  Omar   SELECT ... FOR UPDATE ... waiting ...
 1.04s  Maya   INSERT R101
 1.05s  Omar   ... the wait ends, Omar now holds the lock
 1.05s  Maya   COMMIT, which releases the lock
 1.05s  Omar   overlap check sees 1
 1.05s  Omar   refuses: Unavailable

Confirmed reservations for R7: 1
Omar waited 0.92 seconds for a room he was never going to get.
```

Omar's prompt did not come back until Maya committed. The check he ran afterwards said 1,
not 0, because Maya's row was committed and visible by then.

## Step 6: optimistic version checking

The same guard row, but read with a plain `SELECT` (no lock) and claimed at the end with
`UPDATE room_booking_guard SET version = version + 1 WHERE room = 'R7' AND version = 0`.
If it matches no row, somebody else got there first.

```
 0.03s  Maya   BEGIN
 0.03s  Maya   reads version = 0   (a plain SELECT: no lock, no wait)
 0.04s  Maya   overlap check sees 0
 0.14s  Omar   BEGIN
 0.14s  Omar   reads version = 0   (the same value; Omar did not wait either)
 0.14s  Omar   overlap check sees 0
 0.14s  Omar   UPDATE ... WHERE version = 0 matched 1 row, so Omar owns the claim
 0.14s  Omar   INSERT R101
 0.14s  Omar   COMMIT
 1.04s  Maya   UPDATE ... WHERE version = 0 matched 0 rows, so somebody else booked first
 1.04s  Maya   ROLLBACK, then try again
 1.04s  Maya   reads version = 1
 1.04s  Maya   overlap check sees 1
 1.04s  Maya   refuses: Unavailable

Confirmed reservations for R7: 1
```

Nobody waited. The loser did its work twice. The retry has to redo the overlap check as
well, because that decision was made on information just proven stale, and a retry loop
needs a limit or a busy moment becomes an outage.

Pessimistic vs optimistic: one makes the loser **wait** (0.92 s in Step 5), the other makes
it **redo** (0 s of waiting here). Which is better depends on how often two guests really
reach for the same room at the same moment.

## Step 7: the exclusion constraint

It would not switch on at first. The table still held two confirmed reservations for the
same nights (from the Step 6 experiment):

```
ERROR:  could not create exclusion constraint "reservations_no_overlap"
DETAIL:  Key (room, daterange(check_in, check_out, '[)'::text))=(R7, [2026-11-12,2026-11-14)) conflicts with key (room, daterange(check_in, check_out, '[)'::text))=(R7, [2026-11-12,2026-11-14)).
```

One of the two had to be cancelled first (`UPDATE reservations SET status = 'Cancelled' WHERE id = 'R103'`).
A real hotel would have to telephone that guest. Then:

```sql
CREATE EXTENSION IF NOT EXISTS btree_gist;

ALTER TABLE reservations
    ADD CONSTRAINT reservations_no_overlap
    EXCLUDE USING gist (
        room WITH =,
        daterange(check_in, check_out, '[)') WITH &&
    ) WHERE (status = 'Confirmed');
```

The guard table was dropped (`DROP TABLE room_booking_guard;`): the constraint needs no
row to lock. The same race against two instances, repaired:

```
Maya -> http://localhost:5080   Omar -> http://localhost:5081

Maya -> 201 Created   {"id":"R104","status":"Confirmed","notificationFailed":false}
Omar -> 409 Conflict  {"title":"Unavailable","status":409,"detail":"The room is booked for at least one night of this stay."}

Confirmed reservations for R7 on 12-14 Nov: 1
CORRECT: one booking was accepted and one was refused.
```

And a direct `INSERT` in psql, which does not go through the app at all:

```
ERROR:  conflicting key value violates exclusion constraint "reservations_no_overlap"
DETAIL:  Key (room, daterange(check_in, check_out, '[)'::text))=(R7, [2026-11-13,2026-11-15)) conflicts with existing key (room, daterange(check_in, check_out, '[)'::text))=(R7, [2026-11-12,2026-11-14)).
```

The store recognises this one violation by name and raises `OverlapRejected`;
`BookingService.reserve` turns it into `Unavailable`, so the guest gets a readable 409.
19 checks are green (17 old + 2 concurrency tests).

## The four repairs, and what each one cost

| Repair | Did it stop the double booking? | What it cost, measured |
|---|---|---|
| In-process lock | With one instance, yes. With two, no. | Nothing, and it is worth nothing: the moment there are two processes the rule is broken again. |
| `SELECT ... FOR UPDATE` on a guard row | Yes | Omar waited **0.92 seconds** at his `FOR UPDATE` for a room he was never going to get. Every booking for a room queues behind the one in front, for as long as that transaction lasts. |
| Optimistic version checking | Yes | **Nobody waited.** Both sessions read `version = 0` without a lock; the loser's `UPDATE ... WHERE version = 0` matched 0 rows, so it rolled back and did its work a second time. Cheap when clashes are rare, wasteful when they are common. |
| Exclusion constraint | Yes | Covers only a rule that fits inside one table; the violation must be mapped to a readable 409; and it would not switch on until the rows that already broke the rule were cleaned up. |

**Where does a rule have to live if several processes must obey it?** In the database,
where every process and every code path has to pass through it.

## What I kept

The exclusion constraint, with the pre-check left in front of it. The constraint is the
only one of the four that no code path can forget: a new endpoint, a background job, a
migration script or somebody typing `INSERT` into `psql` all hit it. The pre-check stays
so the ordinary case still answers a clean `409 Unavailable`.
