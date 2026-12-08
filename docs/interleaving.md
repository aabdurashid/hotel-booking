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

## The four repairs, and what each one cost

| Repair | Did it stop the double booking? | What it cost, measured |
|---|---|---|
| In-process lock | (to be finished after Step 4) | Almost nothing: one check and one append inside a single process. `node main.js --race` now prints "Only one guest has R7." |
