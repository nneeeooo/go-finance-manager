# CI/CD

One workflow: `.github/workflows/ci.yml`.

```
push / PR ──► api: go vet, go test ./internal/... (Postgres 17 service) ─┐
          └─► ui:  npm ci, lint, test, build ──────────────────────────────┴─► image (api, ui): build
                                                                              └─ main / v* tag: push to GHCR
```

- **PRs** run tests and build the images without pushing.
- **main** pushes `ghcr.io/nneeeooo/go-finance-manager-{api,ui}` with tags `latest` and `sha-<short>`.
- **v\* tags** also push `X.Y.Z`.
- Image jobs `need` both test jobs: a red test never reaches `latest`.
- Dependabot (`.github/dependabot.yml`) opens one grouped PR a week each for Go, npm and Actions.

## Deploy (CD)

Pull-based, so GitHub needs no SSH key or network path to the server. The quadlets have `AutoUpdate=registry`.

Once on the server:

```sh
systemctl --user enable --now podman-auto-update.timer   # daily by default
# optional: check more often
systemctl --user edit podman-auto-update.timer           # [Timer] OnCalendar=*:0/15
```

If the GHCR packages are private, log in once so the timer can pull:
`podman login ghcr.io` (a PAT with `read:packages`).

- Deploy now: `podman auto-update` (or `systemctl --user restart finance-api finance-ui`).
- See what would update: `podman auto-update --dry-run`.
- `podman auto-update` rolls a unit back to the previous image if the restarted unit fails to start.

## Rollback by hand

Point the quadlet `Image=` at a `sha-<short>` tag, `systemctl --user daemon-reload`, restart the unit. Set it back
to `:latest` once main is fixed.

## Test environment needed by CI

`config.Load` exits when `APP_JWT_SECRET` is shorter than 32 characters, so CI sets one.
`AUTH_ISSUER` stays unset: handler tests cover password login, which SSO turns off. Locally, with SSO on in `.env`,
run `AUTH_ISSUER= go test ./internal/...`.
