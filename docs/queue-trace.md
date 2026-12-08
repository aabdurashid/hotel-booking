# The confirmation email, taken out of the request

## What the email was costing the guest

The app was started with `HOTEL_EMAIL_SECONDS=1`, so the simulated email sender is as
slow as a real mail server. `tools/burst.js` then sent 30 bookings, one after another,
for R7 and R8, one night each, 1 to 15 December:

```
Sending 30 bookings, one after another...

Accepted: 30
Rejected: 0
Slowest booking: 1095 ms
Total: 30.9 s

GET /stats
{"searches":0,"databaseQueries":60,"cacheHits":0,"cacheMisses":0}
```

Thirty seconds to do about thirty milliseconds of work. Every guest waited a full
second for a room that was already theirs: the room belongs to the guest from the
moment the reservation is committed, and nothing the email does can change that.
The email is sent inside the request (`await this.notifications.sendConfirmation(...)`
in `BookingService.reserve`), so the request stops until the mail server answers.

## With a queue in front of the sender

`QueuedNotificationSender` (`src/notifications/internal/queued.js`) keeps the same
sender contract, so `BookingService` could not tell the difference. `reserve` now hands
the confirmation to the queue and carries on; a background worker sends it afterwards.

The same one-second sender (`HOTEL_EMAIL_SECONDS=1`), the same booking, one
`POST /reservations` for R7, 1-2 December:

```
HTTP 201 in 0.042997s
```

43 ms instead of about a second, almost all of it HTTP and the database. The email has
not been sent yet: it is on the queue and the worker will send it.
