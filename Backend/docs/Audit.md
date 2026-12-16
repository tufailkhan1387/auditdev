# External User Sync APIs

APIs for third-party projects to register, login, unsubscribe, re-subscribe, and permanently delete users in the Employee Audit System.

**Base path:** `/api/external`  
**Auth headers:** none required (JSON body only)  
**Content-Type:** `application/json`

Replace `AUDIT_API_URL` with your backend base URL, for example:

```text
http://localhost:5000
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

Default role for register (when `role_id` is omitted): env `EXTERNAL_SIGNUP_DEFAULT_ROLE` (default `Staff`).

Soft-delete columns on `users`: `is_deleted`, `deleted_at`  
(Migration: `Backend/migrations/add_users_soft_delete.sql` — also auto-created at runtime.)

---

## 1. Register

Creates a login user when someone signs up on the third-party site.

### Request

```http
POST /api/external/register
Content-Type: application/json
```

```json
{
  "email": "user@example.com",
  "password": "plainPassword123",
  "username": "optional_username",
  "role_id": null,
  "role_name": "Staff",
  "branch_id": null,
  "external_id": "id-from-other-project"
}
```

| Field | Required | Description |
|-------|----------|-------------|
| `email` | Yes | User email (unique) |
| `password` | Yes | Plain text, min 6 characters (hashed with bcrypt on this server) |
| `username` | No | Defaults from email local-part |
| `role_id` | No | Role id; if omitted, uses `role_name` / env default |
| `role_name` | No | Role name lookup (default `Staff`) |
| `branch_id` | No | Optional branch link |
| `external_id` | No | Echoed in response only (not stored) |

### Example (axios)

```js
await axios.post(`${AUDIT_API_URL}/api/external/register`, {
  email: newUser.email,
  password: newUser.password,
  username: newUser.name,
  external_id: newUser.id
})
```

### Responses

**201 — created**

```json
{
  "message": "User registered successfully",
  "created": true,
  "reactivated": false,
  "user": {
    "id": 12,
    "username": "user",
    "email": "user@example.com",
    "role_id": 3,
    "role": "Staff",
    "branch_id": null
  },
  "external_id": "id-from-other-project"
}
```

**200 — soft-deleted user recovered**

```json
{
  "message": "User reactivated successfully",
  "created": false,
  "reactivated": true,
  "user": { "id": 12, "username": "user", "email": "user@example.com", "role_id": 3, "role": "Staff", "branch_id": null },
  "external_id": "id-from-other-project"
}
```

**200 — already active (no error)**

```json
{
  "message": "User already exists",
  "created": false,
  "reactivated": false,
  "user": { "id": 12, "username": "user", "email": "user@example.com", "role_id": 3, "role": "Staff", "branch_id": null },
  "external_id": "id-from-other-project"
}
```

**400** — invalid email / password / branch / role  
**403** — cannot create Super Admin via this API  
**500** — server error  

### Notes

- Soft-deleted accounts are **recovered** on register (password updated, `is_deleted = 0`).
- Super Admin cannot be created through this endpoint.

---

## 2. Login (passwordless by email)

Looks up the user by email and returns a JWT (same shape as `/api/auth/login`). No password required.

### Request

```http
POST /api/external/login
Content-Type: application/json
```

```json
{
  "email": "user@example.com"
}
```

### Example (axios)

```js
const { data } = await axios.post(`${AUDIT_API_URL}/api/external/login`, {
  email: user.email
})
// data.token — use as Authorization: Bearer <token>
// data.user  — user profile
```

### Responses

**200 — success**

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
    "role_id": 3,
    "branchId": null,
    "branchName": null,
    "permissions": []
  }
}
```

**400** — invalid email  
**403** — unsubscribed / soft-deleted, or linked staff deactivated  
**404** — email not found  
**500** — server error  

### Notes

- Token expires in **24 hours** (same as normal login).
- Soft-deleted users cannot log in until `/subscribe` or `/register` recovers them.
- Use the token as: `Authorization: Bearer <token>` on protected APIs.

---

## 3. Unsubscribe (soft delete)

Marks the user inactive by email. Row stays in DB; login is blocked.

### Request

```http
POST /api/external/unsubscribe
Content-Type: application/json
```

```json
{
  "email": "user@example.com"
}
```

### Example (axios)

```js
await axios.post(`${AUDIT_API_URL}/api/external/unsubscribe`, {
  email: user.email
})
```

### Responses

**200 — soft-deleted**

```json
{
  "message": "User unsubscribed successfully",
  "soft_deleted": true,
  "already_deleted": false,
  "user": {
    "id": 12,
    "username": "user",
    "email": "user@example.com",
    "deleted_at": "2026-07-29T10:00:00.000Z"
  }
}
```

**200 — already unsubscribed**

```json
{
  "message": "User already unsubscribed",
  "soft_deleted": true,
  "already_deleted": true,
  "user": { "id": 12, "username": "user", "email": "user@example.com", "deleted_at": "..." }
}
```

**400** — invalid email  
**404** — user not found  
**500** — server error  

---

## 4. Subscribe (re-activate)

Reactivates a soft-deleted user by email (without requiring password).

### Request

```http
POST /api/external/subscribe
Content-Type: application/json
```

```json
{
  "email": "user@example.com"
}
```

### Example (axios)

```js
await axios.post(`${AUDIT_API_URL}/api/external/subscribe`, {
  email: user.email
})
```

### Responses

**200 — reactivated** / **200 — already active**  
**400** — invalid email  
**404** — user not found  

---

## 5. Force delete (hard delete)

Permanently removes the user row by email.

### Request

```http
POST /api/external/force-delete
Content-Type: application/json
```

```json
{
  "email": "user@example.com"
}
```

### Example (axios)

```js
await axios.post(`${AUDIT_API_URL}/api/external/force-delete`, {
  email: user.email
})
```

### Responses

**200** — permanently deleted  
**403** — Super Admin blocked  
**404** — not found  
**409** — FK still references user  

---

## Recommended third-party flow

```text
Signup          → POST /api/external/register
Login           → POST /api/external/login          (email → JWT)
Unsubscribe     → POST /api/external/unsubscribe
Re-subscribe    → POST /api/external/subscribe
                → OR POST /api/external/register (also recovers + updates password)
Remove forever  → POST /api/external/force-delete
```

---

## cURL examples

```bash
# Register
curl -X POST "$AUDIT_API_URL/api/external/register" \
  -H "Content-Type: application/json" \
  -d '{"email":"user@example.com","password":"secret123","username":"user"}'

# Login (passwordless)
curl -X POST "$AUDIT_API_URL/api/external/login" \
  -H "Content-Type: application/json" \
  -d '{"email":"user@example.com"}'

# Unsubscribe
curl -X POST "$AUDIT_API_URL/api/external/unsubscribe" \
  -H "Content-Type: application/json" \
  -d '{"email":"user@example.com"}'

# Subscribe again
curl -X POST "$AUDIT_API_URL/api/external/subscribe" \
  -H "Content-Type: application/json" \
  -d '{"email":"user@example.com"}'

# Force delete
curl -X POST "$AUDIT_API_URL/api/external/force-delete" \
  -H "Content-Type: application/json" \
  -d '{"email":"user@example.com"}'
```

---

## Implementation files

| File | Role |
|------|------|
| `Backend/routes/external.js` | Endpoint handlers |
| `Backend/server.js` | Mounts `/api/external` |
| `Backend/migrations/add_users_soft_delete.sql` | Soft-delete columns |
| `Backend/routes/auth.js` | Blocks login for soft-deleted users |
| `Backend/env.template` | `EXTERNAL_SIGNUP_DEFAULT_ROLE` |
