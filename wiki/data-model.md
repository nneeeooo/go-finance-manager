# Data model

GORM models in `finance-api/internal/models`, created by `AutoMigrate` at start (no migration files). All ids are
UUIDv7 unless noted. Soft delete (`deleted_at`) on accounts, transactions, loans.

| Table | Key fields | Notes |
|---|---|---|
| `users` | email, role | `regular` or `admin` |
| `allowed_emails` | email, role | who may register, with which role |
| `sessions` | token_hash, refresh_token, expires_at | SSO browser sessions (cookie holds the token, DB its SHA-256) |
| `refresh_tokens`, `refresh_token_families` | | password-login refresh rotation (RFC 6819 reuse detection) |
| `accounts` | user_id, bank, external_id, currency, balance, credit_limit | one per card/account |
| `transactions` | account_id, bank_id, amount, currency, mcc, category, description, hold, occurred_at | operations |
| `loans` | payment, last_payment, payments_total, payments_paid, first_due | entered by hand |

## Conventions

- **Money:** `int64` minor units. `accounts.balance` is *own money*: negative means owed. Monobank reports balance
  including the credit limit; the API subtracts the limit before saving.
- **Currency:** ISO 4217 numeric (`980` UAH, `840` USD, `978` EUR, `985` PLN).
- **Banks:** `1` Monobank, `2` PrivatBank, `3` cash, `4` other, `5` VST Bank («Банк Власний Рахунок»).
- **external_id** on accounts: the bank's account id (Monobank account id). The old `monobank_account_id`
  column is no longer used: `Migrate` copies it into an empty `external_id` at start. Drop it by hand once every
  server has run that: `ALTER TABLE accounts DROP COLUMN monobank_account_id;`
- **monobank_verified** on accounts: the user's token has read this card; the webhook writes only to verified
  accounts. Cleared when `external_id` changes.
- **Deterministic transaction ids:** UUIDv8 = SHA-256 of
  - Monobank: `account_id:item_id:unix_time`
  - PrivatBank: `privatbank:account_id:wall_time_as_UTC:amount:description`
  - VST Bank: see `services.VstbankTransaction`
  Re-importing the same operation hits the same id and is upserted (hold, balance, amounts updated), never
  duplicated. Changing a formula duplicates every saved operation.
