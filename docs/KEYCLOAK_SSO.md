# Keycloak single sign-on

The only way to sign in on the website: **Sign in with Keycloak SSO** (OpenID Connect, Authorization Code + PKCE).
The website has no password form or sign-up page. The API still offers `/auth/login` and `/auth/register`.
If Keycloak is not running, nobody can sign in through the website.

## How it works
1. The sign-in page sends the browser to Keycloak (`GET /api/v1/auth/sso/config` gives the address and client id).
2. Keycloak signs the person in and returns to the app with a one-time `code`.
3. The app posts the code and its PKCE verifier to `POST /api/v1/auth/sso/login`.
4. The API exchanges the code, verifies the ID token (signature, issuer, audience, nonce) and requires a **verified email**.
5. It signs in the existing Kestrel user with that email and returns the same tokens as `/auth/login`.
   No account is created automatically; the Keycloak role is never used. Unknown email -> `403 SSO_NO_ACCOUNT`.

## Turn it on
Backend environment variables (the two `/auth/sso/*` routes exist only when the first two are set):

| Variable | Example |
|---|---|
| `OIDC_ISSUER` | `http://localhost:8080/realms/kestrel` |
| `OIDC_CLIENT_ID` | `kestrel-bank-web` |
| `OIDC_REDIRECT_URIS` | `http://localhost:5173/` (comma list, exact match; the page the browser returns to) |
| `OIDC_INTERNAL_ISSUER` | optional, if the API reaches Keycloak at another address |

Frontend: set `ssoEnabled: true` in `frontend/public/config.js`, or build with `VITE_SSO_ENABLED=true`.

## Local Keycloak
`keycloak/kestrel-realm.json` is a ready realm (`kestrel`, public client `kestrel-bank-web`, PKCE S256,
test users with the same emails as the seed data). Import it with `kc.sh start-dev --import-realm`
(copy the file to `data/import/` first), or use `Banking App\Keycloak\start-keycloak.cmd`.
The realm uses `sslRequired: none` for local use only; use HTTPS and your own users and secrets elsewhere.
