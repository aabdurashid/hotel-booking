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

## The four repairs, and what each one cost

| Repair | Did it stop the double booking? | What it cost, measured |
|---|---|---|
| In-process lock | With one instance, yes. With two, no. | Nothing, and it is worth nothing: the moment there are two processes the rule is broken again. |
| `SELECT ... FOR UPDATE` on a guard row | Yes | Omar waited **0.92 seconds** at his `FOR UPDATE` for a room he was never going to get. Every booking for a room queues behind the one in front, for as long as that transaction lasts. |
