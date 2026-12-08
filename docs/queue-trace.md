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
