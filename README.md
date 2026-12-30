# Kestrel Bank: simulated banking app for authorized security testing

A small multi-role banking app. Everything is fictional: no real banks, payments or personal data.

- **Backend:** Node.js 20 + Express 5 (`backend/`), deployed to Render (`render.yaml`)
- **Website:** React + Vite static site (`frontend/`), deployed to GitHub Pages
- **Sign-in:** Keycloak single sign-on only (OpenID Connect, Authorization Code + PKCE)
- **Data:** `backend/data/seed.json`, loaded into memory. A restart restores it.
- **Roles:** super admin, branch manager, teller, customer

## API

10 REST endpoints, returning JSON:

| # | Endpoint | Who |
|---|---|---|
| 1 | `GET /api/v1/auth/sso/config` | public |
| 2 | `POST /api/v1/auth/sso/login` | public (needs a Keycloak code) |
| 3 | `POST /api/v1/auth/logout` | signed in |
| 4 | `GET /api/v1/auth/me` | signed in |
| 5 | `GET /api/v1/accounts` | signed in (own accounts, or staff scope) |
| 6 | `GET /api/v1/accounts/:id` | signed in |
| 7 | `GET /api/v1/transactions` | signed in |
| 8 | `POST /api/v1/transfers/own` | customer |
| 9 | `GET /api/v1/customers` | staff |
| 10 | `GET /api/v1/customers/:id` | staff, or the customer themselves |

3 server-rendered pages, returning HTML:

| # | Page |
|---|---|
| 1 | `GET /ssr/dashboard` |
| 2 | `GET /ssr/accounts/:id/statement?from=YYYY-MM-DD&to=YYYY-MM-DD` |
| 3 | `GET /ssr/transactions/:id/receipt` |

All but the first two REST endpoints need `Authorization: Bearer <accessToken>`. Every other path or method returns the same `404`.
Signing out ends the access token at once and also ends the Keycloak session.

## Run locally

1. Keycloak 26 (Java 21): copy `keycloak/kestrel-realm.json` to its `data/import/`, then `kc.sh start-dev --import-realm`
2. API: `cd backend && npm ci && cp .env.example .env && npm start`
3. Website: `cd frontend && npm ci && npm run dev`, then open http://localhost:5173

Tests: `npm test` in `backend/`; `npm ci && node ui-smoke.mjs` in `e2e/` for the full browser test with Keycloak.
Test users are in `TEST_CREDENTIALS.txt`.
