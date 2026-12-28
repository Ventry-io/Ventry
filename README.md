This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Getting Started

For local development, copy [`.env.example`](.env.example) to `.env` if it does not exist.
Generate `BETTER_AUTH_SECRET` with `openssl rand -hex 32`. Keep existing secrets when updating a configuration.
[docs/environment.md](docs/environment.md) explains the variables, how to add one and how deployments check them.
The database and Redis URLs match the local Compose services. Set SMTP credentials for verification emails and password resets.

Generate the HTTPS certificates once, then choose a development host:

```bash
npm run certs:local:ca
npm run dev          # https://local.dev:3443 — use for Google OAuth
npm run dev:ventry   # https://ventry.localhost:3443
```

`npm run certs:local:ca` creates a local CA and a server certificate for `local.dev`, `ventry.localhost`, `localhost`, `127.0.0.1`, and `::1`. Trust `certs/ventry-local-ca.pem` in your OS or browser trust store once. Later runs reuse existing files; pass `-- --force` to replace them.

Both commands start the local Postgres and Redis containers (Docker required), then the HTTPS server. Open the URL matching your command. Stop the server before switching hosts; both use port 3443. `DEV_HOST` selects the hostname; it defaults to `local.dev`. The scripts set `BETTER_AUTH_URL`, `NEXTAUTH_URL`, and `DEV_URL` to the matching origin, overriding values in `.env`.

Add `127.0.0.1 local.dev` to your hosts file (Linux/macOS: `/etc/hosts`). `ventry.localhost` normally resolves to loopback automatically; add it to the same line if your system requires it.

For Google OAuth, use `npm run dev` and register these exact values in your Google OAuth client:

- Authorized JavaScript origin: `https://local.dev:3443`
- Authorized redirect URI: `https://local.dev:3443/api/auth/callback/google`

Set the matching `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` in `.env`. Google rejects `.localhost` domains; use `dev:ventry` for development without Google OAuth. Sessions belong to the selected host.

`npm run dev:run` starts only the HTTPS server, without containers or the local Redis override. `npm run dev:nossl` starts plain HTTP at `http://127.0.0.1:3000` for debugging.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Commit Messages

Install the commit message hook once per clone:

```bash
npm run hooks:install
```

Use `<type>(optional-scope)!: description`, for example `feat(crew): add departments`.
Allowed types: `feat`, `fix`, `chore`, `docs`, `style`, `refactor`, `perf`, `test`, `build`, `ci`, `revert`.
Git-generated merge and revert messages are accepted.

GitHub release automation rates `feat` as minor, `!` or `BREAKING CHANGE:` in the body as major,
and other types as patch. It ignores `chore(release)` commits.
Run `npm run test:hooks` to verify the hook.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Docker Deployment

Production builds use Webpack to avoid a Turbopack prerender error on OAuth callback routes. Recheck Turbopack when upgrading Next.js.

This repository ships a branch-based Docker deployment workflow:

- `dev` builds and pushes `harbor.m-loeffler.de/ventry:dev`, then updates `/docker/ventry/docker-compose.dev.yml`
- `main` builds and pushes `harbor.m-loeffler.de/ventry:main`, then updates `/docker/ventry/docker-compose.main.yml`

| Environment | Template | Target next to the Compose file |
| --- | --- | --- |
| Dev server | [`.dev.env.example`](.docker/.dev.env.example) | `.dev.env` |
| Production | [`.prod.env.example`](.docker/.prod.env.example) | `.prod.env` |
| [PR previews](docs/pr-previews.md) | [`app.env.example`](.docker/preview/app.env.example) | `app.env` shared by previews. `preview.sh` generates each instance's `.env`. |
| [Venuva PostgreSQL](docs/SELF_HOSTED_POSTGRES.md) | [`.env.example`](.docker/postgres/.env.example) | `.env` in the PostgreSQL stack |

Use the server templates for both Ventry and Venuva. Set the deployment's own URLs, trusted origins,
Turnstile keys and hostname, database and secrets. Keep env files private (`chmod 600`).
A deployment stops before migrations if a required variable is missing. The old container keeps serving.
`NEXT_PUBLIC_*` values are public and fixed at build time. Rebuild the image when changing them.
CI supplies the brand, Git commit, tag and build date.

Recommended database split:

- `main`: keep `DATABASE_URL` on the production schema, for example `...?schema=public`
- `dev`: use the same Postgres cluster only if needed, but isolate it with a separate schema such as `...?schema=dev`

Using a live copy of the production database for `dev` is a bad default. It increases the risk of accidental email sends, payment/webhook side effects, and destructive test changes. If you need realistic data, use a sanitized snapshot and restore it into the dev schema or a separate dev database.

GitHub Actions secrets for [deploy.yml](.github/workflows/deploy.yml)

- Registry access uses `HARBOR_REGISTRY`, `HARBOR_USER` and `HARBOR_PASSWORD`.
- SSH uses `DEPLOY_HOST`, `DEPLOY_USER` and `DEPLOY_SSH_PRIVATE_KEY`. Prefix each with `VENUVA_` for Venuva.
- `DEV_DATABASE_URL` and `MAIN_DATABASE_URL` are for the migrations of the Ventry stacks. Venuva migrates on its server with the stack's env file.
- Prefix the following build settings with `DEV_`, `MAIN_`, `VENUVA_DEV_` or `VENUVA_MAIN_` for the target deployment.

  | Setting | When needed |
  | --- | --- |
  | `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` | Required for Stripe payments. |
  | `BETTER_AUTH_URL` | Override the workflow default when the deployment URL differs. |

Expected Caddy routing on the server:

- `ventry.m-loeffler.de` -> `http://127.0.0.1:5000`
- `dev-ventry.m-loeffler.de` -> `http://127.0.0.1:5001`

Keep both ports bound to `127.0.0.1` so every request passes through Caddy. The sign-in and sign-up rate limits use the client address from the `X-Forwarded-For` header that Caddy sets. A client that reaches the app directly can send its own header and avoid the limit.

The app rejects `POST`, `PUT`, `PATCH` and `DELETE` requests to `/api` that a browser sent from another origin. It compares the `Origin` header with `X-Forwarded-Host`, or with `Host` when that header is absent. Caddy forwards `Host` unchanged by default. A proxy that rewrites `Host` must set `X-Forwarded-Host`.

Deployment prerequisites on the server:

- `/docker/ventry/.dev.env`
- `/docker/ventry/.prod.env`
- a running backend for `dev-ventry` on `127.0.0.1:5001`
- a running backend for `ventry` on `127.0.0.1:5000`

OAuth prerequisites:

- Google must include the exact redirect URI for each environment
- GitHub must allow the exact callback URL used by each environment
- the env file for each deployment must provide the correct `GOOGLE_*` and `GITHUB_*` credentials for that domain

## Cloudflare Turnstile

Login, registration, social sign-in and passkey login are protected by [Cloudflare Turnstile](https://developers.cloudflare.com/turnstile/). The server verifies the token before better-auth runs, so direct API calls cannot skip the check.

| Variable | Where | Purpose |
| --- | --- | --- |
| `TURNSTILE_ENABLED` | server env, required | `true` or `false`. Any other value blocks login and registration. |
| `TURNSTILE_SITE_KEY` | server env | Renders the widget. The server passes it to the page, so a change needs a restart but no new image. |
| `TURNSTILE_SECRET_KEY` | server env | Verifies tokens with Cloudflare. Never expose it to the client. |
| `TURNSTILE_HOSTNAMES` | server env | Comma-separated hostnames that a token must come from, for example `ventry.m-loeffler.de`. Matched exactly. |

- **Off:** set `TURNSTILE_ENABLED=false`, for example for local development.
- **On:** set `TURNSTILE_ENABLED=true` and the other three variables. A deployment with a missing one does not start.
- **Local development with Turnstile:** use Cloudflare's [test keys](https://developers.cloudflare.com/turnstile/troubleshooting/testing/). Site key `1x00000000000000000000AA` with secret `1x0000000000000000000000000000000AA` always passes, and site key `2x00000000000000000000AB` always fails. Set `TURNSTILE_HOSTNAMES=example.com`, the hostname that test tokens report.
- **Self-hosting:** create a widget in the Cloudflare dashboard for your domain and set all four variables in the server env file.

## Media storage (Supabase)

All media is uploaded through the app. Admins don't paste image URLs. There are two private buckets, and files are served through signed URLs.

| Bucket (env) | Holds | Path |
| --- | --- | --- |
| `SUPABASE_BANNERS_BUCKET_ID` (default `banners`) | Event assets | `events/<eventId>/banner/`: event banner<br>`events/<eventId>/page/`: page designer images and GIF posters<br>`events/<eventId>/fonts/`: custom WOFF2 fonts<br>`events/<eventId>/badges/`: badge backgrounds and layers |
| `SUPABASE_BUCKET_ID` | Personal data | `users/<userId>/`: profile pictures<br>`community/<eventId>/<userId>/`: community post images<br>`events/<eventId>/badge-photos/`: badge fallback photos |

- **Before an event exists:** banners uploaded from the create form go to `drafts/<adminId>/banner/`.
- **Deleting an event** removes its stored files too: `events/<id>/` in both buckets, `community/<id>/` and a banner still in `drafts/`. If storage fails, the deletion still succeeds and the error is logged.
- **Older uploads:** they stay in the flat `events/` folder and are not removed when their event is deleted, because they can't be matched to one event. Their signed URLs are stored in the database and still work, so don't move or delete them by hand.
- **Font MIME type:** the banners bucket must allow `font/woff2` if it restricts MIME types.

## Database Backup & Restore (1:1)

This project includes PostgreSQL-native backup/restore scripts for full database snapshots.

- Backup (custom dump):

```bash
npm run db:backup
```

- Restore from a dump:

```bash
npm run db:restore -- ./backups/postgres/db_YYYYMMDD_HHMMSS.dump
```

Requirements:

- `DATABASE_URL` must be set
- `pg_dump` and `pg_restore` must be installed

Notes:

- Dumps are written to `./backups/postgres` by default.
- `db:backup` also attempts a globals export (`roles/tablespaces`) when supported by your Postgres environment.
