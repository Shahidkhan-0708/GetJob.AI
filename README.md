# ⚡ CareerRizz (GetJob.AI)

**Live demo:** [get-jobai.vercel.app](https://get-jobai.vercel.app)

> **Job discovery, resume-to-role matching, and human-reviewed outreach**

CareerRizz is a full-stack career tool built on Express, Supabase (Postgres), and a React console. It discovers openings from ATS boards (Greenhouse, Lever, Ashby), stores them idempotently per user, helps draft personalized outreach with OpenAI, and sends rate-limited email campaigns only after human review. Gmail reply detection classifies inbound responses.

---

## 🚀 Key Highlights & Capabilities

### 1. 🔍 Autonomous Job Discovery & Ingestion
- **Direct ATS & Job Board Connectors**: Pre-built, rate-limited adapters for Greenhouse, Lever, and Ashby board APIs.
- **Idempotent Ingestion**: SHA-256 content hash of the normalized posting URL with a unique `(user_id, content_hash)` index, so repeated/concurrent scans cannot create duplicates.
- **Background Ingestion Queue**: Postgres-backed `ingestion_jobs` table claimed with `FOR UPDATE SKIP LOCKED` by a node-cron worker — exponential backoff, dead-letter state after max attempts, no Redis required.

### 2. 🧠 AI Deep Research & Company Intelligence
- **Automated Entity Research**: Scrapes and synthesizes company tech stack, recent funding, team culture, and recent news.
- **Evidence Extraction**: Identifies key hiring managers and company initiatives to supply verifiable facts for outreach generation.

### 3. 🎯 Resume & Candidate Vault
- **Candidate Vault**: Verified facts about the candidate used to answer application questions without inventing details.
- **Schema**: `pgvector` columns exist in the platform migration for future semantic matching; the deployed matching path today is keyword/rubric based, not embedding search.

### 4. ✍️ Hyper-Personalized AI Outreach & Drafting
- **Evidence-Backed Cover Letters & Pitches**: Uses OpenAI with structured outputs to draft outreach referencing researched company facts.
- **Human-in-the-Loop Approval Queue**: Drafts are reviewed and edited before dispatch. There is no autonomous sending or auto-apply on a fabricated match score.

### 5. 📬 Rate-Limited Email Dispatch & Reply Classification
- **SMTP Pipeline**: Built-in concurrency control, staggered delay jitter, daily sending caps, and tokenized one-click unsubscribe.
- **Gmail OAuth Inbound Tracking**: Monitors incoming inbox replies, threads them against campaigns, and runs LLM sentiment classification (Interested, Info Requested, Not Interested, Out of Office).

### 6. 💻 Premium UI Console (`f/`)
- Built with **React 19**, **Vite**, **TypeScript**, **Tailwind CSS v4**, and **Radix UI**.
- Supabase-backed data with JWT-authenticated API access.

---

## 🏗️ System Architecture

```text
┌─────────────────────────────────────────────────────────────────────────┐
│                           REACT 19 FRONTEND (f/)                        │
│  Dashboard · Opportunities · Applications · Review Queue · Intelligence │
└────────────────────────────────────┬────────────────────────────────────┘
                                     │ REST (Supabase JWT)
                                     ▼
                      ┌──────────────────────────────┐
                      │         EXPRESS API          │
                      │  Auth, RBAC, rate limiting,  │
                      │  Zod validation, CRUD routes │
                      └──────────────┬───────────────┘
                                     │
         ┌───────────────────────────┴───────────────────────────┐
         ▼                                                       ▼
┌──────────────────┐                                  ┌──────────────────────┐
│     SUPABASE     │                                  │   NODE-CRON WORKERS  │
│ Postgres + Auth  │◄────────────────────────────────►│ ingestion queue,     │
│ + RLS            │           reads/writes           │ outreach, replies    │
└──────────────────┘                                  └──────────┬───────────┘
                                                                 │
                                    ┌────────────────────────────┼────────────────────────────┐
                                    ▼                            ▼                            ▼
                         ┌────────────────────┐       ┌────────────────────┐       ┌────────────────────┐
                         │  DISCOVERY         │       │  RESEARCH          │       │  PERSONALIZATION   │
                         │ Greenhouse, Lever, │       │  Web sources +     │       │  OpenAI structured │
                         │ Ashby board APIs   │       │  OpenAI synthesis  │       │  outputs           │
                         └────────────────────┘       └────────────────────┘       └────────────────────┘

Note: apps-monorepo/ is an experimental Turborepo workspace (Fastify/BullMQ
sketches). It is not the deployed system and is not required to run the app.
```

---

## 📂 Repository Layout

```text
CareerRizz/
├── f/                           # Primary modern frontend (React 19 + Vite + TS + Tailwind v4)
│   ├── src/
│   │   ├── components/          # Reusable UI widgets, JobPicker, App Shell
│   │   ├── pages/               # Dashboard, Jobs, Applications, Intelligence, Replies
│   │   └── lib/                 # API clients, Supabase realtime hooks, Auth Context
│   └── vite.config.ts
│
├── src/                         # Core Node.js backend
│   ├── db/                      # Supabase client and query layers
│   ├── integrations/            # Gmail OAuth, Airtable, Brevo/Nodemailer SMTP
│   ├── jobs/                    # node-cron scheduled tasks (outreach, replies, sync)
│   ├── routes/                  # Express API routes (auth, outreach, jobs, reviews)
│   ├── services/                # Personalization, research, reply classification
│   └── server.js                # Server entry point
│
├── apps-monorepo/               # Experimental monorepo sketches (not deployed)
│   ├── apps/
│   │   ├── api/                 # Fastify gateway sketch
│   │   └── workers/             # BullMQ worker sketches
│   └── packages/
│       ├── agents/              # Matching, Research, and Application agents
│       ├── db/                  # Drizzle ORM schemas, Supabase & Redis clients
│       ├── llm-gateway/         # LiteLLM client wrapper & per-candidate budget governance
│       ├── shared-types/        # Shared Zod schemas & TypeScript types
│       └── sources/             # Modular job board adapters (Greenhouse, Lever, Ashby)
│
├── db/migrations/               # Sequential SQL migrations for Supabase Postgres
├── test/                        # Unit tests, failure injection, and end-to-end test suites
├── Autonomous job search architecture.md  # Detailed technical design specifications
└── README.md
```

---

## 🛠️ Technology Stack

| Layer | Technology | Purpose |
|---|---|---|
| **Frontend** | React 19, Vite, TypeScript, Tailwind CSS v4 | Interactive candidate portal and review console |
| **Backend API** | Node.js (ESM), Express | REST API, Supabase JWT auth, RBAC, rate limiting |
| **Database** | Supabase (Postgres) | Source of truth, Auth, Row-Level Security (RLS) |
| **AI / LLMs** | OpenAI | Research synthesis, personalization, reply classification |
| **Job Queue** | Postgres `ingestion_jobs` + `node-cron` | Discovery scans with backoff and dead-letter state; scheduled sends/replies |
| **Email & Delivery** | Nodemailer (SMTP) + Gmail OAuth | Rate-limited dispatch, thread tracking & reply ingestion |
| **Logging** | Winston | Structured application logging |

---

## ⚙️ Environment Configuration

Create a `.env` file in the root directory (based on `.env.example`). In production the server fails fast if required secrets are missing or shorter than 32 characters:

```bash
# Server & Environment
NODE_ENV=development
PORT=5000
BASE_URL=http://localhost:5000
ADMIN_API_KEY=your_secure_random_admin_api_key_at_least_32_chars  # server-side only, never VITE_-prefixed

# Supabase (Database & Auth)
SUPABASE_URL=https://your-project.supabase.co
SUPABASE_SERVICE_KEY=your_supabase_service_role_key

# OpenAI
OPENAI_API_KEY=sk-...
OPENAI_MODEL=gpt-4o

# SMTP Configuration (Outreach Sending)
SMTP_HOST=smtp-relay.brevo.com
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=your_smtp_username
SMTP_PASS=your_smtp_password
MAIL_FROM_EMAIL=outreach@yourdomain.com
MAIL_FROM_NAME="CareerRizz Outreach"

# Security & Tokens
UNSUBSCRIBE_JWT_SECRET=your_random_64_char_hex_secret
WEBHOOK_SECRET=your_random_webhook_secret

# Gmail OAuth (Inbound Reply Detection)
GMAIL_CLIENT_ID=your_google_client_id.apps.googleusercontent.com
GMAIL_CLIENT_SECRET=your_google_client_secret
GMAIL_REDIRECT_URI=http://localhost:5000/auth/google/callback
GMAIL_REFRESH_TOKEN=your_gmail_refresh_token

```

---

## 🚀 Getting Started

### 1. Clone & Install Dependencies

```bash
git clone https://github.com/Shahidkhan-0708/GetJob.AI.git
cd CareerRizz

# Install root dependencies
npm ci --ignore-scripts

# Install frontend dependencies
cd f && npm ci && cd ..
```

### 2. Apply Database Migrations

Open your **Supabase Dashboard → SQL Editor** and execute the migration files located in `db/migrations/` in numerical order:

1. `01_vector_init.sql`
2. `20240101000100_create_profiles_table.sql`
3. `20240101000110_add_linkedin_url_to_profiles.sql`
4. `20240101000200_create_enrichment_tables.sql`
5. `20240101000300_create_personalization_tables.sql`
6. `20240101000400_add_research_state.sql`
7. `20240101000600_modify_outreach_records.sql`
8. `20240101000700_add_linkedin_url.sql`
9. `20240101000800_create_user_profiles_rbac.sql`
10. `20240101000900_create_job_search_tables.sql`
11. `20240101001000_create_resumes_table.sql`
12. `20240101001100_create_job_search_platform_tables.sql`
13. `20240101001200_create_candidate_vault_table.sql`
14. `20240101001300_ingestion_jobs.sql`

### 3. Run Development Environment

**Terminal A (Backend API):**
```bash
npm run dev
# Starts backend with hot-reload on http://localhost:5000
```

**Terminal B (Frontend Console):**
```bash
cd f
npm run dev
# Starts Vite dev server on http://localhost:5174 (proxies /api -> :5000)
```

Visit **`http://localhost:5174`** to open the CareerRizz UI.

---

## 📦 Experimental Monorepo (Not Deployed)

`apps-monorepo/` contains Turborepo/Fastify/BullMQ design sketches. It is
not wired into the deployed Express app, has no installed dependencies in
this repo, and is kept for reference only.

---

## 📊 Benchmarks

Ingestion queue benchmark (`scripts/benchmark_ingestion.mjs`): enqueues 50
`ingestion_jobs`, claims them from 5 parallel workers through the
`claim_ingestion_job` RPC (FOR UPDATE SKIP LOCKED) measuring per-claim
P50/P95 latency, asserts zero double-claims, proves dedupe by upserting the
same 50 `jobs` rows twice with `content_hash` + `ignoreDuplicates`
(second pass must insert 0), checks 3 exhausted jobs reach `dead_letter`
(simulated handler failure; claim and transition are real), then deletes
all benchmark rows. It refuses to run while other due jobs are queued,
because claiming is global.

```bash
SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... BENCHMARK_USER_ID=... \
  node scripts/benchmark_ingestion.mjs
```

`BENCHMARK_USER_ID` must be an existing `auth.users` id — use a dedicated
benchmark user. Results print as JSON.

**Measured 22 Dec 2026** against the live Supabase database (SQL editor
run of the same benchmark steps):

| Metric | Result |
| --- | --- |
| Jobs claimed | 50 |
| Distinct jobs claimed (double-claims) | 50 (0) |
| Claim latency P50 | 0.160 ms |
| Claim latency P95 | 0.433 ms |
| Claim latency max | 6.634 ms |
| Dedupe: jobs stored after two passes | 50 |
| Dedupe: duplicate rows inserted | 0 |
| Exhausted jobs reaching `dead_letter` | 3 |
| Benchmark rows left after cleanup | 0 |

Method note, honestly: claims were measured sequentially inside Postgres
via the `claim_ingestion_job` RPC in the SQL editor, rotating 5 worker
ids — these are in-database claim latencies, not parallel network
workers. For a parallel run over the network, use
`scripts/benchmark_ingestion.mjs` with a service-role key as shown above;
its numbers will be higher and are not claimed here until measured.

---

## 🧪 Testing & Verification

```bash
# Run unit & API test suites
npm test

# Run syntax check across backend files
node --check src/server.js

# Frontend lint + build
cd f && npm run lint && npm run build
```

---

## 🔒 Security & Privacy

- **Auth**: Browser console uses Supabase JWTs. The admin API key is a
  server-side credential for cron/manual triggers and is never shipped in
  a frontend bundle.
- **Fail-fast config**: Production startup refuses missing or short
  (<32 chars) secrets; there are no hardcoded fallback secrets.
- **Dev bypass**: `x-bypass-auth` works only with `NODE_ENV=development`
  and `ALLOW_DEV_AUTH_BYPASS=true`.
- **Hardening**: Security headers, CORS allowlist (`CORS_ORIGINS`),
  per-IP rate limiting, 1mb JSON body limit.
- **Row-Level Security (RLS)**: User-scoped tables (jobs, applications,
  ingestion queue) restrict rows to their owner.
- **Human approval**: Outreach drafts and applications require human
  review; the autopilot discovers and saves jobs but does not auto-apply.

## 📄 License

MIT License. Built with ❤️ for autonomous career acceleration.
