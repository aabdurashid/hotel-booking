# ADR-002: Redis'da bo‘sh xonalar qidiruvini cache qilish

Status: Accepted, 8 December 2026

## Context

Cache ishlatishdan oldin 1,000 ta search uchun PostgreSQL'ga 2,000 ta query yuborildi. Cache bilan esa atigi 2 ta query bajarildi. Ikki xona bo‘lgan holatda bu katta farq.

Bizning booking qoidamiz (S2) hech qachon eskirgan cache ma'lumotiga tayanmasligi kerak. PostgreSQL asosiy ma'lumotlar manbai bo‘lib qoladi.

## Decision

Redis'da cache-aside usulidan faqat `GET /rooms/availability` uchun foydalanamiz.

Cache key formati:

`availability:v{version}:{checkIn}:{checkOut}`

Cache value — bo‘sh xonalar raqamlari. TTL — 30 soniya.

Muvaffaqiyatli booking yoki cancellation bo‘lganda `availability:version` oshiriladi. `POST /reservations` va `DELETE /reservations/:id` cache'dan o‘qimaydi. Booking qoidalari PostgreSQL orqali tekshiriladi.

## Alternatives considered

- **No cache:** sodda va doim yangi ma'lumot beradi, lekin har bir search PostgreSQL'ga query yuboradi.
- **TTL only:** amalga oshirish oson, ammo band qilingan xona 30 soniyagacha bo‘sh ko‘rinishi mumkin.
- **Invalidation only:** o‘zgarishlardan keyin cache yangilanadi, ammo invalidation bajarilmasa, noto‘g‘ri ma'lumot saqlanib qolishi mumkin.

## Consequences

+ 1,000 ta bir xil search uchun database query soni 2,000 tadan 2 taga kamaydi.
+ O‘lchovda average vaqt 1.44 ms dan 0.99 ms ga, p95 esa 2.26 ms dan 1.33 ms ga tushdi (`docs/cache-experiment.md`).
+ Cache miss bo‘lganda PostgreSQL'dan yangi ma'lumot olinadi.
- Har bir muvaffaqiyatli booking yoki cancellation version'ni oshiradi. Ko‘p booking bo‘lsa, cache hit rate pasayishi mumkin.
- Redis alohida servis bo‘lgani uchun uni ham ishga tushirish va boshqarish kerak.
- Redis ishlamasa, search javob bera olmaydi. Hozircha PostgreSQL'ga fallback yo‘q.
- Bir vaqtda yuz bergan ikkita cache miss PostgreSQL'ga alohida murojaat qilishi mumkin.

## Revisit when

Agar P09 da booking operatsiyalari ilovaning asosiy bottleneck'iga aylansa yoki P23 da load ostidagi cache hit rate ancha pasaysa, ushbu qarorni qayta ko‘rib chiqamiz.