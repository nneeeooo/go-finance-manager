# Architecture

```
Cloudflare edge ──QUIC tunnel──► cloudflared ──HTTP :8085──► finance-ui (nginx)
                                                              ├─ /*        React SPA (static)
                                                              ├─ /api/*    ─┐
                                                              └─ /auth/*   ─┴─► finance-api (Go, :8080) ──► PostgreSQL 17
                                                                                      │
                                                         auth-app (central SSO) ◄─────┘ back channel (AUTH_INTERNAL_URL)
```

## Parts

- **finance-api** (`finance-api/`): Gin HTTP API under `/api/v1`, plus SSO routes under `/auth`.
  - `cmd/api/main.go`: load config, connect, AutoMigrate, seed the registration allow-list, register routes, serve
    ReDoc at `/docs`.
  - `internal/routes`: every route and which guard it has (read this first).
  - `internal/handlers`: one file per resource; imports and the Monobank webhook live here too.
  - `internal/services`: bank parsers (`privatbank.go`, `vstbank.go`), Monobank client and background fetch job
    (`monobank_fetch.go`, `sync_monobank.go`), registration allow-list (`access.go`).
  - `internal/sso`: OIDC client (BFF), server-side sessions, state/PKCE.
  - `internal/middleware`: `Authenticate` (session cookie or Bearer JWT), `LoadUser`, `RequireAdmin`.
- **finance-ui-react** (`finance-ui-react/`): SPA, see [UI](ui.md). In production built with
  `VITE_API_BASE_URL=/api/v1` and served by nginx, which also proxies the API (same origin, no CORS needed).
- **PostgreSQL 17**: on the same Podman network (`db_net`), shared with other services on the box.
- **Central auth** (`nneeeooo-auth`, separate repo): OIDC provider with Google and Telegram sign-in.

## Auth

- Browser: SSO only (when `AUTH_ISSUER` is set). `/auth/login` → auth service → `/auth/callback`; the API keeps the
  auth service's refresh token in `sessions`, and the browser gets only the HttpOnly `fin_session` cookie.
  Unsafe methods need the `X-Requested-With` header (CSRF), which `apiFetch` sends.
- Scripts/tests: Bearer JWT of the app's own password login. Password login is off (403) while SSO is on.
- Who may register: `allowed_emails` table, managed by admins on the Settings page; seeded from
  `ALLOWED_REGISTRATION_EMAILS`.
- Roles: `regular` (own data only) and `admin` (also users and allow-list). Role is re-read from the DB per request.

## Deployment

Debian 13, rootless Podman, quadlets in `deploy/quadlets/`. Images come from GHCR; see [CI/CD](ci-cd.md). Secrets:
`~/.config/finance/api.env` and the podman secret `go-finance-auth-client-secret`.

## Local dev

`cp .env.example .env`, then `mise run dev` (auth :8090, API :8080, UI :5173). The DB is the server's Postgres over
Tailscale; tests create and drop their own `finance_db_test_*` database there and never touch the real one.
