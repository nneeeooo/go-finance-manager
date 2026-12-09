# Imports

All imports land in an account the user owns and upsert by deterministic id (see [Data model](data-model.md)), so
any import can be repeated safely.

## PrivatBank and VST Bank: .xlsx statements

- UI: Import page → bank tab. Drop one or several `.xlsx` files, pick the account (auto-picked when the bank has
  one), a dry run starts by itself and shows "N new of M" with a preview, then **Import N new**.
- API: `POST /api/v1/imports/{privatbank|vstbank}` multipart: `account_id`, repeated `file`; `?dry_run=true`
  previews. 10 MB per request. Overlapping statements count each operation once.
- VST Bank statements also carry the credit limit and balance; they are applied only when no newer operation is
  already saved.
- Where to get the file: Privat24 → card → Statement → Excel. VST Bank: «Виписка по рахунку» → Excel.

## Monobank: API fetch

- The user pastes a personal token from api.monobank.ua; it is used for that request only and never stored
  (admins may leave it empty to use `MONOBANK_TOKEN`).
- `POST /imports/monobank/accounts` lists the token's cards and marks the ones already linked.
- `POST /imports/monobank` starts a background job: "new operations" (from 3 days before the newest saved one) or
  a date range. Monobank allows one statement call a minute and 31 days + 1 h per call, so a range is cut into
  windows (max 24 ≈ 2 years). `GET` polls progress, `DELETE` cancels.
- The job lives in process memory: a restart loses its progress (windows already saved stay saved).

## Monobank: webhook

`/api/v1/webhooks/monobank` receives live purchases. Register it with
`MONOBANK_WEBHOOK_SECRET=<server's secret> bun scripts/register_monobank_webhook.ts https://<host>/api/v1/webhooks/monobank`:
the script adds `?token=` and refuses to run without the secret.

- Off (404) unless `MONOBANK_WEBHOOK_SECRET` is set. Register the URL with `?token=<secret>`: Monobank can only call a
  fixed URL. That path is left out of both request logs (Go and nginx) so the secret is not written there.
- The accounts are found only by their Monobank account id (`external_id`); a card linked by several users is
  saved to each of them.
- Only **verified** accounts get webhook purchases (`accounts.monobank_verified`): the user's own token has read the
  card, through **Show cards** on the Import page or a statement fetch. A card id typed in by hand, or changed later,
  stays unverified until then, so knowing someone's card id is not enough to receive their purchases. Accounts
  linked before this existed were marked verified once by `Migrate`. Unknown ids answer 200 "ignored" (non-200
  makes Monobank retry); there is no guessing, which once put purchases into another user's account.
- The balance is set only when no newer operation of that account is saved, so a late retry cannot roll it back.

## Planned

E-mail statements through n8n: [plan](email-import-plan.md).
