# Специфікація REST API (HomeCare Assist v1)

Базова адреса: `http://127.0.0.1:<порт профілю>/api`. Формат запитів і відповідей — JSON. Документація Swagger/OpenAPI доступна після запуску за `/docs`, а машинний опис — `/docs-json`.

## Авторизація

- Люди: `Authorization: Bearer <JWT>`, що повертається після входу.
- Тестовий клієнт пристрою: `x-device-token: <apiToken>`. Токен повертається **лише один раз** під час реєстрації пристрою.
- Ролі: `admin`, `family`, `caregiver`. Відповіді помилок: 400 (невірні дані), 401 (немає авторизації), 403 (роль не дозволена), 404 (об'єкт не знайдено), 409 (невідповідний стан/конфлікт).

| Метод | Маршрут | Доступ | Призначення |
|---|---|---|---|
| POST | `/auth/login` | усі | Вхід, отримати JWT |
| POST | `/devices` | admin | Зареєструвати пристрій |
| GET | `/devices` | admin, family | Переглянути пристрої |
| POST | `/iot/events` | токен пристрою | Прийняти й зберегти подію |
| GET | `/iot/events` | admin, family | Переглянути останні 100 IoT-подій |
| GET | `/requests` | авторизовані | Переглянути 100 останніх запитів допомоги |
| PATCH | `/requests/{id}/decision` | caregiver | Прийняти або відхилити запит |
| POST | `/visits` | family, admin | Створити візит, видати QR-секрет |
| GET | `/visits` | авторизовані | Переглянути візити; caregiver — лише свої |
| POST | `/visits/{id}/check-in` | caregiver | Підтвердити прибуття QR-кодом |
| POST | `/visits/{id}/submit` | caregiver | Передати чеклист |
| POST | `/visits/{id}/review` | family, admin | Підтвердити/відхилити результат |
| GET | `/journal` | family, admin | Переглянути 200 останніх записів журналу |
| GET | `/summaries` | family, admin | Підсумок підтверджених візитів |

## Тіла основних запитів

### POST /auth/login

```json
{"email":"caregiver@example.test","password":"<локальне значення>"}
```

Відповідь `201`: `{ "accessToken": "...", "tokenType": "Bearer", "role": "caregiver", "userId": "uuid" }`.

### POST /devices

```json
{"name":"ESP32 в кімнаті"}
```

Відповідь `201` містить `id`, `name`, `apiToken` (секрет, показати лише один раз).

### POST /iot/events

```json
{
  "deviceId": "<UUID з POST /devices>",
  "eventId": "esp32-000001",
  "type": "HELP_BUTTON",
  "happenedAt": "2026-11-02T12:00:00Z"
}
```

Можливі типи: `HELP_BUTTON`, `DOOR_OPEN`, `TEMPERATURE`. Для температури додатково вказати `"temperatureC": 22.6`. Подія кнопки створює `helpRequestId`, інші типи лише зберігаються. Повторна подія з тією самою парою `deviceId + eventId` повертає `created:false` та **не породжує нового запиту**. Інше тіло з тим самим ідентифікатором повертає 409, якщо відрізняється тип, час або значення температури.

### PATCH /requests/{id}/decision

```json
{"decision":"accept"}
```

`decision` також може мати значення `reject`. Перехід дозволений лише зі статусу `new`.

### POST /visits

```json
{"requestId":"<UUID прийнятого запиту>","scheduledAt":"2026-11-03T15:00:00Z"}
```

Створює візит для вже прийнятого запиту. Відповідь містить одноразово `qrCode`; у БД зберігається тільки його SHA-256 хеш.

### POST /visits/{id}/check-in

```json
{"qrCode":"<секрет з відповіді створення візиту>"}
```

Статус переходить `scheduled` → `checked_in` тільки для призначеного доглядальника.

### POST /visits/{id}/submit

```json
{"tasks":[{"title":"Перевірити продукти","done":true},{"title":"Полити квіти","done":false}]}
```

Статус переходить `checked_in` → `submitted`.

### POST /visits/{id}/review

```json
{"approved":true,"comment":"Роботи виконано"}
```

При `approved:true` візит отримує статус `confirmed`, запит — `completed`, в журнал пишуться обидві події. При `false` візит отримує `rejected`, запит не закривається автоматично.

### GET /summaries?from=2026-11-01&to=2026-11-30

Відповідь із полями `visitsConfirmed`, `tasksTotal`, `tasksDone`, `text`, `source`, `generator`, `isLLMGenerated`. **Важливо:** поточний `generator` = `deterministic_template`, `isLLMGenerated` = `false`; LLM інтеграцію не можна представляти як реалізовану.

## Схема статусів

`help_requests`: `new` → `accepted` → `completed`; альтернативно `new` → `rejected`.  
`visits`: `scheduled` → `checked_in` → `submitted` → `confirmed` або `rejected`.

## Ідемпотентність та аудит

Захист від повторів реалізовано унікальним індексом на `(deviceId, externalId)` та транзакцією вставлення події й запиту. Журнал зберігає `actorId`, `action`, `entityId`, `details` і час. Записи в журналі створюються тією самою транзакцією, що й відповідні зміни статусів.
