# The booking as a saga

## Step 3: hold, charge, confirm

| Booking | What happened | saga_runs | Card company |
|---|---|---|---|
| R217, Maya, R7 | 201 | done, Booked | c-R217 charge 240.00 |
| R218, Ali, R7 | 402: 100 on his card | compensated, DepositDeclined | c-R218 declined 0.00 |

Ali's reservation is Cancelled, written in the same transaction as the decision - the room did not wait.
Maya's balance is 260.00, Ali's still 100.00.

## Step 4: a later step refused

- Nora booked R8, 16-18 November, with `HOTEL_CRASH_AFTER_CHARGE=1`. The card company took 240 under
  c-R219 and the app died: no answer to Nora (curl got nothing), the run at `room_reserved`, R219 Pending.
- While the app was down, R219 held R8: an overlapping booking typed in psql (R8, 17-19 November) was
  refused by `reservations_no_overlap`.
- R8 out of service, Nora's card closed, app started: "Recovery: R219 was room_reserved, now stuck."
  The charge was asked again under c-R219 and answered from the card company's record - still one charge
  row. R219 was Cancelled; the refund r-R219 was refused because the card is closed.
- The in-tray (`SELECT ... FROM saga_runs WHERE state NOT IN ('done', 'compensated')`) lists R219 with the
  note "refund r-R219 refused: the card is closed". Nora is owed 240 (she has 260.00), and a person has to
  pay it some other way: nothing automatic will.
- The same crash with an open card (Maya, R220): "Recovery: R220 was room_reserved, now compensated." The
  card company holds c-R220 charge 240.00 and r-R220 refund 240.00; Maya is back at 260.00 after her
  earlier 240 for R217 (500 - 240).
