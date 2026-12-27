# Outreach Console · V2

The primary React frontend for the College Outreach Automation System. Express
serves this app's production build (`f/dist`) at `/` with an SPA fallback.

## Run

```bash
npm install          # first time
npm run dev          # Vite dev server on :5174, proxies /api to localhost:5000
```

## Build (required for the backend to serve it)

```bash
npm run build        # tsc + vite → dist/
```

The backend serves `f/dist` first, falling back to `frontend/dist`, then the
legacy `public/` dashboard. Rebuild after frontend changes, then restart the
backend.

## Production auth

The console authenticates with a Supabase JWT (`Authorization: Bearer ...`).
The backend admin API key is server-side only and must never be embedded in
this bundle — anything `VITE_`-prefixed ships to every browser visitor.
Build with the public Supabase values only:

```bash
VITE_SUPABASE_URL=https://your-project.supabase.co VITE_SUPABASE_ANON_KEY=your-anon-key npm run build
```

In local dev, when no Supabase session exists, the app sends
`x-bypass-auth: true`; the backend honors it only when
`NODE_ENV=development` and `ALLOW_DEV_AUTH_BYPASS=true`.

## Pages

Dashboard · Pipeline · Import (CSV/XLSX/PDF/images with OCR) · People ·
Research (live enrichment: OpenAlex/Wikipedia/DuckDuckGo) · Personalization ·
Review · Outreach · Replies · Campaigns · Bulk Send · Settings

## Notes

- All pages run on live API data. The only remaining demo-data spots are the
  Settings integrations list, the sidebar activity feed, and the
  Personalization variant picker (flagged with TODOs in `src/lib/demo.ts`).
- The bundle is code-split per route; vendor chunks are long-cacheable.
