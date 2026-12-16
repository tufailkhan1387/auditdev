# External User Sync APIs

APIs for third-party projects to register, login, unsubscribe, re-subscribe, and permanently delete users in the Employee Audit System.

**Base path:** `/api/external`  
**Auth headers:** none required (JSON body only)  
**Content-Type:** `application/json`

Replace `AUDIT_API_URL` with your backend base URL and `AUDIT_FRONTEND_URL` with the Audit web app URL.

```text
AUDIT_API_URL=http://localhost:5000
AUDIT_FRONTEND_URL=http://localhost:3000
```

---

## Overview

| Method | Endpoint | Purpose |
|--------|----------|---------|
| `POST` | `/api/external/register` | Create user, or recover if soft-deleted |
| `POST` | `/api/external/login` | Passwordless login by email → JWT token |
| `POST` | `/api/external/unsubscribe` | Soft-delete user by email |
| `POST` | `/api/external/subscribe` | Reactivate soft-deleted user by email |
| `POST` | `/api/external/force-delete` | Permanently delete user by email |

Frontend handoff route (no API auth needed):

| Route | Purpose |
|-------|---------|
| `/auth/callback?token=...` | Saves JWT into `localStorage` and opens the app |

---

## How external login works with this frontend

**Problem:** Token from `/api/external/login` alone does not log you into the Audit UI.  
The React app only treats a user as logged in when **browser `localStorage`** has:

- `token`
- `user`

**Solution:** After external login, redirect the browser to the Audit callback page with the token.

Supported callback URLs:

- `https://auditteam.toolkitpro.cloud/login/sso/callback?token=...` ← **use this (live)**
- `https://auditteam.toolkitpro.cloud/auth/callback?token=...`

### Third-party site code

```js
const AUDIT_API_URL = 'https://auditteam.toolkitpro.cloud/backend'
const AUDIT_FRONTEND_URL = 'https://auditteam.toolkitpro.cloud'

const { data } = await axios.post(`${AUDIT_API_URL}/api/external/login`, {
  email: user.email
})

window.location.href =
  `${AUDIT_FRONTEND_URL}/login/sso/callback?token=${encodeURIComponent(data.token)}`
```

Callback page will:

1. Save `token` to `localStorage`
2. Call `GET /api/auth/me` to load user + permissions
3. Save `user` to `localStorage`
4. Redirect to `/` (dashboard / first allowed module)

---

## 1. Register

`POST /api/external/register`

```json
{
  "email": "user@example.com",
  "password": "plainPassword123",
  "username": "optional_username",
  "external_id": "id-from-other-project"
}
```

- Soft-deleted email → recovered (`reactivated: true`)
- Active email → `200` already exists (no error)
- New email → `201` created

---

## 2. Login (passwordless)

`POST /api/external/login`

```json
{ "email": "user@example.com" }
```

**200**

```json
{
  "message": "Login successful",
  "token": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...",
  "user": {
    "id": 12,
    "username": "user",
    "email": "user@example.com",
    "role": "Staff",
    "roleId": 3,
    "permissions": []
  }
}
```

| Status | Meaning |
|--------|---------|
| 200 | User exists → token issued |
| 404 | Email not in database |
| 403 | Soft-deleted / staff deactivated |

Token expires in **24h**. Use as `Authorization: Bearer <token>` on APIs, **and** redirect to `/auth/callback?token=...` for the UI.

---

## 3. Unsubscribe (soft delete)

`POST /api/external/unsubscribe` → `{ "email": "..." }`

---

## 4. Subscribe (re-activate)

`POST /api/external/subscribe` → `{ "email": "..." }`

---

## 5. Force delete

`POST /api/external/force-delete` → `{ "email": "..." }` (permanent)

---

## Recommended flow

```text
Signup       → POST /api/external/register
Open Audit   → POST /api/external/login
             → redirect to AUDIT_FRONTEND_URL/auth/callback?token=JWT
Unsubscribe  → POST /api/external/unsubscribe
Re-subscribe → POST /api/external/subscribe
Remove       → POST /api/external/force-delete
```

---

## Quick debug if you still see Login screen

1. External login response must be **200** with `token` (404 = user missing).
2. Browser must open **Audit frontend** `/auth/callback?token=...` (not only Postman).
3. DevTools → Application → Local Storage → `token` and `user` must exist.
4. If an API returns **401**, interceptor clears storage and sends you to login again.
