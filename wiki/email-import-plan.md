# Plan: import bank e-mails through n8n

Status: **plan only**, nothing built. Goal: operations arrive without opening the app, by having banks (or the user)
e-mail statements to a dedicated address that only banks can write to.

## Scope

- **In:** PrivatBank and VST Bank. To confirm: whether each can e-mail .xlsx statements and per-operation notifications.
- **Out:** Monobank: it already has a live webhook and an API fetch.
- Phase 1: e-mailed **.xlsx statements** (reuses the parsers we have, tested). Phase 2: per-operation notification
  e-mails (HTML/text parsing, new parser per bank).

## Flow

```
bank ──SMTP──► MX for import.<domain> ──(SPF/DKIM/DMARC + allow-list)──► mailbox
                                                                           │ IMAP IDLE
                                                                           ▼
                                                                      n8n workflow
                                     route by recipient, extract attachment, POST to API
                                                                           │ HTTPS, API token
                                                                           ▼
                                        finance-api POST /api/v1/imports/{bank} (same handler as the UI)
                                                                           │
                                                          result ──► Telegram/e-mail notice to the user
```

## Decisions

1. **Parsing stays in Go, not in n8n.** n8n only moves bytes. The API already parses and dedups statements
   (`services/privatbank.go`, `services/vstbank.go`) with tests; a second parser in a JS node would drift.
   Phase 2 adds `POST /imports/{bank}/email` taking the raw `.eml` (MIME), parsed in Go with `net/mail`.
2. **Sender limits by authentication, not by `From:`.** `From:` and the SMTP envelope sender are trivially forged.
   Accept a message only when:
   - DMARC passes, **and** the aligned DKIM signature's `d=` is in the allow-list (e.g. `privatbank.ua`,
     the VST Bank domain: confirm the exact signing domains from real headers first);
   - enforced at the MTA (Stalwart, or Postfix + rspamd), which **rejects at SMTP time** (`550`), so nothing
     reaches the mailbox. n8n re-checks the `Authentication-Results` header of the receiving MTA as a second guard
     (only the header our own MTA added, the topmost one).
   - Forwarded mail (the user forwards a bank e-mail from Gmail) breaks DKIM alignment: support it only via
     a separate per-user address that accepts the user's own verified sender, or not at all in phase 1.
3. **Routing by plus-address:** `import+<token>@import.<domain>`. `<token>` is a random per-account id stored in
   the API (new column `accounts.import_alias`), so the address tells user and account and is revocable. Unknown
   alias: drop and alert.
4. **Machine auth:** the API has only browser sessions and password-login JWTs. Add per-user API tokens
   (`api_tokens`: hash, user_id, scope `imports:write`, last_used_at), sent as `Authorization: Bearer fm_…`.
   n8n holds one token per user. Never reuse the admin's session.
5. **Mail server:** a small dedicated MTA on the box (Stalwart: single binary, built-in DKIM/DMARC checks and
   sieve) behind its own MX, or a hosted inbound mailbox (e.g. Cloudflare Email Routing → Worker → n8n webhook,
   which also exposes the auth result). Prefer Cloudflare Email Routing if already on Cloudflare: no port 25 to
   open at home, and a Worker can reject non-allow-listed DKIM domains before anything reaches n8n.

## n8n workflow (phase 1)

1. Trigger: IMAP Email (or Webhook, when Cloudflare Email Routing forwards).
2. IF: `Authentication-Results` has `dmarc=pass` and `header.d` in the allow-list; else → stop, notify.
3. Code: map recipient alias → `{api_token, account_id, bank}` (lookup via `GET /api/v1/import-aliases/:alias`,
   or a static map for one user).
4. Split attachments; keep `.xlsx` only, ≤ 10 MB.
5. HTTP Request: `POST /api/v1/imports/{bank}` multipart (`account_id`, `file`), Bearer token.
6. Notify (Telegram): "PrivatBank: 12 new of 40 operations, 1–30 Nov".
7. Error branch: notify with the API's `error` text; move mail to an `Failed` IMAP folder for a retry.

Idempotency is free: deterministic ids make a re-sent statement a no-op.

## API work this needs

| Change | Size |
|---|---|
| `api_tokens` model, middleware accepts `fm_` tokens with scope check | ~150 lines + tests |
| `accounts.import_alias` + UI to show/regenerate the address | ~80 lines |
| (phase 2) `POST /imports/{bank}/email` raw MIME + notification parsers | per bank, ~150 lines + fixtures |

## Risks

- Banks change e-mail formats without notice: phase 2 parsers need fixtures from real (redacted) e-mails and
  an alert when a known sender yields 0 operations.
- Statements contain personal data: keep the mailbox on our server, delete mail after a successful import,
  never log attachment contents.
- A leaked plus-address lets someone try to send: DKIM allow-list still blocks them; aliases are rotatable.

## Open questions

- Which exact DKIM domains do PrivatBank and VST Bank sign with? Check `DKIM-Signature: d=` on real mails.
- Can Privat24 schedule a monthly statement e-mail, or is it a manual "send to e-mail" each time?
