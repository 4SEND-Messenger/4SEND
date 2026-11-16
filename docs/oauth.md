# Вход через 4SEND

4SEND поддерживает OAuth 2.0 Authorization Code Flow с PKCE. Сторонний сервис открывает страницу 4SEND, пользователь вводит логин и пароль, подтверждает вход шестизначным кодом из «Системных уведомлений» и возвращается в сервис с одноразовым кодом авторизации.

Пользователь видит приложение в разделе «Настройки → Конфиденциальность → Активные сессии» и может завершить его сеанс в любой момент.

## Возможности

- Authorization Code Flow с PKCE (`S256`)
- Публичные клиенты без `client_secret`
- Конфиденциальные клиенты с `client_secret`
- Вращающиеся refresh-токены
- Opaque access-токены и refresh-токены
- Поддержка 2FA-пароля 4SEND
- Одноразовые коды авторизации
- Отображение стороннего приложения в активных сессиях
- Отзыв сессии пользователем, приложением или администратором
- Отзыв всех сессий приложения при его отключении или смене секрета

## Точки входа

Базовый адрес: `https://4send-messenger.hf.space`.

| Назначение | Адрес |
|---|---|
| Метаданные | `/.well-known/oauth-authorization-server` |
| Страница входа | `/oauth/authorize` |
| Обмен кода | `/oauth/token` |
| Профиль | `/oauth/userinfo` |
| Проверка токена | `/oauth/introspect` |
| Отзыв токена | `/oauth/revoke` |

Дополнительно сервер отдаёт метаданные с адресами и поддерживаемыми параметрами:

```bash
curl https://4send-messenger.hf.space/.well-known/oauth-authorization-server
```

Для самостоятельного развёртывания задайте `PUBLIC_BASE_URL`, чтобы метаданные и адреса возврата формировались с правильным доменом.

## Регистрация приложения

Приложение создаёт администратор 4SEND. Нужен обычный JWT администратора.

```bash
curl -X POST https://4send-messenger.hf.space/api/oauth/apps \
  -H "Authorization: Bearer ADMIN_JWT" \
  -H "Content-Type: application/json" \
  -d '{
    "name": "My Service",
    "redirectUris": ["https://my-service.example/oauth/callback"],
    "website": "https://my-service.example",
    "scopes": ["profile"],
    "public": false
  }'
```

Ответ содержит `clientId` и, для конфиденциального клиента, `clientSecret`. Секрет показывается только один раз.

Публичный клиент (`"public": true`) не получает секрет и обязан использовать PKCE.

Управление приложениями:

```bash
GET    /api/oauth/apps
PATCH  /api/oauth/apps/:clientId
POST   /api/oauth/apps/:clientId/rotate-secret
DELETE /api/oauth/apps/:clientId
```

`DELETE` отключает приложение и завершает все его сессии. Смена секрета также завершает все сессии приложения.

Правила для `redirectUris`:

- От 1 до 10 адресов.
- Точное совпадение при авторизации.
- Только `https://`, либо `http://localhost`, `http://127.0.0.1`, `http://[::1]` для разработки.
- Можно использовать собственные схемы мобильных приложений, например `myapp://callback`.

## Авторизация

Сервис перенаправляет браузер пользователя на страницу 4SEND:

```
https://4send-messenger.hf.space/oauth/authorize
  ?client_id=4send_xxx
  &redirect_uri=https%3A%2F%2Fmy-service.example%2Foauth%2Fcallback
  &response_type=code
  &scope=profile
  &state=random_csrf_value
  &code_challenge=BASE64URL_SHA256_OF_VERIFIER
  &code_challenge_method=S256
```

Параметры:

| Параметр | Обязателен | Описание |
|---|---|---|
| `client_id` | Да | Идентификатор приложения |
| `redirect_uri` | Да | Точный адрес из настроек приложения |
| `response_type` | Да | Только `code` |
| `scope` | Нет | `profile` по умолчанию |
| `state` | Рекомендуется | Защита от CSRF, возвращается без изменений |
| `code_challenge` | Для публичных клиентов | S256-хэш PKCE-verifier |
| `code_challenge_method` | Для публичных клиентов | Только `S256` |

Пользователь вводит логин и пароль. Если включён 2FA, страница запросит второй пароль. Затем 4SEND отправит шестизначный код от бота `4send_system` в «Системные уведомления» и запросит его на странице.

Код действует 10 минут. Допускается 5 попыток ввода и 3 повторные отправки с интервалом 30 секунд.

После подтверждения браузер возвращается на `redirect_uri`:

```
https://my-service.example/oauth/callback?code=AUTHORIZATION_CODE&state=random_csrf_value
```

Код авторизации действует 60 секунд и используется один раз.

Если пользователь отклонил вход:

```
https://my-service.example/oauth/callback?error=access_denied&state=random_csrf_value
```

## Обмен кода на токены

Конфиденциальный клиент:

```bash
curl -X POST https://4send-messenger.hf.space/oauth/token \
  -u "CLIENT_ID:CLIENT_SECRET" \
  -H "Content-Type: application/x-www-form-urlencoded" \
  --data-urlencode "grant_type=authorization_code" \
  --data-urlencode "code=AUTHORIZATION_CODE" \
  --data-urlencode "redirect_uri=https://my-service.example/oauth/callback"
```

Публичный клиент:

```bash
curl -X POST https://4send-messenger.hf.space/oauth/token \
  -H "Content-Type: application/x-www-form-urlencoded" \
  --data-urlencode "grant_type=authorization_code" \
  --data-urlencode "client_id=CLIENT_ID" \
  --data-urlencode "code=AUTHORIZATION_CODE" \
  --data-urlencode "redirect_uri=https://my-service.example/oauth/callback" \
  --data-urlencode "code_verifier=PKCE_VERIFIER"
```

Ответ:

```json
{
  "access_token": "opaque-access-token",
  "token_type": "Bearer",
  "expires_in": 3600,
  "refresh_token": "opaque-refresh-token",
  "scope": "profile",
  "client": {
    "id": "4send_xxx",
    "name": "My Service"
  },
  "user": {
    "sub": "username",
    "username": "username",
    "preferred_username": "username",
    "displayName": "",
    "avatar": null,
    "isVerified": false
  }
}
```

Access-токен действует 1 час. Refresh-токен действует 30 дней и при каждом обновлении заменяется новым.

## Обновление токенов

```bash
curl -X POST https://4send-messenger.hf.space/oauth/token \
  -u "CLIENT_ID:CLIENT_SECRET" \
  -H "Content-Type: application/x-www-form-urlencoded" \
  --data-urlencode "grant_type=refresh_token" \
  --data-urlencode "refresh_token=REFRESH_TOKEN"
```

Старый refresh-токен после обновления недействителен. Если сессия завершена пользователем или приложение отключено, обновление вернёт `invalid_grant`.

## Профиль пользователя

```bash
curl https://4send-messenger.hf.space/oauth/userinfo \
  -H "Authorization: Bearer ACCESS_TOKEN"
```

```json
{
  "sub": "username",
  "username": "username",
  "preferred_username": "username",
  "displayName": "",
  "avatar": null,
  "isVerified": false,
  "scope": "profile",
  "client": {
    "id": "4send_xxx",
    "name": "My Service"
  },
  "updated_at": "2026-01-01T00:00:00.000Z"
}
```

Доступ к чатам, сообщениям, файлам и контактам не предоставляется.

## Проверка и отзыв токена

```bash
curl -X POST https://4send-messenger.hf.space/oauth/introspect \
  -u "CLIENT_ID:CLIENT_SECRET" \
  -H "Content-Type: application/x-www-form-urlencoded" \
  --data-urlencode "token=ACCESS_TOKEN"
```

```json
{
  "active": true,
  "sub": "username",
  "username": "username",
  "client_id": "4send_xxx",
  "scope": "profile",
  "token_type": "Bearer",
  "exp": 1767225600,
  "iat": 1767222000
}
```

```bash
curl -X POST https://4send-messenger.hf.space/oauth/revoke \
  -u "CLIENT_ID:CLIENT_SECRET" \
  -H "Content-Type: application/x-www-form-urlencoded" \
  --data-urlencode "token=ACCESS_OR_REFRESH_TOKEN"
```

Отзыв токена завершает всю сессию приложения для этого пользователя.

## Активные сессии

После успешного обмена кода в профиле пользователя появляется сессия:

- `kind`: `oauth`
- `clientId`
- `clientName`
- `scopes`
- `device`: название приложения
- `ip`
- `lastActive`

В интерфейсе она отображается как стороннее приложение с названием и запрошенным доступом. Пользователь может завершить её кнопкой в «Активных сессиях» или через `POST /api/sessions/revoke` с `sessionId`.

При завершении сессии удаляются access- и refresh-токены, поэтому приложение сразу теряет доступ.

## Безопасность

- Пароль 4SEND никогда не передаётся стороннему приложению.
- Access- и refresh-токены хранятся только в виде SHA-256-хэшей.
- Коды авторизации хранятся в виде хэшей и действуют 60 секунд.
- Шестизначный код хранится в виде HMAC и проверяется без раскрытия.
- Для публичных клиентов PKCE обязателен.
- `redirect_uri` проверяется по точному списку.
- Одноразовые коды нельзя использовать повторно.
- Код входа приходит только в «Системные уведомления» 4SEND и не отправляется на сторонние адреса.
- При смене логина все OAuth-сессии пользователя завершаются.
- При смене пароля или выходе из аккаунта сторонние сессии перестают быть действительными.
- При отключении приложения, смене его секрета или удалении завершаются все его сессии.
- Действуют отдельные лимиты на вход, ввод кода, обмен токена и проверку токена.
- Ответы с токенами отдаются с `Cache-Control: no-store`.

## Ошибки

Стандартный формат:

```json
{
  "error": "invalid_grant",
  "error_description": "Код недействителен или истёк"
}
```

Основные коды:

| Код | Значение |
|---|---|
| `invalid_request` | Некорректные параметры запроса |
| `invalid_client` | Приложение не найдено, отключено или неверный секрет |
| `invalid_credentials` | Неверный логин, пароль или 2FA |
| `invalid_code` | Неверный шестизначный код |
| `invalid_grant` | Код авторизации, refresh-токен или сессия недействительны |
| `invalid_scope` | Запрошено неизвестное разрешение |
| `invalid_token` | Access-токен недействителен |
| `access_denied` | Пользователь или сервер отклонили вход |
| `too_many_requests` | Превышено число попыток |
| `slow_down` | Слишком частая повторная отправка кода |
| `server_error` | Внутренняя ошибка |

## Проверка state

Сторонний сервис обязан проверять `state` при возврате пользователя. Значение `state` не должно содержать секретов и должно быть связано с текущей попыткой входа, например храниться в серверной сессии.
