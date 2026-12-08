# Two databases, one booking

## One after the other (Step 2)

Omar books R8 for the night of 24 December: booking R901 and a deposit of 120 EUR.

| Moment | Hotel database | Payments database |
|--------|----------------|-------------------|
| Both pieces of work done | R901 written, not committed | 120 taken from Omar, payment written, not committed |
| The hotel database commits | R901 committed: everybody can see it | still not committed |
| The app dies before the second COMMIT | R901 Confirmed | the transaction is rolled back: no payment, Omar still has 500.00 |

A booking with no payment. Nothing anywhere records that the two belonged together, so nothing will
ever finish the second half. The only repair is by hand - `DELETE FROM reservations WHERE id = 'R901'` -
and only if somebody notices.

## Promises first (Step 2)

The same booking, R902, with `PREPARE TRANSACTION` instead of `COMMIT`.

| Moment | Hotel database | Payments database |
|--------|----------------|-------------------|
| Both prepared | booking-R902: nobody can see it | payment-R902: Omar still shows 500.00 |
| Both psql sessions closed | still prepared | still prepared |
| Decision written | decisions: R902 commit | - |
| COMMIT PREPARED on both | R902 Confirmed | 120.00 taken, Omar has 380.00 |

The promises outlived the sessions that made them. Whoever comes back - you, or a restarted
coordinator - can finish the job, because each side is still holding its half.

## The app dies between the phases (Step 5)

The app was started with `HOTEL_CRASH_BETWEEN_PHASES=1`. Maya booked R7 for 12-14 November (R212).
Phase one ran, the decision `R212 commit` was written, and the app stopped before either database
was told. Maya's curl got no answer (`000`, connection ended): she did not know if she had a room.

| What was left | Hotel database | Payments database |
|---------------|----------------|-------------------|
| Promise | `booking-R212` in `pg_prepared_xacts` | `payment-R212` in `pg_prepared_xacts` |
| Decision | `decisions`: R212 commit | - |
| Visible | nothing: R212 not in `reservations` | Maya still 500.00 (240 neither taken nor free) |

**Who waited, and on what.** The app was started again normally and Omar booked R7 for 13-15 November.
The 13th is one of Maya's nights, so his INSERT waited. `pg_stat_activity` showed it with
`wait_event_type = Lock`, `wait_event = transactionid` and `pg_blocking_pids = {0}`: blocked by no
process at all, only by a promise. There is no timeout on that wait; it ends when somebody finishes
the promise.

**The locks nobody holds.** `pg_locks WHERE pid IS NULL`: on the hotel database six (reservations,
its indexes including `reservations_no_overlap`, `reservation_ids`, and a transactionid); on the
payments database four (accounts, accounts_pkey, payments, a transactionid). A promise holds them
with no session behind it.

**How it was finished.** Read the decisions table: R212 says `commit`, so both are committed, never
the other way round (an abort row, or no row, would mean `ROLLBACK PREPARED` on both):

```
COMMIT PREPARED 'booking-R212';   -- hotel
COMMIT PREPARED 'payment-R212';   -- payments
```

Half a second after the hotel database was told, Omar's request answered 409 Unavailable. R7 is
Maya's, she has 260.00 (the 240 was taken), Omar still has 500.00, and `pg_prepared_xacts` is empty
on both.
