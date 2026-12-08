# Outbox trace

## Step 1

The P12b app was started with `HOTEL_EMAIL_SECONDS=10` and Maya booked R7 for 12-14 November (R214),
then the app was killed with `Stop-Process -Force` inside the ten seconds.

- `/stats` before the kill: `notificationsAccepted 1, notificationsCompleted 0`. After the restart:
  `0` everywhere.
- The databases hold the booking and the money: R214 Confirmed in the hotel database, Maya at 260.00
  in the payments database (the booking page answers 200).
- What still knows that an email is owed: nothing. The note was only in P10's queue, a list in the
  app's memory, and died with the process. The booking is there; the email is owed by nobody.

## Step 2: the outbox

- With the broker stopped, Maya's booking still answered 201 (R215). Note 9001 waited in the outbox
  (`sent = f`, `emails` empty) and the app said once for each loop that the broker did not answer. When
  the broker came back, the relay published the note and marked it sent, and one email was sent:
  "Email for R215 sent (note 9001)".
- With `HOTEL_CRASH_BEFORE_MARK=1` the app stopped after publishing note 9002 (Nora, R216) and before
  marking it (`sent = f`). After the restart the relay published 9002 again: the stream has it twice
  (`XLEN notes` is 3, `XPENDING` 0). The email service sent one email and skipped the second copy:
  "Note 9002 again: already handled, no second email."
- Publish first, then mark: a crash can repeat a note, never lose it. The email service's table of
  handled notes (`emails`) is what makes the repeat harmless.
