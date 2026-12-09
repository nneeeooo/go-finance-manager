# Go Finance Manager

Self-hosted personal finance tracking system with automated bank statement importers and interactive analytics.

Docs: [wiki/](wiki/README.md) (architecture, imports, CI/CD, plans) · agent rules: [AGENTS.md](AGENTS.md)

## Tech Stack

* **Backend**: Go (see `finance-api/go.mod`), Gin, GORM, PostgreSQL 17, JWT with refresh token rotation (RFC 6819), UUIDv7.
* **Frontend**: React 19, Vite, Tailwind CSS v4, TanStack (Router, Virtual, Table), Recharts, Zustand.
* **Web Server & Reverse Proxy**: Nginx (multi-stage container, single-origin API proxy, SPA routing).
* **Importers**: Monobank REST API fetcher & PrivatBank XLSX parser with deterministic transaction deduplication.

---

## Architecture

```
                       [ Cloudflare Edge ]
                               │
                        (QUIC Tunnel)
                               ▼
                       [ cloudflared ]
                               │
                          (HTTP :8085)
                               ▼
     ┌──────────────────────────────────────────────────┐
     │           finance-ui (Nginx Container)           │
     │                                                  │
     │  ├── /*       ──> Serves React 19 SPA (HTML/JS)  │
     │  └── /api/*   ──> Reverse proxies to backend     │
     └─────────────────────────┬────────────────────────┘
                               │
                        (HTTP :8080)
                               ▼
     ┌──────────────────────────────────────────────────┐
     │              finance-api (Go Binary)             │
     └─────────────────────────┬────────────────────────┘
                               │
                        (TCP :5432)
                               ▼
     ┌──────────────────────────────────────────────────┐
     │                   PostgreSQL 17                  │
     └──────────────────────────────────────────────────┘
```

---

## Local Development

All backend and frontend services run natively without local Docker. Database runs on the Debian server via Tailscale.

```bash
# 1. Configure environment (points to server PostgreSQL over Tailscale)
cp .env.example .env

# 2. Run Go Backend
cd finance-api
go run ./cmd/api

# 3. Run Frontend (Vite HMR)
cd ../finance-ui-react
npm install
npm run dev
```

* **Web UI**: `http://localhost:5173`
* **API**: `http://localhost:8080/api/v1`

---

## Production Deployment (Debian 13 + Rootless Podman)

The project includes ready-to-use Quadlet files in `deploy/quadlets/`:

1. Copy Quadlet definitions:
   ```bash
   cp deploy/quadlets/* ~/.config/containers/systemd/
   ```
2. Create environment file `~/.config/finance/api.env`:
   ```env
   APP_PORT=8080
   APP_JWT_SECRET=at_least_32_characters_openssl_rand_base64_48
   POSTGRES_HOST=postgres
   POSTGRES_PORT=5432
   POSTGRES_DB=finance-db
   POSTGRES_USER=postgres
   POSTGRES_PASSWORD=your_postgres_password

   # SSO (central auth service); see Authentication below
   AUTH_ISSUER=https://auth.nneeeooo.pp.ua
   AUTH_CLIENT_ID=go-finance
   AUTH_CLIENT_SECRET=your_client_secret
   AUTH_REDIRECT_URL=https://finance.nneeeooo.pp.ua/auth/callback
   AUTH_POST_LOGOUT_URL=https://finance.nneeeooo.pp.ua/
   # Back channel (token, JWKS, revocation) over the podman network, not through the public tunnel
   AUTH_INTERNAL_URL=http://auth-app:8090
   ```
3. Reload systemd:
   ```bash
   systemctl --user daemon-reload
   systemctl --user restart finance-api finance-ui
   ```
4. Point `cloudflared` ingress to `http://localhost:8085`.

---

## Authentication (SSO)

Login goes through the central auth service (OIDC, Google behind it), backend-for-frontend style: the API runs the
code flow (state + nonce + PKCE), keeps the tokens in the `sessions` table and gives the browser only an
`fin_session` cookie (HttpOnly, SameSite=Lax, Secure over https). Set `AUTH_ISSUER` to turn it on; without it the
old password login and the Bearer JWTs work as before.

| Route (on the app origin) | |
|---|---|
| `GET /auth/login?return_to=/path` | starts the login (relative paths only, else `/`) |
| `GET /auth/callback` | the auth service's redirect; sets the cookie |
| `POST /auth/logout` | revokes the refresh token, drops the session, goes to the auth service's end_session |
| `GET /auth/me` | the current user |

Unsafe requests with the cookie need an `Origin` of the app or an `X-Requested-With` header. With SSO on, password
login/register/refresh answer 403; the Bearer JWT (`APP_JWT_SECRET`) is still accepted for scripts and tests. Users
are linked by the auth `sub`, else by verified email (existing users keep all data); a new email needs an
allow-list entry. Local: start `nneeeooo-auth` on :8090, run `nneeeooo-auth admin dev-seed`, set the `AUTH_*` values
from `.env.example`, open http://localhost:5173.

---

## Imports

Both importers are part of the API and the web UI (the separate `monobank-importer` and `privatbank-importer` programs are gone).

### Monobank
Monobank reports a card's balance **including its credit limit** (35 000 limit, 32 000 spent: `balance` 3 000).
The app stores own money, `balance − creditLimit` (here −32 000), on the account and on each operation, and keeps
the account's `credit_limit` (refreshed whenever Show cards lists the card).

- **Live:** the Monobank webhook (`POST /api/v1/webhooks/monobank`) saves each purchase and the balance. It is off
  (404) until `MONOBANK_WEBHOOK_SECRET` is set; register the URL with the secret,
  `https://…/api/v1/webhooks/monobank?token=<secret>`: `bun scripts/register_monobank_webhook.ts <url>` adds the
  token itself (`MONOBANK_WEBHOOK_SECRET` from the environment or `.env`; use the server's value). Events for accounts
  nobody linked are ignored.
- **Update and history:** web UI → Monobank history. Paste the personal token and press Show cards
  (`POST /api/v1/imports/monobank/accounts`): the page lists your Monobank cards. Pick one; a card that is not
  yet one of your accounts is added. Then (`POST /api/v1/imports/monobank`):
  - **Update** (no `from`/`to`): from 3 days before the newest saved operation to now, and at least the last 31 days.
    Usually one call.
  - **Date range** (`from`, `to` as YYYY-MM-DD, Kyiv days, both included): those days.

  Monobank allows one statement call a minute, each for at most 31 days + 1 hour, so the range is cut into windows
  of exactly that size (fewest calls; at most 24, about 2 years). A window with 500 operations is paged from its
  oldest operation. Each call takes about a minute; the page shows progress, and
  Cancel (`DELETE /api/v1/imports/monobank`) stops it, keeping the months already saved.
  The token is used for those calls only and never stored; admins may leave it empty to use `MONOBANK_TOKEN`.

### PrivatBank
Web UI → Import → PrivatBank (`POST /api/v1/imports/privatbank`): upload one or several Privat24 statement
`.xlsx` files, check the preview, import. Statement times are read as Kyiv time. Operation ids are deterministic, so
overlapping statements add only the new lines; importing a statement again also corrects the time of operations
saved before that fix.

---

## License

Copyright (c) 2026 Andrii Lytvyn. All Rights Reserved. See [LICENSE](LICENSE) for details.
