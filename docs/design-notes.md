# PO3 design notes

## 1. Why design before code 

Low-level design dasturda qanday classlar kerakligini, har bir class qanday ma'lumotlarni saqlashini, qanday metodlarga ega bo‘lishini va classlar bir-biri bilan qanday aloqa qilishini belgilaydi. Bu dasturchilarga kod yozishdan oldin dasturni rejalashtirish, bir xil kodni takrorlamaslik va dasturni tushunarli hamda boshqarish oson bo‘lishiga yordam beradi.


## 2. Use Case Diagram

Use Case Diagram dasturdan kimlar foydalanishini va ular qanday vazifalarni bajarishini ko‘rsatadi.
Bizning Hotel Booking System loyihamizda ikkita actor mavjud:
- Guest — mehmon.
- Receptionist — mehmonxona qabulxonasi xodimi.

Ular quyidagi to‘rtta vazifani bajarishlari mumkin:
1. Search free rooms — bo‘sh xonalarni qidirish.
2. Book a room — xonani band qilish.
3. View a booking — bron ma’lumotlarini ko‘rish.
4. Cancel a booking — bronni bekor qilish.

Diagrammada Hotel booking app katta to‘rtburchak bilan ko‘rsatiladi. Actorlar ushbu to‘rtburchak tashqarisida, foydalanish holatlari esa uning ichida joylashadi.
Har bir actor to‘rtta vazifa bilan oddiy chiziqlar orqali bog‘lanadi. Jami 8 ta bog‘lanish mavjud.

### Bron qilish jarayoniga misol
1. Mehmon 12–14 noyabr sanalarini kiritadi.
2. Dastur bo‘sh xonalarni ko‘rsatadi.
3. Mehmon R7 xonasini tanlaydi.
4. Dastur xonaning band emasligini tekshiradi.
5. Bron muvaffaqiyatli bo‘lsa, R101 ID raqami yaratiladi.
6. Mehmon bron muvaffaqiyatli yaratilganini ko‘radi.

### Telefon orqali bron qilish
Agar Nora mehmonxonaga telefon qilib xona band qilmoqchi bo‘lsa, dasturdan foydalanayotgan actor Receptionist hisoblanadi. Nora esa bron ma’lumotlarida Guest sifatida saqlanadi.


## 3. Where the methods live  (class diagram)

- `Cancel()` metodi `Reservation` classida joylashadi, chunki bronning holatini o‘zgartirish aynan shu classning vazifasidir.
- `HasOverlap(room, stay)` metodi `ReservationStore` classida joylashadi, chunki u barcha bronlarni tekshirib, sanalar ustma-ust kelishini aniqlashi kerak.
- `Overlaps(other)` metodi `DateRange` classida joylashadi, chunki u ikkita sana oralig‘ini taqqoslaydi.
- `Reserve(guest, room, stay)` metodi `BookingService` classida joylashadi, chunki bron qilish jarayonidagi tekshirish, saqlash va tasdiqlash ishlarini ketma-ket boshqaradi.


## Activity traces (activity diagram)

### 1. Omar — R7, 13–15 noyabr
Maya R7 xonasini 12–14 noyabrga band qilgan. Omar R7 xonasini 13–15 noyabrga band qilmoqchi.
- Birinchi qaror: CheckOut CheckIn sanasidan keyinmi? Yes (15 > 13).
- Ikkinchi qaror: Tasdiqlangan bron bilan umumiy tun bormi? Yes (13-noyabr kechasi umumiy).
- Natija: Unavailable. Bron saqlanmaydi.

### 2. Nora — R7, 14–16 noyabr
Maya R7 xonasini 12–14 noyabrga band qilgan. Nora R7 xonasini 14–16 noyabrga band qilmoqchi.
- Birinchi qaror: CheckOut CheckIn sanasidan keyinmi? Yes (16 > 14).
- Ikkinchi qaror: Tasdiqlangan bron bilan umumiy tun bormi? No (umumiy tun yo‘q, chunki Maya 14-noyabrda chiqadi).
- Natija: Accepted. Bron saqlanadi va Confirmed holatiga o‘tadi.

### 3. Omar — R8, 15–15 noyabr
Omar R8 xonasini 15–15 noyabr sanalariga band qilmoqchi.
- Birinchi qaror: CheckOut CheckIn sanasidan keyinmi? No (15 = 15).
- Ikkinchi qaror: Tekshirilmaydi, chunki birinchi shart bajarilmadi.
- Natija: InvalidDates. Bron saqlanmaydi.


## Prediction

Nora R7 xonasini 14–16 noyabr sanalariga band qilmoqchi.
Maya R7 xonasini 12–14 noyabr sanalariga band qilgan. Maya 14-noyabr kuni chiqadi, Nora esa aynan shu kuni keladi.
Check-out sanasi hisobga kiritilmagani sababli bu ikki bron bir-biriga to‘qnash kelmaydi.
Kutilayotgan natija: Accepted R102.


## The race

### Prediction

Maya va Omar R7 xonasini 12–14 noyabr kunlariga deyarli bir vaqtda band qilishga harakat qiladi.
Mening taxminimcha, R7 xonasida **2 ta Confirmed reservation** paydo bo‘ladi. Chunki ikkala so‘rov ham bronlarni saqlashdan oldin xonaning bo‘shligini tekshiradi.

### What happened?

Maya va Omar so‘rovlari ikkalasi ham xonani bo‘sh deb topdi va natijada R7 uchun ikkita Confirmed bron yaratildi.
Muammo `Reserve` metodidagi `hasOverlap()` tekshiruvi bilan `save()` chaqiruvi orasida yuzaga keladi, chunki shu vaqt oralig‘ida boshqa so‘rov ham bajarilishi mumkin.



# P04 design notes

## Refactoring
Refactoring — dastur qanday ishlashini o‘zgartirmasdan, uning ichki kod tuzilishini yaxshilashdir. Ya'ni kodni tartibliroq va tushunarliroq qilamiz, lekin foydalanuvchi oladigan natija o‘zgarmasligi kerak.

### Must stay the same:
1. Tests: Step 2 da yoziladigan 6 ta test refactoringdan keyin ham muvaffaqiyatli o'tishi kerak.
2. Demo output: P03 dasturidagi 9 ta natija o‘zgarmasligi kerak.
3. Race demo: Race Condition saqlanib qoladi va `Double booking!` xabari chiqishda davom etadi. Uni tuzatish P09 bosqichida amalga oshiriladi.


## What our code breaks

- BookingService aynan `ReservationStore` class'ini talab qiladi (D — Dependency Inversion). P07 da PostgreSQL bazasiga o'tmoqchi bo'lsak, `BookingService` kodini ham o'zgartirishimizga to'g'ri keladi.
- BookingService aynan `EmailSender` class'iga bog'langan (D va O — Dependency Inversion va Open/Closed). Kelajakda SMS xabarnoma qo'shmoqchi bo'lsak, yangi sender bilan ishlashi uchun `BookingService` kodini o'zgartirishimiz kerak bo'ladi.


## Proof

- **Tests:** All 6 tests passed (6 passed, 0 failed).
- **Demo:** The output is exactly the same as in P03.
- **Race:** The race condition still causes double-booking, as expected. Both bookings are accepted and `Double booking!` is displayed.



# P06 design notes

## Before
- Tests: 8 passing.
- Demo: All nine output lines match the expected output.
- Race: Double booking reproduced; both requests were accepted.


## Modules

| Module | Public contract | Internal code |
|---|---|---|
| Rooms | Room, room catalog promise | InMemoryRoomCatalog |
| Reservations | BookingService, BookingResult, Reservation, DateRange, Guest, ReservationStatus, store promise | InMemoryReservationStore |
| Payments | PaymentStatus, payment service promise | SimulatedPaymentService |
| Notifications | Confirmation, notification sender promise | EmailNotificationSender, SmsNotificationSender |


## Step 4 — Module migration

- Moved Rooms into `src/rooms/`.
- Moved Notifications into `src/notifications/`.
- Moved Reservations into `src/reservations/`.
- Added Payments module in `src/payments/`.
- Updated imports in `main.js` and tests.
- Removed old files after migration.
- All 8 tests pass.
- Demo and race commands run successfully.


## Arxitektura qoidalari

1. Reservations boshqa modullarning faqat public contractlaridan foydalanadi. Ularning internal kodlarini import qilmaydi.
2. Rooms boshqa hech qanday modulga bog‘liq bo‘lmaydi.
3. Payments va Notifications modullari Reservations moduliga bog‘liq bo‘lmaydi.

- Uchta avtomatik arxitektura testi qo‘shildi.
- Barcha 11 ta test muvaffaqiyatli o‘tdi.


## Ataylab buzilgan arxitektura qoidasi
1-qoida buzildi: Reservations modulidan Notifications modulining internal kodiga murojaat qilindi. Test xabarida `booking.js` fayli va `EmailNotificationSender` importi ko‘rsatildi. Import o‘chirildi va barcha 11 ta test yana muvaffaqiyatli o'tdi.

## After

- Tests: 8 original tests and 3 architecture tests pass (11 total).
- Demo: All nine output lines match the original output.
- Race: Double booking is still reproduced; both requests are accepted.



# P07 design notes

## API decisions

1. **Room ordering:** Xonalar raqami text tartibida saralanadi. Masalan, R10 R7 dan oldin keladi. `after` ham shu tartibda ishlaydi.

2. **Error identification:** Client xatoni aniqlash uchun `title` qiymatidan foydalanadi. `detail` esa foydalanuvchiga tushunarli izoh beradi va o‘zgarishi mumkin.

3. **Room type:** Room type oldindan belgilangan fixed list emas. U `rooms` jadvalidan olinadi, masalan Standard yoki Deluxe.


## API tests
- GET availability → 200, R7 va R8 qaytadi.
- POST reservation: Maya uchun 201, Omar uchun 409 Unavailable.
- POST invalid dates → 400 InvalidDates.
- DELETE reservation: birinchi urinish 204, ikkinchisi 404 NotFound.


## After

- All checks passed: 15 tests, demo, race and API.
- Seven API requests passed with expected HTTP responses.
- Restart check passed: PostgreSQL preserved reservation data.



# P08 design notes

## Cache rule
Booking never reads the cache.

## After

- All 17 tests pass; demo and race checks completed.
- No-cache: 1.44 ms average, 2.26 ms p95, 2,000 database queries.
  With cache: 0.99 ms average, 1.33 ms p95, 2 database queries.
- The stale result was reproduced: R7 remained visible after booking.
  Version-based invalidation fixed it; the next search returned only R8.

# P09 design notes


## After

- 19 tests pass (17 old + 2 concurrency tests); `node main.js --race` prints "Only one guest has R7."
- Race tool, two instances: one 201, one 409, one confirmed reservation. A direct INSERT in psql is refused by `reservations_no_overlap`.
- Four repairs compared in `docs/interleaving.md`; the decision is in `docs/adr-003-booking-concurrency.md`.


# P10 design notes

## Choosing a concurrency model for the confirmation email

- **Actor (one mailbox per room):** not chosen, because a room's bookings would be serialised too, which moves the booking rule out of the database that ADR-003 just chose to protect it.
- **Reactive pipeline:** not chosen, because there is only one stage, and the library and operators are a lot to take on for one email.
- **Fork-join:** not chosen, because the email is not part of the booking and nobody waits for it, so there is nothing to split and join.
- **Structured concurrency:** not chosen, because it guarantees work cannot outlive its scope, and the point here is that the email outlives the request.
- **Software transactional memory:** not chosen, because there is no shared state to compose; the queue is the only shared thing and it is already safe.
- **Kept: a bounded in-memory queue with one worker and counted rejections:** it is the simplest thing that has a limit, and for one fire-and-forget stage that is the right size of design.
- **What it still cannot do:** survive the process dying, because a killed process loses the queue and nothing records what was lost (P17, the transactional outbox).

## After

- 22 tests pass (19 + 3 queue tests).
- With a one-second sender a booking answers in 43 ms; burst of 30: all accepted, 11 confirmations queued and 19 refused and counted, accepted = completed after the worker caught up.
- Four notification counters on GET /stats (openapi 1.2.0); the queue is drained on SIGINT/SIGTERM.
- Measurements in `docs/queue-trace.md`; the decision is in `docs/adr-004-notification-concurrency.md`.


# P11 design notes

- Step 1 test: the same Idempotency-Key is sent twice with the same booking; it asserts both answers are 201 with identical bodies and exactly one reservation. Today the retry gets 409 Unavailable, because P09's rule sees R7 already taken by Maya's own first attempt.

- Step 4: a duplicate-key error (SQLSTATE 23505) on `idempotency_keys` no longer means a failure: it means "this request has been seen before". The store rolls back to its savepoint, reads the reservation id stored under the key, and the endpoint answers 201 with it instead of booking again.

- Step 5: the hash of the request is stored with the key. A repeat with the same key and the same hash is a retry (answer the stored booking); the same key with a different hash is a client bug, answered 422 IdempotencyKeyReused rather than guessed at.

- Step 6: `src/api-retry.js` retries with exponential backoff (100 ms doubling to a 3200 ms cap), full jitter (a random wait between 0 and the ceiling) and a deadline measured on a monotonic clock, so attempts count as well as waits. It rethrows the last failure at the deadline. Retry only what may succeed next time (timeout, connection failure, 503), never a 400 or 422.

## After

- 26 tests pass (22 + 4: same key twice, reused key 422, two different keys, retry helper deadline).
- A retry with the same Idempotency-Key gets the first booking back (201, same id) and books nothing; a reused key gets 422; no header behaves as in P10.
- Decision in `docs/adr-005-idempotent-booking.md`; openapi is 1.3.0.


# P12 design notes

- Step 3: the refresh said 404 although the booking existed because the booking page reads the replica, and the replica had not replayed the INSERT yet (its replay was paused). It answered truthfully about the rows it had; nothing is broken, it is behind. The 201 came from the primary, the 404 from the replica (Hotel-Read-From: replica).

- Step 4: a booking (201) or a cancel (204) sets the cookie `hotel-wrote-at` (the time she wrote, Max-Age 5 s). For those 5 seconds her reads - the booking page and a search that misses the cache - go to the primary; a request with no cookie, or an older one, goes to the replica. The window is about fifty times the worst lag measured in `docs/replica-lag.md` (about 100 ms). The promise belongs to the device that has the cookie.

- After: the replica streams (`streaming | async`), a guest sees her own booking for 5 s from the primary, everybody else reads the replica, a stopped replica falls back to the primary and bookings carry on, and the primary does not wait for the replica. 30 tests pass. Decision in `docs/adr-006-read-replica.md`; measurements and the two experiments in `docs/replica-lag.md`; openapi is 1.4.0.


# P12b design notes

- Step 3: a booking takes 120 EUR a night in the payments database (402 DepositDeclined if the account cannot pay), then the app commits both databases with a two-phase commit: PREPARE on both, the decision written in `decisions`, COMMIT PREPARED on both (`src/api-commit.js`, `main.js`). A payments database that does not answer gives 503 NotBooked in about 12 ms when stopped, and nothing is booked. A cancel or a retry answered from its key commits the hotel database alone. 34 tests pass; openapi is 1.5.0.

- Step 4: two-phase commit took about 7-8 ms against about 4 ms one after the other (3.3-3.9 ms more) on this laptop; see `docs/two-phase-cost.md`.

- Step 5: the app killed between the phases left booking-R212 and payment-R212 prepared with the decision commit written; a guest who wanted a shared night waited on a lock no process holds (blocked by {0}) until both were finished with COMMIT PREPARED by hand. Trace in `docs/two-databases.md`.

- After: a booking takes its deposit and commits on both databases or on neither; 402 for a declined deposit, 503 for a stopped payments database; nothing left prepared; 34 tests pass; openapi 1.5.0. Decision in `docs/adr-007-two-phase-commit.md`.


# P12c design notes

- Step 2: the confirmation is a row in the booking's own transaction (`outbox`), carried by a relay (publish first, mark second) through a Redis stream to an email service that records every note id it handled. A failed note now fails the booking (P10's notificationFailed rule is gone). 37 tests pass.

- Step 3-5 (code, tests only so far): the booking is a saga (hold, charge, confirm) on a card company, with recovery at start, and the special request carries a version vector (48 tests). If the hotel could keep its own money, I would move the booking and its deposit back inside one database: the saga, its in-tray, the Pending state and the refund would all disappear, and one COMMIT would do.

- Step 3-5 verified live (see saga-trace.md, clash-report.md): 48 tests pass, openapi 1.6.0.
