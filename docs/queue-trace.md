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

## Why an unbounded queue is not the answer

`GET /stats` now publishes the queue's four counters (accepted, rejected, completed,
queued). The app was started with `HOTEL_EMAIL_SECONDS=1 HOTEL_QUEUE_CAPACITY=10000`, a
queue big enough that nothing is ever refused, and the same burst was sent:

```
Sending 30 bookings, one after another...

Accepted: 30
Rejected: 0
Slowest booking: 94 ms
Total: 0.5 s

GET /stats
{"searches":0,"databaseQueries":60,"cacheHits":0,"cacheMisses":0,"notificationsAccepted":30,"notificationsRejected":0,"notificationsCompleted":0,"notificationsQueued":29}
```

- `Accepted: 30`, `Total: 0.5 s`: every guest was answered at once. The queue did what it was built for.
- `notificationsQueued: 29`: twenty-nine emails are sitting in memory, waiting for a worker that sends one a second.
- `notificationsRejected: 0`: nothing refused them, and nothing would have refused thirty thousand either.

An unbounded queue does not remove the problem of a slow consumer, it hides it. It grows
until the process runs out of memory, and then the bookings go down together with the
emails: a mail server problem becomes a booking outage.

**What would have happened with a burst of thirty thousand?** Thirty thousand confirmations
would sit in memory, one more every time a guest booked, with a worker finishing one a
second (over eight hours of work). The process would keep growing until it ran out of
memory and died, taking every booking down with it.

## With a bound, and counted rejections

The same burst, against the default bound (`HOTEL_QUEUE_CAPACITY` = 10), app started with
`HOTEL_EMAIL_SECONDS=1`:

```
Sending 30 bookings, one after another...

Accepted: 30
Rejected: 0
Slowest booking: 87 ms
Total: 0.4 s

GET /stats
{"searches":0,"databaseQueries":60,"cacheHits":0,"cacheMisses":0,"notificationsAccepted":11,"notificationsRejected":19,"notificationsCompleted":0,"notificationsQueued":10}
```

And once the worker had caught up (about eleven seconds later):

```
{"searches":0,"databaseQueries":60,"cacheHits":0,"cacheMisses":0,"notificationsAccepted":11,"notificationsRejected":19,"notificationsCompleted":11,"notificationsQueued":0}
```

Every booking was accepted: all 30 guests have their rooms. 19 confirmation emails were
refused on purpose because the queue was full. `accepted + rejected` is 30, `queued` never
went above 10, and after the catch-up `accepted = completed` (11) with `queued = 0`.

Three things are always true, whatever the exact split: `queued` never goes above the bound;
every booking succeeds (a refused email is not a refused room); and
`accepted = completed + queued + whatever is in flight`.

**What a refused confirmation is:** not a failed booking (the R6 rule from P04 again), but
not free either: 19 guests have a reservation nobody told them about. It is acceptable only
because it is counted and visible.

**What does `rejected` being above zero in normal running tell you?** That the bound, the
worker count or the sender is wrong. Normally it should be zero, and `queued` tells you which.

Three tests keep this true (22 green): a booking does not wait for a slow confirmation, a
burst larger than the bound is refused and counted, and a drained shutdown finishes
everything it accepted.

## What stopping the app does

The queue is in memory, so what happens to what is in it when the app stops is a decision,
and the default is to lose it. `main.js` now listens for `SIGINT` and `SIGTERM` and calls
`notifications.close({ drain: true })` before the process exits. `close` empties the queue
first, then stops the worker.

Measured with the same queued sender (10 confirmations accepted, a 0.2 s sender, stopped
after about 0.7 s so 3 were sent), once with the drain and once without:

```
--- polite shutdown (drain)
Stopping the app with 10 confirmations accepted and 3 sent so far...

Draining the notification queue: 6 to go
Notification worker stopped.

accepted=10  completed=10  queued=0
Nobody was owed an email.

--- without the drain
Stopping the app with 10 confirmations accepted and 3 sent so far...

(no drain) Notification worker stopped.

accepted=10  completed=4  queued=6
accepted == completed + queued: true
```

(6 to go and not 7: the worker had one more job in flight, which finished and counted as
completed.)

Look at the second one again: `accepted == completed + queued` is still **true**. Nothing is
lost yet; those six confirmations are still on the queue, honestly counted as queued. They are
lost a moment later, when the process exits and the queue goes with it, and at that moment no
counter changes, no log line is written and nothing anywhere remembers that six guests were
owed an email. That is why the drain exists, and why it is not enough: it makes a polite
shutdown lose nothing, and does nothing at all for `kill -9`.

## What this design still loses

| Case | What happens |
|---|---|
| Ctrl+C, or a normal deploy | The queue is drained. Nobody is owed an email. |
| `kill -9`, a crashed container, a power cut | Everything queued is gone. No counter changes and nothing is logged. |
| A send that throws | The confirmation stays counted as accepted but never completed, so `accepted` stops equalling `completed + queued`. That is the only signal. |

A killed process costs every confirmation that was still waiting: those guests have a room
and will never be told. The honest fix is to write the job into the database in the same
transaction as the booking, so the two are saved or lost together. That is the
**transactional outbox**, and P17 builds it.
