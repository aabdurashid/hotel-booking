
# ADR-001: Hotel Booking loyihasini Modular Monolith sifatida qurish

**Holati:** Qabul qilingan, 25-oktabr 2026

## Kontekst

Loyihani bitta kichik jamoa ishlab chiqadi va ishga tushiradi. Mehmonxona tizimida to‘rtta biznes yo‘nalishi mavjud: Rooms, Reservations, Payments va Notifications.

Eng muhim talablar:
- S2: Bir xonani bir vaqtning o‘zida ikki marta band qilishning oldini olish.
- S3: Xabar yuborishda xatolik yuz bersa ham, booking saqlanib qolishi.

Hozircha hech bir modulni alohida ishga tushirish yoki kengaytirish zarurati yo‘q.

## Qaror

Bitta application ichida to‘rtta modul tashkil qilinadi.

Har bir modul o‘zining public contract va internal kodlariga ega bo‘ladi.

Booking qoidalari Reservations moduliga tegishli bo‘ladi.

Architecture testlar modullarning boshqa modullardagi internal kodlardan foydalanishini taqiqlaydi.

## Ko‘rib chiqilgan alternativalar

Payments va Notifications modullarini alohida servislar sifatida yaratish.

Afzalliklari:
- Mustaqil deployment.
- Mustaqil scaling.

Kamchiliklari:
- Network xatoliklari.
- Retry mexanizmlariga ehtiyoj.
- Ko‘proq deployment va monitoring ishlari.

## Oqibatlar

Afzalliklari:
- Bitta build va bitta deployment.
- Modullar orasida oddiy local method calls.
- S2 qoidasi bitta joyda tekshiriladi.

Kamchiliklari:
- Barcha modullar birgalikda release qilinadi.
- Arxitektura chegaralari testlar ishga tushirilgandagina nazorat qilinadi.

## Qayta ko‘rib chiqish sharti

Agar biror modul mustaqil release yoki scaling talab qilsa, bu qaror haqiqiy ehtiyoj va o‘lchovlar asosida qayta ko‘rib chiqiladi.
