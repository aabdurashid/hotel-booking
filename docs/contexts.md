# Hotel contexts

## Words

| Word | Meaning here | Name in our code |
|---|---|---|
| Stay | Mehmonning mehmonxonaga kirish va chiqish sanalari oralig‘i. Masalan, 12–14 November ikki kechani anglatadi. | DateRange |
| Reservation | Mehmon, xona, yashash muddati va bron holatini birlashtiruvchi yozuv. Masalan, R101. | Reservation |
| Confirmed | Xona shu mehmon uchun belgilangan sanalarda band qilinganini bildiradi. | ReservationStatus.Confirmed |
| Guest | Mehmonxonada yashash uchun xona bron qiladigan shaxs. | Guest |
| Room | Mehmon joylashadigan xona. Masalan, 101-xona. | Room |
| Room type | Xonaning turi. Masalan, Single, Double yoki Suite. | Room.Type |
| Nightly price | Xonada bir kecha yashash uchun to‘lanadigan narx. | not in code yet |
| Out of service | Ta'mirlash yoki boshqa sabab tufayli vaqtincha foydalanib bo‘lmaydigan xona. | not in code yet |
| Cancelled | Mehmonning bron buyurtmasi bekor qilinganini bildiradi. | ReservationStatus.Cancelled |
| Book | Mehmon uchun ma'lum xona va sanalarga bron yaratish jarayoni. | BookingService.Reserve |
| Cancel | Mavjud bronni uning ID raqami orqali bekor qilish jarayoni. | BookingService.Cancel |
| Free rooms | Tanlangan sanalar oralig‘ida band bo‘lmagan xonalar. | BookingService.FindFreeRooms |
| Deposit | Mehmon bron qilayotganda umumiy yashash narxining 30 foizini oldindan to‘laydi. | not in code yet |
| Paid | To‘lov muvaffaqiyatli amalga oshirilganini bildiradi. | not in code yet |
| Declined | To‘lov rad etilganini bildiradi. | not in code yet |
| Confirmation message | Bron muvaffaqiyatli yaratilgandan keyin mehmonga yuboriladigan tasdiqlash xabari. | EmailSender.SendConfirmation |
| Sent | Tasdiqlash xabari muvaffaqiyatli yuborilganini bildiradi. | not in code yet |
| Failed | Xabar yuborish jarayoni muvaffaqiyatsiz tugaganini bildiradi. | not in code yet |



## Rooms

Job: Mehmonxona sotadigan xonalar haqida ma'lumot saqlaydi.

| Word | Meaning here |
|---|---|
| Room | Mehmonxonadagi xona, uning xona raqami orqali aniqlanadi. |
| Room type | Xonaning turi, masalan, Single, Double yoki Suite. |
| Nightly price | Mehmonning bir kecha uchun to‘laydigan xona narxi. |
| Out of service | Ta'mirlash yoki boshqa sabab tufayli vaqtincha foydalanib bo‘lmaydigan xona. |
Rules this context owns:
- Card 4: A room that is out of service is not offered to guests.
- Card 5: The nightly price depends on the room type.

Needs from other contexts: nothing.
Tells other contexts: room numbers and room types (Reservations).

## Reservations

Job: Mehmonlarga ma'lum sanalar uchun xona ajratish yoki ajratmaslikni hal qiladi va barcha bronlarni saqlaydi.

| Word | Meaning here |
|---|---|
| Stay | Mehmonning check-in va check-out sanalari oralig‘i. Masalan, 12–14 noyabr — 12 va 13-noyabr kechalari. |
| Reservation | Mehmon, xona raqami, yashash muddati va bron holatini birlashtiruvchi yozuv. Masalan, R101 ID raqamli bron. |
| Confirmed | Xona belgilangan sanalarda ushbu mehmon uchun band qilinganini bildiradi. |
| Cancelled | Bron bekor qilinganini va sanalar yana bo‘shaganini bildiradi. |
| Guest | Mehmonxonada yashash va xona bron qilishni xohlaydigan shaxs. |
| Book | Mehmon, xona va yashash muddatini ko‘rsatib yangi bron yaratish jarayoni. |
| Cancel | Mavjud bronni uning ID raqami orqali bekor qilish jarayoni. |
| Free rooms | Tanlangan sanalar oralig‘ida bron qilinmagan bo‘sh xonalar. |
Rules this context owns:
- Card 1: A room never has two Confirmed reservations that share a night.
- Card 2: Check-out must be after check-in.
- Card 3: Cancelling a reservation frees its nights for new bookings.

Needs from other contexts: room list from Rooms; deposit result from Payments.
Tells other contexts: ReservationConfirmed event to Notifications.

## Payments

Job: Depozit to‘lovlarini qabul qiladi va ularning to‘langan yoki to‘lanmaganligini qayd etadi.

| Word | Meaning here |
|---|---|
| Deposit | Mehmon bron qilayotganda yashash umumiy narxining 30 foizini oldindan to‘laydi. |
| Paid | Depozit to‘lovi muvaffaqiyatli amalga oshirilganini bildiradi. |
| Declined | Depozit to‘lovi rad etilganini bildiradi. |
Rules this context owns:
- Card 6: The deposit is 30% of the stay's price.
- Card 7: Only a Paid deposit can be refunded.

Needs from other contexts: nothing.
Tells other contexts: deposit payment result (Paid or Declined) to Reservations.

## Notifications

Job: Mehmonlarga sodir bo‘lgan voqealar haqida email yoki SMS orqali xabar beradi.

| Word | Meaning here |
|---|---|
| Confirmation message | Bron muvaffaqiyatli amalga oshganini tasdiqlash uchun mehmonga yuboriladigan xabar. |
| Sent | Tasdiqlash xabari muvaffaqiyatli yuborilganini bildiradi. |
| Failed | Xabarni yuborish muvaffaqiyatsiz yakunlanganini bildiradi. |
Rules this context owns:
- Card 8: A failed message is recorded as Failed and never changes the reservation.

Needs from other contexts: ReservationConfirmed event from Reservations.
Tells other contexts: nothing.


## Same word, different meaning

| Word | Rooms | Reservations | Payments | Notifications |
|---|---|---|---|---|
| Status | In service / out of service | Confirmed / Cancelled | Paid / Declined | Sent / Failed |
| Room | R8 xonasining turi Deluxe, narxi va foydalanish holati | Reservation ichida faqat R8 xona raqami | Ishlatilmaydi | Xabar matnida: "Room R8" |
| Cancel | Xonani bron qilish uchun mavjud xonalar ro‘yxatidan chiqarish | Mavjud bronni bekor qilish | Depozit pulini qaytarish | Ishlatilmaydi |

Agar barcha contextlar bitta umumiy Status maydonidan foydalansa, Notifications xabar yuborishda Failed holatini yozib, Reservation statusini o‘zgartirib yuborishi mumkin. Natijada Maya o‘z xonasidan ayriladi va R6 qoidasi buziladi.


## Rule owners

| Card | Rule | Owner | Why this owner |
|---|---|---|---|
| 1 | A room never has two Confirmed reservations that share a night. | Reservations | It keeps every reservation of the room, so it can check them all together. |
| 2 | Check-out must be after check-in. | Reservations | It keeps the Stay dates and validates them. |
| 3 | Cancelling a reservation frees its nights for new bookings. | Reservations | It manages reservations and their cancellation. |
| 4 | A room that is out of service is not offered to guests. | Rooms | It keeps each room's availability and service status. |
| 5 | The nightly price depends on the room type. | Rooms | It keeps room types and their nightly prices. |
| 6 | The deposit is 30% of the stay's price. | Payments | Money rules belong to Payments; it asks Rooms for the nightly price. |
| 7 | Only a Paid deposit can be refunded. | Payments | It keeps deposit amounts and payment statuses. |
| 8 | A failed message is recorded as Failed and never changes the reservation. | Notifications | It keeps message delivery status separately from reservations. |


## Between contexts

### Reservations → Notifications: ReservationConfirmed (event)

Sent when: a reservation is saved as Confirmed.

Fields:
- reservationId: R101
- guestEmail: maya@example.com
- roomNumber: R7
- checkIn: 2026-11-12
- checkOut: 2026-11-14

Reservations does not wait for an answer. A failed message never changes R101 (rule R6).

Never crosses: Reservations’ list of reservations. Notifications never reads it.

### Reservations → Rooms: which rooms exist? (question)

Sent when: Reservations needs to find available rooms for a guest's requested stay.

What Reservations sends:
- checkIn: 2026-11-12
- checkOut: 2026-11-14

The answer and its fields:
- roomNumber: R7
- roomType: Standard
- roomNumber: R8
- roomType: Deluxe

Never crosses: Reservations' list of guests and reservations. Rooms never reads it.

### Reservations → Payments: take a deposit (question, from P17)

Sent when: Reservations needs to collect a deposit for a new reservation.

What Reservations sends:
- reservationId: R101
- amount: 300000

The answer:
- status: Paid or Declined

Never crosses: Reservations' guest details and room availability. Payments never reads them directly.