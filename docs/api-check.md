
# API check: seven requests against PostgreSQL

Run each request from the hotel-booking folder. Use a second PowerShell terminal while the API is running.

## 1. Search 12–14 Nov: R7 and R8 are free

```text
curl.exe -s -w "\n%{http_code}\n" "http://localhost:5080/rooms/availability?checkIn=2026-11-12&checkOut=2026-11-14"
```

Expected: `200`, both R7 and R8 are free.

## 2. Maya books R7 for 12–14 Nov

```text
curl.exe -s -w "\n%{http_code}\n" -X POST -H "Content-Type: application/json" --data "@docs/requests/maya-r7.json" http://localhost:5080/reservations
```

Expected: `201`, reservation `R101`.

## 3. Omar asks for R7 for 13–15 Nov

```text
curl.exe -s -w "\n%{http_code}\n" -X POST -H "Content-Type: application/json" --data "@docs/requests/omar-r7.json" http://localhost:5080/reservations
```

Expected: `409`, `Unavailable`.

## 4. Omar asks for R8 for 15–15 Nov

```text
curl.exe -s -w "\n%{http_code}\n" -X POST -H "Content-Type: application/json" --data "@docs/requests/omar-r8.json" http://localhost:5080/reservations
```

Expected: `400`, `InvalidDates`.

## 5. Search 12–14 Nov again

```text
curl.exe -s -w "\n%{http_code}\n" "http://localhost:5080/rooms/availability?checkIn=2026-11-12&checkOut=2026-11-14"
```

Expected: `200`, only R8 is free.

## 6. Cancel R101

```text
curl.exe -s -w "\n%{http_code}\n" -X DELETE http://localhost:5080/reservations/R101
```

Expected: `204`.

## 7. Cancel R101 a second time

```text
curl.exe -s -w "\n%{http_code}\n" -X DELETE http://localhost:5080/reservations/R101
```

Expected: `404`, `NotFound`.

## Restart check

Book Maya again:

```text
curl.exe -s -w "\n%{http_code}\n" -X POST -H "Content-Type: application/json" --data "@docs/requests/maya-r7.json" http://localhost:5080/reservations
```

Expected: `201`, reservation `R102`.

Stop the API with Ctrl+C, then start it again:

```powershell
node main.js
```

Search again:

```text
curl.exe -s -w "\n%{http_code}\n" "http://localhost:5080/rooms/availability?checkIn=2026-11-12&checkOut=2026-11-14"
```

Expected: `200`, only R8 is free. R7 remains booked after restart.
