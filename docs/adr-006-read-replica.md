# ADR-006: reads that may be a moment old go to a replica

## Status
Accepted (P12)

## Context
The hotel app sends every read and every write to one PostgreSQL. Reads far
outnumber writes: every booking is preceded by searches, and every booking
page is refreshed. A second PostgreSQL that copies the first (a replica) can
take the reads - but it copies a moment later. Measured on this laptop
(`docs/replica-lag.md`) the replica was 1-2 ms behind when nothing was
happening, and between 75 and 98 ms behind straight after a burst of 200 000
rows (three timed bursts: 98, 87, 75 ms). At the first burst 32 MB of log were
still waiting while `replay_lag` showed a stale 3 ms, so `bytes_behind` is the
number to trust. A guest who books and refreshes within that moment can be told
her booking does not exist.

## Decision
Writes, and every read inside a write, go to the primary: the pre-check, the
idempotency key and the INSERT all run in the booking's transaction there.

Reads that may be a moment old go to the replica (port `HOTEL_REPLICA_PORT`,
default 5434):
  - GET /rooms/availability (on a cache miss)
  - GET /reservations/{id}

Except for a guest who has just written. A booking (201) or a cancel (204)
sets the cookie `hotel-wrote-at` (Max-Age 5 s, HttpOnly, SameSite=Lax); for
5 seconds after it, that client's reads go to the primary. 5 s is about fifty
times the worst lag measured (about 100 ms).

If the replica is stopped, restarting or refusing connections, the read is
asked again on the primary (Step 5: 200 from the primary in 19 ms with the
replica stopped). Every read answers with `Hotel-Read-From: primary` or
`replica`.

The primary does not wait for the replica before it confirms a booking
(asynchronous replication, `sync_state = async`).

## Consequences
The replica takes every read except those of guests who wrote in the last
five seconds. A guest always sees her own booking and her own cancel on the
device she made them from.

Someone else may see the hotel up to the replica's lag behind. A search that
misses the cache straight after a booking can read the replica before it has
the booking and put that answer in the cache, where it stays for the cache's
30 seconds. The guest who acts on it is refused with 409 by the primary's
exclusion constraint, so the room is never sold twice - she is told late.
That cached answer reaches the guest who booked too: her search with the
cookie still asks Redis first. Her booking page is never cached, so it is
always right.

The promise belongs to the device. Maya on her laptop has no cookie and reads
the replica like anybody else.

Five seconds is a guess about the future: a replica that falls further behind
than that (a long burst, a replica restarting) breaks the promise again.

A replica that takes the connection and then never answers - frozen, or
behind a network that drops packets silently - is not detected. The pool only
limits the time to connect (1 s); a read already sent waits. Limiting that
wait is a timeout (L06.1); P12 does not add one.

If the primary is lost, bookings the replica had not received yet are lost
with it: the guest was told they were made. A replica for reads does not
protect bookings.

A stopped replica holds WAL on the primary through its replication slot;
`max_slot_wal_keep_size=1GB` caps that, after which the replica must be
rebuilt.

## Rejected
Every read on the primary: correct, and the replica does nothing.

Waiting for the replica before confirming (`synchronous_commit = remote_apply`):
no read is ever stale (Step 5: a read right after a booking, with no cookie,
found it on the replica), but every booking waits for a second machine. With
the replica stopped, the booking got no answer at all (backend stuck on
`SyncRep`, count 0), and when the replica came back it was saved without the
guest having been told. One dead replica stops every write.

Remembering the guest's last write position (the LSN) and using the replica
only once it has replayed that far: precise, and no window to guess. It needs
a query to the replica on every read and the position carried in the cookie;
worth it when five seconds is too long or too short to be safe.
