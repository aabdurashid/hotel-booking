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
