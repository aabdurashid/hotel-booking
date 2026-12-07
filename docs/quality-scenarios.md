
# Sifat ssenariylari (Quality Scenarios)

## Manfaatdor tomonlar (Stakeholders)

| Kim? | Ular uchun nima muhim? |
|---|---|
| Mehmon (Guest) | Bo‘sh xonani tez topish va bronini yo‘qotmaslik. |
| Qabulxona xodimi (Receptionist) | Bir xonani ikki kishiga va’da qilmaslik va bronni bekor qila olish. |
| Mehmonxona menejeri (Domain expert) | Biznes qoidalarini bilish, kelajakda oldindan to‘lov va SMS xabarnomalarni qo‘shish. |
| Dasturchilar jamoasi (Development team) | Bir yo‘nalishdagi o‘zgarish boshqa yo‘nalishlarning ishlashiga ta’sir qilmasligi. |
| Email/SMS va to‘lov xizmatlari | Tashqi xizmatlar sekin ishlashi yoki vaqtincha ishlamay qolishi mumkin. |

## S3 · Mavjudlik: xabarnoma yuborilmasa ham bron saqlanadi

| Qism | Tavsif |
|---|---|
| Source (Manba) | Email xizmatini taqdim etuvchi tashqi tizim. |
| Stimulus (Ta’sir) | Email xizmati so‘rovlarga javob berishni to‘xtatadi. |
| Environment (Muhit) | Oddiy bron qilish jarayonida, 10 daqiqa davomida. |
| Artifact (Tizim qismi) | BookingService.reserve() va xabarnoma yuboruvchi modul. |
| Response (Javob) | Barcha yaroqli bronlar Accepted holatida saqlanadi va xabarnoma yuborishdagi xatolik qayd etiladi. |
| Measure (O‘lchov) | Yo‘qolgan bronlar soni — 0; muvaffaqiyatsiz xabarnomalarning barchasi hisobga olinadi. |
| Checked in (Tekshiriladigan bosqich) | P04 (R6 testi bajarilgan) va P10. |

## S1 · Ishlash tezligi (Performance)

| Qism | Tavsif |
|---|---|
| Source (Manba) | 200 nafar mehmon. |
| Stimulus (Ta’sir) | Ular 12–14 noyabr kunlari uchun bo‘sh xonalarni qidiradi. |
| Environment (Muhit) | Barcha qidiruv so‘rovlari 1 daqiqa ichida yuboriladi. |
| Artifact (Tizim qismi) | BookingService ichidagi bo‘sh xonalarni qidirish funksiyasi. |
| Response (Javob) | Tizim barcha mehmonlarga to‘g‘ri bo‘sh xonalar ro‘yxatini qaytaradi. |
| Measure (O‘lchov) | 95% so‘rovlar uchun javob vaqti (p95) 1 soniyadan oshmasligi kerak. |
| Checked in (Tekshiriladigan bosqich) | P08 (cache) va P23 (yuklama testi). |

## S2 · Ma’lumotlar yaxlitligi (Data Integrity)

| Qism | Tavsif |
|---|---|
| Source (Manba) | Bir xil xonani band qilmoqchi bo‘lgan 100 juft mehmon. |
| Stimulus (Ta’sir) | Har bir juftlik bir xil xona va sanalar uchun bir vaqtda bron yuboradi. |
| Environment (Muhit) | 100 ta juftlikning bron so‘rovlari bir vaqtda bajariladi. |
| Artifact (Tizim qismi) | BookingService.reserve() va bronlarni saqlash tizimi. |
| Response (Javob) | Har bir juftlikdan faqat bitta bron Confirmed holatida bo‘lishi kerak. |
| Measure (O‘lchov) | Har bir juftlik uchun ko‘pi bilan 1 ta Confirmed bron; jami 0 ta ikki marta bron qilish holati. |
| Checked in (Tekshiriladigan bosqich) | P09. |

## S4 · Xavfsizlik (Security)

| Qism | Tavsif |
|---|---|
| Source (Manba) | Boshqa mehmonning bron ma’lumotlarini ko‘rishga urinayotgan mehmon. |
| Stimulus (Ta’sir) | Mehmon boshqa foydalanuvchining bronini 100 marta o‘qishga urinadi. |
| Environment (Muhit) | Tizim odatdagi ish holatida bo‘lgan vaqtda. |
| Artifact (Tizim qismi) | Bron ma’lumotlarini ko‘rish va foydalanuvchini tekshirish funksiyalari. |
| Response (Javob) | Mehmon faqat o‘z bron ma’lumotlarini ko‘ra olishi kerak. |
| Measure (O‘lchov) | Boshqa mehmonlarga ko‘rsatilgan bronlar soni — 0. |
| Checked in (Tekshiriladigan bosqich) | P21. |

## S5 · O‘zgartirish qulayligi (Modifiability)

| Qism | Tavsif |
|---|---|
| Source (Manba) | Mehmonxona menejeri. |
| Stimulus (Ta’sir) | Mehmonxona bron tasdiqlash uchun SMS xabarnomani qo‘shmoqchi. |
| Environment (Muhit) | Mavjud email xabarnoma tizimi ishlashda davom etayotgan holatda. |
| Artifact (Tizim qismi) | Notification moduli va BookingService. |
| Response (Javob) | SMS xabarnoma yangi sender class orqali qo‘shiladi, BookingService kodiga tegilmaydi. |
| Measure (O‘lchov) | BookingService o‘zgartirilmaydi; ko‘pi bilan 2 ta fayl o‘zgartiriladi. |
| Checked in (Tekshiriladigan bosqich) | P04 (SMS sender bajarilgan). |

## S6 · Ekologik barqarorlik (Sustainability)

| Qism | Tavsif |
|---|---|
| Source (Manba) | Tizimdan foydalanuvchi mehmonlar. |
| Stimulus (Ta’sir) | 1 000 ta xona qidirish so‘rovi bajariladi. |
| Environment (Muhit) | Tizimdagi o‘zgarishdan oldin va keyin bir xil sharoitda. |
| Artifact (Tizim qismi) | Bo‘sh xonalarni qidirish va ma’lumotlarni qayta ishlash jarayoni. |
| Response (Javob) | Tizim qidiruvlarni kamroq energiya sarflab bajarishi kerak. |
| Measure (O‘lchov) | Har 1 000 ta muvaffaqiyatli qidiruv uchun energiya sarfi kamida 20% ga kamayishi kerak (watt-soat). |
| Checked in (Tekshiriladigan bosqich) | P08 va P24. |
