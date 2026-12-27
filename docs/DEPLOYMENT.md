# Deployment

## Runtime shape

- One long-running Node 24 process (`node src/server.js`) serving the
  Express API and the built `f/` frontend. The ingestion worker and other
  cron jobs run inside this process, so a purely serverless deploy will
  not drain the queue — use a container/VM/PaaS dyno that stays up.
- Database and auth: Supabase (Postgres). Migrations in `db/migrations/`
  are applied manually in the Supabase SQL editor, in filename order.
- Health check: `GET /health` (also `/api/health`) returns
  `{"status":"ok",...}` with no auth and no config details.
- Logs: production writes one JSON object per line to stdout. Ship stdout
  to your platform's log collector; do not rely on files in the container.

## Docker

```sh
docker build -t getjob-ai .
docker run --env-file .env -p 5000:5000 getjob-ai
curl -f http://127.0.0.1:5000/health
```

The image builds the frontend, installs production dependencies with
`npm ci --omit=dev`, runs as the non-root `node` user, and carries a
`HEALTHCHECK` against `/health`.

## Environment checklist

Copy `.env.example` and fill every value in the platform's secret store —
never commit a real `.env`. Production startup fails fast when required
values are missing or too weak.

Required in production:

- [ ] `NODE_ENV=production`
- [ ] `PORT` (platform-provided, default 5000)
- [ ] `BASE_URL` (public https origin)
- [ ] `CORS_ORIGINS` (exact frontend origins, comma-separated)
- [ ] `SUPABASE_URL`, `SUPABASE_SERVICE_KEY`, `SUPABASE_ANON_KEY`
- [ ] `ADMIN_API_KEY` (32+ random chars; rotate after first deploy)
- [ ] `UNSUBSCRIBE_JWT_SECRET` (32+ random chars)
- [ ] `WEBHOOK_SECRET` (32+ random chars)
- [ ] `ALLOW_DEV_AUTH_BYPASS` unset/false, `ENABLE_GMAIL_OAUTH_SETUP` unset/false

Feature-dependent: `OPENAI_API_KEY`, SMTP/Gmail settings, Airtable,
Apify and Composio keys — set only what the enabled features use.

Frontend build vars (`f/`): only public values may be baked into the
bundle. Never put an admin/service key in a `VITE_*` variable.

## Deploy sequence

1. CI green on the branch (backend tests + frontend lint/build).
2. Apply any new `db/migrations/*.sql` in the Supabase SQL editor
   **before** deploying code that needs them. Migrations are additive
   (`IF NOT EXISTS`); verify with the queries in the migration/PR notes.
3. Deploy the new image/release.
4. Smoke test: `GET /health` 200, login works, one authenticated
   `/api` call succeeds, logs show JSON lines with no startup errors.
5. Watch error rate and the ingestion queue (`ingestion_jobs` counts by
   status) for the first minutes.

## Rollback

- App: redeploy the previous image/release tag. Keep the last known-good
  tag recorded with each deploy; rollback is a redeploy, not a rebuild.
- Database: migrations are additive, so old code runs against the new
  schema. Do not drop new tables/columns during an incident rollback;
  clean up later in a separate, reviewed migration.
- Env: if a bad config caused the incident, fix the value in the secret
  store and restart; secret rotation (admin key, webhook secret) needs
  the matching caller updated in the same window.
- After rollback, repeat the smoke test and note the bad release so it
  is not redeployed unchanged.

## Backups

- Supabase: enable/verify scheduled backups (or PITR on paid plans) in
  the project settings; the free tier has limited retention, so also
  take a manual export before risky migrations:
  Dashboard → Database → Backups, or `pg_dump` with the connection string
  from Project Settings → Database (store the dump outside the repo).
- Test a restore at least once into a scratch project; an untested
  backup is a hope, not a backup.
- Secrets live in the platform secret store, not in backups of the repo.

## Cache policy (in code)

- `/api`, `/auth`, `/webhooks`, `/health`: `Cache-Control: no-store`.
- Hashed static assets (`name.<hash>.js/css/...`):
  `public, max-age=31536000, immutable`.
- HTML entry points: `no-cache` so a new deploy is picked up at once.
