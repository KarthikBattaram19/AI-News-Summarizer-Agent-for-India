# Phase-Wise Implementation Plan — AI News Summary Agent for India

> **Based on:** `Docs/architecture.md` (v1.0) · `Docs/Context.txt`
> **Last revised:** 2026-07-26
> **Deployment target:** Frontend + Backend → **Vercel** · AI Pipeline → **n8n** (Cloud or self-hosted)
> **Stack:** Next.js 14 (App Router) · TypeScript · Vercel KV (Upstash Redis) · n8n

---

## Phase Map

| Phase | Name | Key Outcome |
|-------|------|-------------|
| [0](#phase-0--foundation--tooling) | Foundation & Tooling | Repo, accounts, schema contract locked |
| [1](#phase-1--n8n-pipeline-local) | n8n Pipeline (Local) | Full pipeline runs locally, produces valid briefing JSON |
| [2](#phase-2--backend-api--vercel-kv) | Backend API + Vercel KV | API routes deployed on Vercel, briefing stored in KV |
| [3](#phase-3--frontend-on-vercel) | Frontend on Vercel | Public website deployed, reads live briefing from Vercel |
| [4](#phase-4--end-to-end-integration) | End-to-End Integration | n8n Cloud pushes to Vercel API; full production loop live |
| [5](#phase-5--hardening) | Hardening | Per-source adapters, two-step LLM, CI/CD, concurrency safety |
| [6](#phase-6--quality--enrichment) | Quality & Enrichment | History, regression tests, enrichment, monitoring |

---

## Final Architecture on Vercel

```
┌─────────────────────────────────────────────────────────────────┐
│                         PRODUCTION                              │
│                                                                 │
│  ┌─────────────────────┐          ┌──────────────────────────┐  │
│  │  n8n Cloud / VPS    │          │  Vercel Project          │  │
│  │  (AI Agent)         │          │                          │  │
│  │                     │  PUT     │  /api/briefing   (route) │  │
│  │  Schedule → Fetch   │─────────▶│  /api/health     (route) │  │
│  │  → Parse → Dedup    │  Bearer  │  /api/briefing/  (route) │  │
│  │  → LLM → Format     │  Token   │    history               │  │
│  │  → Publish          │          │                          │  │
│  └─────────────────────┘          │  Vercel KV (Upstash)     │  │
│                                   │  └─ latest-briefing      │  │
│                                   │  └─ briefing-history     │  │
│                                   │                          │  │
│                                   │  Next.js Frontend        │  │
│                                   │  └─ / (Briefing Page)    │  │
│                                   │  └─ /history (optional)  │  │
│                                   └──────────────────────────┘  │
└─────────────────────────────────────────────────────────────────┘
```

**Why Vercel for backend + frontend:**
- Zero server management; serverless API routes scale automatically
- Vercel KV (Upstash Redis) provides sub-millisecond reads — ideal for the hot `GET /api/briefing/latest` path
- On-demand ISR revalidation lets n8n invalidate the cached briefing page the moment it publishes
- Preview deployments on every PR for safe iteration
- Single repo, single deploy — frontend and backend API in one Next.js project

---

## Monorepo Layout

```
india-news-agent/                    ← GitHub repo root
├── .github/
│   └── workflows/
│       ├── ci.yml                   # Lint + test on every PR
│       └── deploy.yml               # Vercel preview / production deploy
├── app/                             ← Next.js App Router root
│   ├── page.tsx                     # Briefing home page
│   ├── history/
│   │   └── page.tsx                 # Briefing history page (Phase 6)
│   ├── api/
│   │   ├── briefing/
│   │   │   ├── route.ts             # GET latest + PUT publish
│   │   │   ├── history/
│   │   │   │   └── route.ts         # GET history list
│   │   │   └── [runId]/
│   │   │       └── route.ts         # GET specific briefing
│   │   └── health/
│   │       └── route.ts             # GET health check
│   ├── components/
│   │   ├── BriefingPage.tsx
│   │   ├── CategorySection.tsx
│   │   ├── StatusBar.tsx
│   │   ├── SourceLink.tsx
│   │   ├── ErrorBanner.tsx
│   │   └── LoadingSkeleton.tsx
│   └── lib/
│       ├── kv.ts                    # Vercel KV adapter
│       ├── schema.ts                # Briefing TypeScript types
│       ├── validate.ts              # AJV schema validation
│       └── auth.ts                  # Bearer token check
├── n8n/
│   ├── workflows/                   # Exported n8n workflow JSON
│   └── function-nodes/
│       ├── parsers/
│       │   ├── ndtv.js
│       │   ├── toi.js
│       │   ├── indiatoday.js
│       │   ├── ht.js
│       │   └── indianexpress.js
│       ├── dedup.js
│       ├── normalize.js
│       └── build-briefing.js
├── shared/
│   └── briefing-schema.json         # JSON Schema (AJV)
├── public/
│   └── favicon.ico
├── next.config.ts
├── vercel.json
├── tsconfig.json
├── package.json
└── .env.example
```

> **Single project:** Frontend pages and backend API routes live inside the same Next.js app and deploy to the same Vercel project. No separate backend repo needed.

---

## Phase 0 — Foundation & Tooling

**Goal:** Every account, tool, and configuration decision is in place before writing production code.

**Definition of done:** A blank Next.js app deploys to Vercel successfully; n8n instance is running; all credentials are stored in the right places.

---

### 0.1 Accounts & Services

| Service | Action | Notes |
|---------|--------|-------|
| **GitHub** | Create private repo `india-news-agent` | Enable branch protection on `main` |
| **Vercel** | Create account at vercel.com; install GitHub integration | Free Hobby plan is sufficient for Phase 1–4 |
| **n8n** | Sign up for n8n Cloud (Starter) **or** install n8n locally via `npx n8n` | Local preferred for development; Cloud needed for production scheduling |
| **OpenAI / Anthropic** | Obtain API key with sufficient quota | Store in n8n credential store only |
| **Upstash** | Create free Upstash Redis database **or** use Vercel KV (which uses Upstash internally) | Will be connected to Vercel in Phase 2 |

### 0.2 Local Toolchain

```bash
# Required versions
node --version   # ≥ 20 LTS
npm --version    # ≥ 10
npx vercel --version  # Install Vercel CLI: npm i -g vercel
```

Install Vercel CLI and log in:

```bash
npm install -g vercel
vercel login       # Authenticate with GitHub
```

### 0.3 Repo & Project Bootstrap

```bash
# Bootstrap Next.js app in repo root
npx create-next-app@latest . \
  --typescript \
  --tailwind \
  --eslint \
  --app \
  --no-src-dir \
  --import-alias "@/*"

# Create directory structure
mkdir -p app/api/briefing/history
mkdir -p app/api/briefing/\[runId\]
mkdir -p app/api/health
mkdir -p app/components
mkdir -p app/lib
mkdir -p n8n/workflows
mkdir -p n8n/function-nodes/parsers
mkdir -p shared
```

### 0.4 Link Vercel Project

```bash
vercel link        # Creates .vercel/project.json (gitignored)
```

This connects the local repo to a Vercel project. From this point:
- `git push origin main` → automatic Vercel production deploy
- `git push origin feature/*` → Vercel preview deploy with unique URL

### 0.5 Lock the Briefing JSON Contract

Create `shared/briefing-schema.json` before any API code is written. This is the contract between n8n and the frontend.

```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "$id": "briefing-schema",
  "type": "object",
  "required": ["schemaVersion","generatedAt","lastUpdated","timezone","runId","sourcesUsed","stats","categories"],
  "properties": {
    "schemaVersion": { "type": "string", "enum": ["1.0"] },
    "title":         { "type": "string" },
    "generatedAt":   { "type": "string", "format": "date-time" },
    "lastUpdated":   { "type": "string", "format": "date-time" },
    "timezone":      { "type": "string", "enum": ["Asia/Kolkata"] },
    "runId":         { "type": "string", "minLength": 36, "maxLength": 36 },
    "sourcesUsed": {
      "type": "array",
      "items": {
        "type": "object",
        "required": ["id","name","url"],
        "properties": {
          "id":   { "type": "string" },
          "name": { "type": "string" },
          "url":  { "type": "string", "format": "uri" }
        }
      }
    },
    "stats": {
      "type": "object",
      "required": ["articlesFetched","articlesAfterDedup","categoriesWithContent","failedSources"],
      "properties": {
        "articlesFetched":        { "type": "integer", "minimum": 0 },
        "articlesAfterDedup":     { "type": "integer", "minimum": 0 },
        "categoriesWithContent":  { "type": "integer", "minimum": 0 },
        "failedSources":          { "type": "array", "items": { "type": "string" } }
      }
    },
    "categories": {
      "type": "array",
      "items": {
        "type": "object",
        "required": ["id","name","summary"],
        "properties": {
          "id":   { "type": "string", "enum": ["politics","sports","business","technology","entertainment","world","health","education","crime","weather"] },
          "name": { "type": "string" },
          "summary": {
            "type": "array",
            "items": {
              "type": "object",
              "required": ["text","sources"],
              "properties": {
                "text": { "type": "string", "minLength": 10 },
                "sources": {
                  "type": "array",
                  "minItems": 1,
                  "items": {
                    "type": "object",
                    "required": ["title","url","sourceName"],
                    "properties": {
                      "title":       { "type": "string" },
                      "url":         { "type": "string", "format": "uri" },
                      "sourceName":  { "type": "string" },
                      "publishedAt": { "type": ["string","null"] }
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
  }
}
```

Create `app/lib/schema.ts` with the matching TypeScript types:

```ts
// app/lib/schema.ts
export interface BriefingSource { id: string; name: string; url: string; }
export interface ArticleSource  { title: string; url: string; sourceName: string; publishedAt: string | null; }
export interface SummaryBullet  { text: string; sources: ArticleSource[]; }
export interface BriefingCategory { id: string; name: string; summary: SummaryBullet[]; }
export interface BriefingStats    { articlesFetched: number; articlesAfterDedup: number; categoriesWithContent: number; failedSources: string[]; }

export interface Briefing {
  schemaVersion: '1.0';
  title:         string;
  generatedAt:   string;
  lastUpdated:   string;
  timezone:      'Asia/Kolkata';
  runId:         string;
  sourcesUsed:   BriefingSource[];
  stats:         BriefingStats;
  categories:    BriefingCategory[];
}

export const CATEGORY_DISPLAY_ORDER = [
  'politics','world','business','technology',
  'sports','entertainment','health','education','crime','weather'
] as const;
```

### 0.6 .env.example

```bash
# .env.example — copy to .env.local for local development
# Never commit .env.local

# Auth
PUBLISH_SECRET=replace-with-min-32-char-random-string

# Vercel KV — paste from Vercel dashboard "Storage" tab (Phase 2)
KV_URL=
KV_REST_API_URL=
KV_REST_API_TOKEN=
KV_REST_API_READ_ONLY_TOKEN=

# Frontend (auto-set by Vercel in production)
NEXT_PUBLIC_API_URL=http://localhost:3000

# n8n — set in n8n credential store, not here
# OPENAI_API_KEY=
# BACKEND_URL=
```

### 0.7 next.config.ts & vercel.json

```ts
// next.config.ts
import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  // Allow images from Indian news sites for og:image
  images: {
    remotePatterns: [
      { hostname: '*.ndtv.com' },
      { hostname: '*.indiatoday.in' },
      { hostname: '*.timesofindia.com' },
      { hostname: '*.hindustantimes.com' },
      { hostname: '*.indianexpress.com' },
    ],
  },
};

export default nextConfig;
```

```json
// vercel.json
{
  "headers": [
    {
      "source": "/api/briefing/latest",
      "headers": [
        { "key": "Access-Control-Allow-Origin",  "value": "*" },
        { "key": "Access-Control-Allow-Methods", "value": "GET, OPTIONS" },
        { "key": "Cache-Control", "value": "public, s-maxage=60, stale-while-revalidate=300" }
      ]
    },
    {
      "source": "/api/briefing",
      "headers": [
        { "key": "Access-Control-Allow-Origin",  "value": "*" },
        { "key": "Access-Control-Allow-Methods", "value": "PUT, OPTIONS" }
      ]
    }
  ]
}
```

**Phase 0 acceptance criteria**
- [ ] GitHub repo exists with `main` branch protection
- [ ] `npx next dev` runs locally at `http://localhost:3000`
- [ ] `vercel` CLI links to the Vercel project
- [ ] A blank page deploys successfully to Vercel production URL
- [ ] `shared/briefing-schema.json` is committed
- [ ] `.env.example` documents all required variables
- [ ] n8n instance is accessible (local or Cloud)

---

## Phase 1 — n8n Pipeline (Local)

**Goal:** Build and test the complete n8n AI Agent pipeline locally. Output: valid briefing JSON posted to a local API endpoint.

**Definition of done:** Running the n8n workflow manually produces a valid JSON briefing that passes schema validation, with at least 2 news sources and 3 categories.

---

### 1.1 Local n8n Setup

```bash
# Start n8n locally
npx n8n

# n8n UI available at http://localhost:5678
```

Add credentials in n8n UI (Settings → Credentials):
- **OpenAI API** credential with your key
- **Header Auth** credential named `PublishToken` with value = `PUBLISH_SECRET` from `.env.local`

### 1.2 Workflow: Trigger & Config Node

**Node 1 — Schedule Trigger**
- Interval: Every 1 hour
- Timezone: `Asia/Kolkata`

**Node 2 — Manual Trigger**
- Connects to same downstream node as Schedule
- Used for all development testing

**Node 3 — Config (Set node)**

Set these values:

```json
{
  "sources": [
    { "id": "ndtv",          "name": "NDTV",           "url": "https://feeds.feedburner.com/NDTV-News",                      "mode": "rss" },
    { "id": "toi",           "name": "Times of India", "url": "https://timesofindia.indiatimes.com/rssfeedstopstories.cms", "mode": "rss" },
    { "id": "indianexpress", "name": "Indian Express", "url": "https://indianexpress.com/section/india/",                   "mode": "html" }
  ],
  "maxArticlesPerSource": 15,
  "tokenBudgetPerArticle": 800,
  "backendUrl": "http://localhost:3000"
}
```

### 1.3 Workflow: Fetch Loop

**Node 4 — Loop Over Items** (SplitInBatches node)
- Iterates over `sources` array, one source at a time

**Node 5 — HTTP Request** (fetch)
- URL: `{{ $json.url }}`
- Method: GET
- Timeout: 15 000 ms
- User-Agent header: `IndiaNewsSummaryBot/1.0 (+https://your-domain.com)`
- On error: **Continue** (do not fail workflow)
- Save response body + status code to output

**Node 6 — IF node** (Fetch OK?)
- Condition: `{{ $json.statusCode >= 200 && $json.statusCode < 300 }}`
- True → Node 7 (Parse)
- False → Node 8 (Log failure)

**Node 7 — Code node** (Parse + Normalize)

Save to `n8n/function-nodes/parsers/ndtv.js` and paste into the Code node. For Phase 1, start with RSS parsing:

```js
// Handles RSS feeds (NDTV, TOI)
// Input: $input.item = { sourceId, sourceName, url, mode, body (raw RSS XML) }
const crypto = require('crypto');

function hashUrl(url) {
  return crypto.createHash('sha256').update(url).digest('hex').slice(0, 16);
}

function cleanText(str = '') {
  return str
    .replace(/<[^>]+>/g, '')          // strip HTML tags
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 800);                   // token budget
}

function parseRss(xmlBody, sourceId, sourceName, sourceUrl) {
  const itemRegex = /<item>([\s\S]*?)<\/item>/g;
  const articles = [];
  let match;

  while ((match = itemRegex.exec(xmlBody)) !== null) {
    const item = match[1];
    const getTag = (tag) => {
      const m = item.match(new RegExp(`<${tag}[^>]*><!\\[CDATA\\[([\\s\\S]*?)\\]\\]></${tag}>|<${tag}[^>]*>([\\s\\S]*?)</${tag}>`));
      return m ? (m[1] || m[2] || '').trim() : '';
    };

    const title = cleanText(getTag('title'));
    const url   = getTag('link').trim() || getTag('guid').trim();
    if (!title || !url) continue;

    articles.push({
      id:          hashUrl(url),
      title,
      url,
      canonicalUrl: url,
      publishedAt:  getTag('pubDate') || null,
      snippet:      cleanText(getTag('description')).slice(0, 300),
      content:      cleanText(getTag('description')),
      sourceName,
      sourceId,
      fetchedAt:    new Date().toISOString(),
    });
  }

  return articles.slice(0, 15); // maxArticlesPerSource
}

const { sourceId, sourceName, url: sourceUrl, mode } = $input.item.json.sourceConfig;
const body = $input.item.json.body;

const articles = mode === 'rss'
  ? parseRss(body, sourceId, sourceName, sourceUrl)
  : []; // HTML parsers added in Phase 5

return articles.map(a => ({ json: a }));
```

**Node 8 — Code node** (Log failure)

```js
// Collect failed source info for stats
return [{
  json: {
    failedSource: $input.item.json.sourceConfig.id,
    error: $input.item.json.errorMessage || 'Unknown fetch error'
  }
}];
```

### 1.4 Workflow: Merge & Deduplicate

**Node 9 — Merge node** — Merge all parsed articles + failure logs into one stream

**Node 10 — Code node** (Deduplicate — URL-level for Phase 1)

```js
// n8n/function-nodes/dedup.js
const items  = $input.all();
const articles = items.map(i => i.json).filter(i => i.url); // filter out failure logs
const failures = items.map(i => i.json).filter(i => i.failedSource);

const seen = new Set();
const unique = articles.filter(a => {
  const key = a.canonicalUrl || a.url;
  if (seen.has(key)) return false;
  seen.add(key);
  return true;
});

return [{
  json: {
    articles: unique,
    stats: {
      articlesFetched:    articles.length,
      articlesAfterDedup: unique.length,
      failedSources:      failures.map(f => f.failedSource),
    }
  }
}];
```

### 1.5 Workflow: AI — One-Shot Categorize + Summarize (MVP)

**Node 11 — OpenAI Chat Model node** (or HTTP Request to LLM API)

- Model: `gpt-4o`
- Temperature: 0.2
- Response format: JSON object
- System message:

```
You are an AI news summarization assistant for India.
Respond ONLY with valid JSON. No markdown, no explanation.
```

- User message:

```
Given the following Indian news articles, categorize each and produce concise summaries.

Valid category IDs (use exactly): politics | sports | business | technology | entertainment | world | health | education | crime | weather

Rules:
1. Use ONLY the provided article text. Do not invent facts.
2. 3–5 bullet points per category.
3. Every bullet must cite at least one source (title + url + sourceName).
4. Neutral, factual language. No sensational wording.
5. Skip categories with no articles. Do not include empty arrays.
6. Avoid duplicate bullets for the same story.

Return this JSON shape exactly:
{
  "categories": [
    {
      "id": "<categoryId>",
      "name": "<Display Name>",
      "summary": [
        {
          "text": "<concise factual bullet>",
          "sources": [{ "title": "...", "url": "...", "sourceName": "...", "publishedAt": "..." }]
        }
      ]
    }
  ]
}

Articles:
{{ JSON.stringify($json.articles.map(a => ({ id: a.id, title: a.title, url: a.url, sourceName: a.sourceName, snippet: a.snippet, publishedAt: a.publishedAt }))) }}
```

### 1.6 Workflow: Build & Validate Briefing JSON

**Node 12 — Code node** (Build Briefing)

```js
// n8n/function-nodes/build-briefing.js
const { articles, stats } = $('Deduplicate').first().json;
const llmOutput = JSON.parse($input.item.json.message?.content || $input.item.json.choices?.[0]?.message?.content);

const briefing = {
  schemaVersion: '1.0',
  title:         'India News Summary',
  generatedAt:   new Date().toISOString(),
  lastUpdated:   new Date().toISOString(),
  timezone:      'Asia/Kolkata',
  runId:         crypto.randomUUID(),
  sourcesUsed:   [...new Set(articles.map(a => a.sourceId))].map(id => {
    const a = articles.find(x => x.sourceId === id);
    return { id, name: a.sourceName, url: '' };
  }),
  stats: {
    ...stats,
    categoriesWithContent: llmOutput.categories?.length ?? 0,
  },
  categories: llmOutput.categories ?? [],
};

// Basic validation: must have at least 1 category
if (!briefing.categories.length) throw new Error('LLM returned 0 categories — aborting');

return [{ json: briefing }];
```

### 1.7 Workflow: Publish to Local Backend

**Node 13 — HTTP Request node** (Publish)

```
Method:  PUT
URL:     {{ $('Config').first().json.backendUrl }}/api/briefing
Headers:
  Content-Type:  application/json
  Authorization: Bearer {{ $credentials.PublishToken.value }}
Body:    {{ JSON.stringify($json) }}
Timeout: 10 000 ms
```

On error: Continue — log failure, do not re-throw (previous briefing is preserved in store).

**Node 14 — IF node** (Publish OK?)
- True (2xx): End workflow with SUCCESS log
- False: Log error + alert (Phase 5)

### 1.8 Export Workflow JSON

After building in n8n UI:
- Menu → Download → save to `n8n/workflows/india-news-agent-v1.json`
- Commit to Git — this is the source of truth for the workflow

**Phase 1 acceptance criteria**
- [ ] Manual trigger runs and completes without errors
- [ ] At least 2 RSS sources return parsed articles
- [ ] LLM returns valid JSON with ≥ 3 non-empty categories
- [ ] `buildBriefing` produces a JSON object matching `shared/briefing-schema.json`
- [ ] One failed source doesn't abort the run
- [ ] Workflow JSON exported and committed to `n8n/workflows/`

---

## Phase 2 — Backend API + Vercel KV

**Goal:** Build the API routes in Next.js, connect Vercel KV as the store, and deploy the backend to Vercel. n8n will be able to publish briefings to `https://your-app.vercel.app/api/briefing`.

**Definition of done:** `curl -X PUT https://your-app.vercel.app/api/briefing -H "Authorization: Bearer ..." -d '{...}'` returns 200 and `GET /api/briefing/latest` returns the stored briefing.

---

### 2.1 Install Dependencies

```bash
npm install @vercel/kv ajv ajv-formats
npm install -D @types/node
```

### 2.2 Vercel KV — Provision & Connect

**In Vercel Dashboard:**
1. Open your project → **Storage** tab → **Create Database** → **KV**
2. Name it `india-news-kv`
3. Region: Choose closest to your n8n host (e.g., `sin1` for Singapore / South Asia)
4. Click **Connect to Project** → select your project → environment: **Production + Preview + Development**
5. Vercel automatically adds `KV_URL`, `KV_REST_API_URL`, `KV_REST_API_TOKEN`, `KV_REST_API_READ_ONLY_TOKEN` to your project's environment variables

**Pull env vars to local:**

```bash
vercel env pull .env.local
```

This populates your local `.env.local` with real KV credentials for local development.

### 2.3 KV Adapter

```ts
// app/lib/kv.ts
import { kv } from '@vercel/kv';
import type { Briefing } from './schema';

const LATEST_KEY   = 'briefing:latest';
const HISTORY_KEY  = 'briefing:history';   // Redis sorted set, score = generatedAt epoch ms
const MAX_HISTORY  = 168;                   // 1 week of hourly runs

export async function getLatestBriefing(): Promise<Briefing | null> {
  return kv.get<Briefing>(LATEST_KEY);
}

export async function saveLatestBriefing(briefing: Briefing): Promise<void> {
  const score = new Date(briefing.generatedAt).getTime();

  // Atomic: pipeline runs both commands in one round-trip
  const pipeline = kv.pipeline();
  pipeline.set(LATEST_KEY, briefing);
  pipeline.zadd(HISTORY_KEY, { score, member: briefing.runId });
  pipeline.set(`briefing:run:${briefing.runId}`, briefing, { ex: 60 * 60 * 24 * 8 }); // 8-day TTL
  await pipeline.exec();

  // Trim history to MAX_HISTORY entries (remove oldest)
  await kv.zremrangebyrank(HISTORY_KEY, 0, -(MAX_HISTORY + 1));
}

export async function getHistoryList(limit = 24): Promise<Array<{ runId: string; score: number }>> {
  // Returns most recent first
  const members = await kv.zrange(HISTORY_KEY, 0, limit - 1, { rev: true, withScores: true });
  const result: Array<{ runId: string; score: number }> = [];
  for (let i = 0; i < members.length; i += 2) {
    result.push({ runId: members[i] as string, score: members[i + 1] as number });
  }
  return result;
}

export async function getBriefingByRunId(runId: string): Promise<Briefing | null> {
  return kv.get<Briefing>(`briefing:run:${runId}`);
}
```

### 2.4 Auth Helper

```ts
// app/lib/auth.ts
export function checkPublishAuth(request: Request): boolean {
  const auth  = request.headers.get('authorization') ?? '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  const secret = process.env.PUBLISH_SECRET;
  if (!secret || secret.length < 32) throw new Error('PUBLISH_SECRET not configured');
  return token === secret;
}
```

### 2.5 Schema Validation Helper

```ts
// app/lib/validate.ts
import Ajv from 'ajv';
import addFormats from 'ajv-formats';
import schema from '@/shared/briefing-schema.json';

const ajv = new Ajv({ strict: false });
addFormats(ajv);
const validate = ajv.compile(schema);

export function validateBriefing(data: unknown): { valid: boolean; errors: string } {
  const valid = validate(data) as boolean;
  return {
    valid,
    errors: valid ? '' : ajv.errorsText(validate.errors),
  };
}
```

### 2.6 API Routes

#### `GET /api/health`

```ts
// app/api/health/route.ts
import { NextResponse } from 'next/server';

export const runtime = 'edge';

export function GET() {
  return NextResponse.json({
    status:  'ok',
    service: 'india-news-agent',
    time:    new Date().toISOString(),
  });
}
```

#### `GET /api/briefing/latest` + `PUT /api/briefing`

```ts
// app/api/briefing/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { getLatestBriefing, saveLatestBriefing } from '@/app/lib/kv';
import { checkPublishAuth } from '@/app/lib/auth';
import { validateBriefing } from '@/app/lib/validate';
import { revalidatePath } from 'next/cache';

// GET /api/briefing/latest  (alias — frontend uses this path)
// This route handles both GET and PUT on /api/briefing
// A separate /api/briefing/latest/route.ts handles the explicit path

export async function GET() {
  const briefing = await getLatestBriefing();
  if (!briefing) {
    return NextResponse.json({ error: 'No briefing available yet' }, { status: 404 });
  }
  return NextResponse.json(briefing, {
    headers: { 'Cache-Control': 'public, s-maxage=60, stale-while-revalidate=300' },
  });
}

export async function PUT(req: NextRequest) {
  // 1. Auth
  if (!checkPublishAuth(req)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  // 2. Parse body
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  // 3. Validate schema
  const { valid, errors } = validateBriefing(body);
  if (!valid) {
    return NextResponse.json({ error: 'Schema validation failed', details: errors }, { status: 422 });
  }

  const incoming = body as { generatedAt: string; [key: string]: unknown };

  // 4. Staleness guard — reject older payload
  const current = await getLatestBriefing();
  if (current && new Date(incoming.generatedAt) <= new Date(current.generatedAt)) {
    return NextResponse.json({ error: 'Stale payload — generatedAt is not newer than current' }, { status: 409 });
  }

  // 5. Persist to KV
  await saveLatestBriefing(incoming as Parameters<typeof saveLatestBriefing>[0]);

  // 6. Invalidate ISR cache so frontend serves fresh content immediately
  revalidatePath('/');

  return NextResponse.json({ ok: true, runId: incoming.runId }, { status: 200 });
}
```

> The `revalidatePath('/')` call tells Next.js to rebuild the cached home page immediately after a new briefing lands. No user ever sees stale content for more than one request.

#### `GET /api/briefing/history`

```ts
// app/api/briefing/history/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { getHistoryList, getBriefingByRunId } from '@/app/lib/kv';

export async function GET(req: NextRequest) {
  const limit = Math.min(parseInt(req.nextUrl.searchParams.get('limit') ?? '24', 10), 168);
  const entries = await getHistoryList(limit);

  // Return lightweight list (no full briefing body)
  const list = entries.map(e => ({
    runId:       e.runId,
    generatedAt: new Date(e.score).toISOString(),
  }));

  return NextResponse.json({ history: list });
}
```

#### `GET /api/briefing/[runId]`

```ts
// app/api/briefing/[runId]/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { getBriefingByRunId } from '@/app/lib/kv';

export async function GET(_req: NextRequest, { params }: { params: { runId: string } }) {
  const briefing = await getBriefingByRunId(params.runId);
  if (!briefing) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  return NextResponse.json(briefing);
}
```

### 2.7 Set PUBLISH_SECRET in Vercel

```bash
# Add secret to Vercel (prompted for value, not echoed)
vercel env add PUBLISH_SECRET production
vercel env add PUBLISH_SECRET preview
vercel env add PUBLISH_SECRET development
```

Or: Vercel Dashboard → Project → Settings → Environment Variables → Add `PUBLISH_SECRET`.

### 2.8 Deploy Backend to Vercel

```bash
git add .
git commit -m "feat: add API routes and Vercel KV store"
git push origin main
```

Vercel auto-deploys. Watch progress at `https://vercel.com/<your-project>/deployments`.

### 2.9 Smoke-Test the Deployed API

```bash
# Health check
curl https://your-app.vercel.app/api/health

# Attempt publish (should return 401 without token)
curl -X PUT https://your-app.vercel.app/api/briefing -H "Content-Type: application/json" -d '{}'

# Attempt publish with token but invalid JSON
curl -X PUT https://your-app.vercel.app/api/briefing \
  -H "Authorization: Bearer YOUR_SECRET" \
  -H "Content-Type: application/json" \
  -d '{"schemaVersion":"1.0"}'
# Should return 422 (schema validation failed)

# GET latest (should return 404 — no briefing yet)
curl https://your-app.vercel.app/api/briefing/latest
```

### 2.10 Update n8n Config to Point to Vercel

In the n8n **Config node**, update `backendUrl`:

```
backendUrl = https://your-app.vercel.app
```

Run the n8n workflow manually → verify `PUT /api/briefing` returns 200 → verify `GET /api/briefing/latest` returns the briefing.

**Phase 2 acceptance criteria**
- [ ] `GET /api/health` returns 200 from Vercel URL
- [ ] `PUT /api/briefing` without token returns 401
- [ ] `PUT /api/briefing` with valid token + valid payload returns 200
- [ ] `GET /api/briefing/latest` returns the stored briefing from Vercel KV
- [ ] Stale payload is rejected with 409
- [ ] Schema-invalid payload is rejected with 422
- [ ] `revalidatePath('/')` is called on successful publish
- [ ] All env vars are in Vercel dashboard, not hardcoded

---

## Phase 3 — Frontend on Vercel

**Goal:** Build and deploy the responsive briefing website. Visitors opening the Vercel URL see the latest India news summary, grouped by category, with a last-updated time.

**Definition of done:** A mobile visitor opens `https://your-app.vercel.app` and reads a current India news briefing within 2 seconds. No API errors visible.

---

### 3.1 Install Frontend Dependencies

```bash
npm install date-fns         # IST date formatting
npm install clsx             # Conditional class names
# Tailwind is already installed from create-next-app
```

### 3.2 Root Page — Server Component with ISR

```tsx
// app/page.tsx
import { Suspense } from 'react';
import { BriefingView } from '@/app/components/BriefingPage';
import { LoadingSkeleton } from '@/app/components/LoadingSkeleton';

// ISR: revalidate every 5 minutes as a fallback
// (on-demand revalidation via revalidatePath in PUT route is the primary trigger)
export const revalidate = 300;

async function getBriefing() {
  // Server-side fetch — runs at build/revalidation time, not on every request
  const baseUrl = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3000';
  const res = await fetch(`${baseUrl}/api/briefing/latest`, {
    next: { tags: ['briefing'] },
  });
  if (!res.ok) return null;
  return res.json();
}

export default async function HomePage() {
  const briefing = await getBriefing();
  return (
    <main className="min-h-screen bg-slate-50">
      <Suspense fallback={<LoadingSkeleton />}>
        <BriefingView briefing={briefing} />
      </Suspense>
    </main>
  );
}
```

### 3.3 BriefingView Component

```tsx
// app/components/BriefingPage.tsx
import { Briefing, CATEGORY_DISPLAY_ORDER } from '@/app/lib/schema';
import { StatusBar }       from './StatusBar';
import { CategorySection } from './CategorySection';
import { ErrorBanner }     from './ErrorBanner';

export function BriefingView({ briefing }: { briefing: Briefing | null }) {
  if (!briefing) {
    return (
      <div className="max-w-3xl mx-auto px-4 py-12">
        <ErrorBanner message="Could not load the latest briefing. Try refreshing the page." />
      </div>
    );
  }

  const sortedCategories = [...briefing.categories].sort(
    (a, b) => CATEGORY_DISPLAY_ORDER.indexOf(a.id as never) - CATEGORY_DISPLAY_ORDER.indexOf(b.id as never)
  );

  return (
    <div className="max-w-3xl mx-auto px-4 py-8">
      {/* Header */}
      <header className="mb-8">
        <h1 className="text-3xl font-bold text-slate-900 mb-1">India News Briefing</h1>
        <StatusBar lastUpdated={briefing.lastUpdated} failedSources={briefing.stats.failedSources} />
      </header>

      {/* Categories */}
      <div className="space-y-8">
        {sortedCategories.map(cat => (
          <CategorySection key={cat.id} category={cat} />
        ))}
      </div>

      {/* Footer */}
      <footer className="mt-12 pt-6 border-t border-slate-200 text-sm text-slate-500">
        <p>Summaries generated by AI from public news sources. Always verify with original reporting.</p>
        <p className="mt-1">
          Sources: {briefing.sourcesUsed.map(s => s.name).join(' · ')}
        </p>
      </footer>
    </div>
  );
}
```

### 3.4 StatusBar Component

```tsx
// app/components/StatusBar.tsx
import { formatDistanceToNow, format } from 'date-fns';

interface Props { lastUpdated: string; failedSources: string[]; }

export function StatusBar({ lastUpdated, failedSources }: Props) {
  const date    = new Date(lastUpdated);
  const ageMs   = Date.now() - date.getTime();
  const ageHours = ageMs / 3_600_000;

  const freshnessLabel =
    ageHours < 1   ? '🟢 Just updated'           :
    ageHours < 3   ? `🟡 Updated ${formatDistanceToNow(date)} ago` :
    ageHours < 6   ? '🟠 May be outdated'         :
                     '🔴 Possibly stale';

  const timeStr = format(date, 'dd MMM yyyy, HH:mm') + ' IST';

  return (
    <div className="flex flex-wrap items-center gap-3 text-sm text-slate-600">
      <span>{freshnessLabel}</span>
      <span className="text-slate-400">·</span>
      <span>Last updated: <time dateTime={lastUpdated}>{timeStr}</time></span>
      {failedSources.length > 0 && (
        <>
          <span className="text-slate-400">·</span>
          <span className="text-amber-600">
            ⚠ {failedSources.join(', ')} unreachable
          </span>
        </>
      )}
    </div>
  );
}
```

### 3.5 CategorySection Component

```tsx
// app/components/CategorySection.tsx
import { BriefingCategory } from '@/app/lib/schema';
import { SourceLink } from './SourceLink';

const CATEGORY_ICONS: Record<string, string> = {
  politics:      '🏛️', sports:        '🏏', business:      '💼',
  technology:    '💻', entertainment: '🎬', world:         '🌏',
  health:        '🏥', education:     '📚', crime:         '⚖️', weather: '🌦️',
};

export function CategorySection({ category }: { category: BriefingCategory }) {
  if (!category.summary.length) return null;

  return (
    <section>
      <h2 className="text-xl font-semibold text-slate-800 mb-3 flex items-center gap-2">
        <span>{CATEGORY_ICONS[category.id] ?? '📰'}</span>
        <span>{category.name}</span>
      </h2>
      <ul className="space-y-4">
        {category.summary.map((bullet, i) => (
          <li key={i} className="bg-white rounded-lg border border-slate-200 p-4">
            <p className="text-slate-800 leading-relaxed mb-2">{bullet.text}</p>
            <div className="flex flex-wrap gap-2">
              {bullet.sources.map((src, j) => (
                <SourceLink key={j} source={src} />
              ))}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
```

### 3.6 SourceLink, ErrorBanner, LoadingSkeleton

```tsx
// app/components/SourceLink.tsx
import { ArticleSource } from '@/app/lib/schema';

export function SourceLink({ source }: { source: ArticleSource }) {
  return (
    <a
      href={source.url}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex items-center gap-1 text-xs text-blue-600 hover:text-blue-800 hover:underline bg-blue-50 px-2 py-1 rounded"
    >
      <span>{source.sourceName}</span>
      <span className="opacity-60">↗</span>
    </a>
  );
}
```

```tsx
// app/components/ErrorBanner.tsx
export function ErrorBanner({ message }: { message: string }) {
  return (
    <div className="rounded-lg border border-red-200 bg-red-50 p-4 text-red-700">
      <p className="font-medium">Something went wrong</p>
      <p className="text-sm mt-1">{message}</p>
    </div>
  );
}
```

```tsx
// app/components/LoadingSkeleton.tsx
export function LoadingSkeleton() {
  return (
    <div className="max-w-3xl mx-auto px-4 py-8 animate-pulse space-y-8">
      <div className="h-8 bg-slate-200 rounded w-64" />
      <div className="h-4 bg-slate-200 rounded w-48" />
      {[1, 2, 3].map(i => (
        <div key={i} className="space-y-3">
          <div className="h-6 bg-slate-200 rounded w-32" />
          <div className="h-20 bg-slate-100 rounded" />
          <div className="h-20 bg-slate-100 rounded" />
        </div>
      ))}
    </div>
  );
}
```

### 3.7 Set NEXT_PUBLIC_API_URL in Vercel

For production, API calls are relative (same origin), so:

```bash
vercel env add NEXT_PUBLIC_API_URL production
# value: https://your-app.vercel.app
```

For local dev, `.env.local` already has `NEXT_PUBLIC_API_URL=http://localhost:3000`.

### 3.8 Deploy Frontend

```bash
git add .
git commit -m "feat: add briefing frontend with ISR"
git push origin main
```

Vercel deploys. Open `https://your-app.vercel.app` — the page should show either the latest briefing or the "no briefing available" error state.

### 3.9 Custom Domain (optional)

1. Vercel Dashboard → Project → Settings → Domains → Add domain
2. Point your DNS A/CNAME records to Vercel nameservers
3. Vercel provisions SSL certificate automatically

### 3.10 Vercel Analytics (optional, free)

```bash
npm install @vercel/analytics
```

```tsx
// app/layout.tsx — add to root layout
import { Analytics } from '@vercel/analytics/react';
// ... inside <body>:
<Analytics />
```

**Phase 3 acceptance criteria**
- [ ] `https://your-app.vercel.app` loads the briefing page in <2 s
- [ ] Last-updated time is visible and correctly formatted in IST
- [ ] At least 3 category sections render with clickable source links
- [ ] Page renders correctly at 375 px (mobile) and 1280 px (desktop)
- [ ] Loading skeleton appears during initial load
- [ ] Error state renders if API is unavailable
- [ ] Stale briefing (>3 hours old) shows amber freshness indicator
- [ ] `failedSources` warning appears in StatusBar when applicable

---

## Phase 4 — End-to-End Integration

**Goal:** Connect production n8n (Cloud or VPS) to the deployed Vercel backend. The full automated loop — hourly schedule → fetch → AI → Vercel → website — runs without any manual steps.

**Definition of done:** Wait 2 hours after setup. Open the website. The briefing is ≤1 hour old and was generated automatically.

---

### 4.1 Choose n8n Production Host

| Option | Cost | Effort | Recommended |
|--------|------|--------|-------------|
| **n8n Cloud Starter** | ~$20/month | Zero setup | ✅ Easiest for solo project |
| **Railway** | ~$5/month | Low — Docker deploy | ✅ Good value |
| **Render** | Free tier + $7/month | Low | Good for budget |
| **Self-hosted VPS** (Hetzner/DigitalOcean) | $4–6/month | Medium | Most control |

For Railway deployment of n8n:

```bash
# Deploy n8n to Railway
railway login
railway init
railway add --service n8n
railway variables set N8N_BASIC_AUTH_ACTIVE=true
railway variables set N8N_BASIC_AUTH_USER=admin
railway variables set N8N_BASIC_AUTH_PASSWORD=<secure-password>
railway variables set N8N_HOST=<your-railway-subdomain>.railway.app
railway variables set N8N_PROTOCOL=https
railway up
```

### 4.2 Migrate Credentials to Production n8n

In production n8n UI (Settings → Credentials):

| Credential name | Type | Value |
|----------------|------|-------|
| `OpenAI` | OpenAI API | Your OpenAI key |
| `PublishToken` | Header Auth | `PUBLISH_SECRET` value from Vercel |

> **Never paste the Vercel `PUBLISH_SECRET` into the n8n workflow JSON.** Use the n8n credential reference: `{{ $credentials.PublishToken.value }}`.

### 4.3 Import Workflow to Production n8n

1. Open production n8n UI
2. New Workflow → Import from file → select `n8n/workflows/india-news-agent-v1.json`
3. Update Config node: set `backendUrl = https://your-app.vercel.app`
4. Update HTTP Request (Publish) node: use `PublishToken` credential
5. Set workflow settings: **"Max concurrent executions" = 1**

### 4.4 Enable Hourly Schedule

1. Activate the workflow (toggle in top-right)
2. Schedule Trigger is now live — fires every hour
3. Trigger a manual run first to confirm end-to-end before waiting for schedule

### 4.5 Verify Full Loop

```bash
# After manual trigger completes:

# 1. Check Vercel KV has the briefing
curl https://your-app.vercel.app/api/briefing/latest | jq '.generatedAt'

# 2. Open website — briefing should be current
open https://your-app.vercel.app

# 3. Check n8n execution history — should show SUCCESS
# n8n UI → Executions tab → latest execution → all nodes green

# 4. Check Vercel Function logs
vercel logs --follow
```

### 4.6 Set Up n8n Error Workflow

Create a second n8n workflow that is triggered on any execution error in the main workflow:

**Error Workflow nodes:**
1. **Error Trigger** — fires when main workflow fails
2. **HTTP Request** — POST to a webhook (e.g., a free Slack webhook or ntfy.sh topic)

```
POST https://ntfy.sh/india-news-agent-errors
Body: "Run {{ $json.execution.id }} failed at {{ $json.execution.failedAt }}: {{ $json.execution.lastNodeExecuted }}"
```

Set this as the **Error Workflow** in the main workflow settings.

**Phase 4 acceptance criteria**
- [ ] Production n8n is running and reachable
- [ ] Credentials are stored in n8n credential store, not in workflow JSON
- [ ] Workflow is active with max-concurrency = 1
- [ ] Manual trigger → Vercel KV stores briefing → website shows it
- [ ] Scheduled trigger fires at the correct hour
- [ ] Error workflow sends an alert on main workflow failure
- [ ] After 2 hours of uptime, briefing is auto-refreshed without manual action

---

## Phase 5 — Hardening

**Goal:** Make the system production-robust. Per-source adapters, two-step LLM, CI/CD pipeline, full atomic publish semantics.

**Definition of done:** The system runs for 7 days unattended, survives individual source outages, and a GitHub PR for a parser change triggers automated CI tests before Vercel deploys it.

---

### 5.1 CI/CD with GitHub Actions + Vercel

#### CI — Lint & Test on every PR

```yaml
# .github/workflows/ci.yml
name: CI

on:
  push:
    branches: [main]
  pull_request:
    branches: [main]

jobs:
  lint-and-test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: '20', cache: 'npm' }
      - run: npm ci
      - run: npm run lint
      - run: npm run typecheck
      - run: npm test -- --passWithNoTests
```

#### Vercel Production Deploy — only on main merge

Vercel's GitHub integration handles this automatically:
- PR opened → preview deploy
- PR merged to `main` → production deploy

To protect main from accidental pushes:
- GitHub → repo → Settings → Branches → Add rule for `main`
- Enable: "Require status checks to pass" → select the CI job

### 5.2 Per-Source Adapter System

Create a parser for each of the 5 news sources. Each file is self-contained.

**Adapter contract (all parsers must implement):**

```js
// n8n/function-nodes/parsers/_interface.js (documentation only)
/**
 * @typedef {Object} Article
 * @property {string} id
 * @property {string} title
 * @property {string} url
 * @property {string} canonicalUrl
 * @property {string|null} publishedAt
 * @property {string} snippet
 * @property {string} content
 * @property {string} sourceName
 * @property {string} sourceId
 * @property {string} fetchedAt
 */

/**
 * @param {string} raw       - Raw HTML or RSS body
 * @param {string} sourceId
 * @param {string} sourceName
 * @param {string} sourceUrl
 * @returns {Article[]}
 */
function parse(raw, sourceId, sourceName, sourceUrl) {}
```

**HTML parser using regex-based extraction (no cheerio in n8n Code nodes):**

```js
// n8n/function-nodes/parsers/indiatoday.js
function parseIndiaToday(html, sourceId, sourceName, sourceUrl) {
  const crypto = require('crypto');
  const articles = [];

  // India Today section page article pattern
  const articleRegex = /<article[^>]*>([\s\S]*?)<\/article>/g;
  let match;

  while ((match = articleRegex.exec(html)) !== null) {
    const block = match[1];

    // Extract href
    const hrefMatch = block.match(/href="(https?:\/\/www\.indiatoday\.in[^"]+)"/);
    const url = hrefMatch?.[1];
    if (!url) continue;

    // Extract title from h2/h3 or anchor title attribute
    const titleMatch = block.match(/<h[23][^>]*>([^<]+)<\/h[23]>/) ||
                       block.match(/title="([^"]{10,})"/);
    const title = titleMatch?.[1]?.replace(/&amp;/g, '&').trim();
    if (!title) continue;

    // Extract snippet from p or description
    const snippetMatch = block.match(/<p[^>]*>([^<]{20,})<\/p>/);
    const snippet = (snippetMatch?.[1] ?? '').slice(0, 300);

    // Extract published time
    const timeMatch = block.match(/datetime="([^"]+)"/);

    articles.push({
      id:          crypto.createHash('sha256').update(url).digest('hex').slice(0, 16),
      title,
      url,
      canonicalUrl: url,
      publishedAt:  timeMatch?.[1] ?? null,
      snippet,
      content:      snippet,
      sourceName,
      sourceId,
      fetchedAt:    new Date().toISOString(),
    });
  }

  return articles.slice(0, 15);
}
```

Implement similar parsers for `ht.js` and `indianexpress.js`.

**n8n — Route per source mode:**

In the Parse node, detect `mode` and call the correct parser:

```js
const { sourceId, sourceName, url, mode } = $input.item.json.sourceConfig;
const body = $input.item.json.body;

const parsers = {
  rss: parseRss,
  html_indiatoday: parseIndiaToday,
  html_ht: parseHindustanTimes,
  html_indianexpress: parseIndianExpress,
};

const parserFn = parsers[mode] ?? parsers.rss;
return parserFn(body, sourceId, sourceName, url).map(a => ({ json: a }));
```

Update Config node source entries:

```json
{ "id": "indiatoday", "name": "India Today", "url": "https://www.indiatoday.in/", "mode": "html_indiatoday" }
```

### 5.3 Enhanced Deduplication (Jaccard Title Similarity)

```js
// n8n/function-nodes/dedup.js  (Phase 5)
function tokenize(str) {
  return new Set(
    str.toLowerCase()
       .replace(/[^\w\s]/g, '')
       .split(/\s+/)
       .filter(w => w.length > 3)
  );
}

function jaccard(setA, setB) {
  const intersection = [...setA].filter(x => setB.has(x)).length;
  return intersection / (setA.size + setB.size - intersection);
}

function dedup(articles, threshold = 0.65) {
  const kept = [];
  for (const article of articles) {
    const tokens = tokenize(article.title);
    // Check exact URL match OR near-duplicate title
    const isDupe = kept.some(k =>
      k.canonicalUrl === article.canonicalUrl ||
      jaccard(tokens, tokenize(k.title)) >= threshold
    );
    if (!isDupe) {
      kept.push(article);
    } else {
      // If near-duplicate, union sources (append to kept item's source list)
      const existing = kept.find(k => jaccard(tokenize(k.title), tokens) >= threshold);
      if (existing && !existing._altSources) existing._altSources = [];
      if (existing) existing._altSources.push({ title: article.title, url: article.url, sourceName: article.sourceName });
    }
  }
  return kept;
}
```

### 5.4 Two-Step LLM: Classify → Summarize

Replace the one-shot prompt with two sequential LLM calls.

**Step 1 — Classify node (AI Categorize):**

```
System: You are a news classifier. Respond ONLY with valid JSON.

User:
Classify each article into exactly one category ID.
Valid IDs: politics | sports | business | technology | entertainment | world | health | education | crime | weather

Return: { "classifications": [ { "id": "<articleId>", "category": "<categoryId>" } ] }

Articles: {{ JSON.stringify(articles.map(a => ({ id: a.id, title: a.title, snippet: a.snippet }))) }}
```

**Step 2 — Group by category (Code node):**

```js
const { articles } = $('Deduplicate').first().json;
const { classifications } = JSON.parse($input.item.json.message.content);

const classMap = Object.fromEntries(classifications.map(c => [c.id, c.category]));
const grouped  = {};

for (const article of articles) {
  const cat = classMap[article.id] ?? 'world';
  if (!grouped[cat]) grouped[cat] = [];
  grouped[cat].push(article);
}

// Emit one item per non-empty category
return Object.entries(grouped).map(([category, catArticles]) => ({
  json: { category, articles: catArticles }
}));
```

**Step 3 — Summarize per category (Split + AI node):**

The Group node emits N items (one per category). A downstream AI node runs once per item:

```
System: You are an India news summarizer. Respond ONLY with valid JSON.

User:
Summarize the following "{{ $json.category }}" articles into 3–5 concise bullets.
Rules: factual only, cite every bullet, neutral language, no duplication.

Return: { "summary": [ { "text": "...", "sources": [{ "title","url","sourceName","publishedAt" }] } ] }

Articles: {{ JSON.stringify($json.articles) }}
```

**Step 4 — Merge all category summaries (Merge node)** → Build Briefing → Publish (unchanged from Phase 1).

### 5.5 Rate Limiter for Source Fetches

Add a **Wait node** between each source fetch iteration:

- Wait 2 seconds between source fetches
- This keeps the crawler polite and avoids triggering rate limits on news sites

### 5.6 Vercel Edge Config for Feature Flags (optional)

```bash
npm install @vercel/edge-config
vercel env add EDGE_CONFIG production
```

```ts
// app/lib/flags.ts
import { get } from '@vercel/edge-config';

export async function getFlags() {
  return {
    enableLlmMerge:     (await get('enableLlmMerge'))     ?? false,
    enableEnrichment:   (await get('enableEnrichment'))   ?? false,
  };
}
```

Toggle features from Vercel Dashboard without redeployment.

**Phase 5 acceptance criteria**
- [ ] All 5 news sources have isolated parser adapters
- [ ] Jaccard dedup removes near-duplicate titles across sources
- [ ] Two-step classify → summarize produces better-attributed bullets
- [ ] CI runs on every PR: lint + typecheck + tests must pass before merge
- [ ] Vercel deploys only after CI green
- [ ] Rate limiter (2 s between fetches) is active
- [ ] System runs 7 consecutive days unattended without operator action

---

## Phase 6 — Quality & Enrichment

**Goal:** Deeper content quality, historical browsing, regression test safety, comprehensive monitoring.

**Definition of done:** A developer unfamiliar with the codebase can add a new parser, run tests locally, and see a green CI check and Vercel preview before merging.

---

### 6.1 Article-Page Enrichment (Top Stories)

After classification, for the top article in `politics`, `business`, and `world`:

```
n8n topology:
Classify → Group by Category → For each high-priority category:
  Take top 1 article → IF publishedAt is recent (< 2h) → HTTP Fetch article page
  → Parse body (strip boilerplate) → Re-inject enriched content → Summarize
```

**Rate limiting for article fetches:**
- Max 5 article-page fetches per run
- 2 s delay between each (Wait node)
- If fetch fails: use snippet from list page, continue

**Acceptance criteria**
- [ ] Enriched articles produce more specific, detailed summary bullets
- [ ] Enrichment failure does not abort the run
- [ ] Total run time ≤ 5 minutes with enrichment enabled

### 6.2 Briefing History UI

Create a history page at `/history`:

```tsx
// app/history/page.tsx
export const revalidate = 60;

async function getHistory() {
  const res = await fetch(`${process.env.NEXT_PUBLIC_API_URL}/api/briefing/history?limit=24`);
  if (!res.ok) return [];
  const { history } = await res.json();
  return history;
}

export default async function HistoryPage() {
  const history = await getHistory();
  return (
    <main className="max-w-2xl mx-auto px-4 py-8">
      <h1 className="text-2xl font-bold mb-6">Briefing History</h1>
      <ul className="space-y-2">
        {history.map((entry: { runId: string; generatedAt: string }) => (
          <li key={entry.runId}>
            <a href={`/briefing/${entry.runId}`} className="text-blue-600 hover:underline">
              {new Date(entry.generatedAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST
            </a>
          </li>
        ))}
      </ul>
      <a href="/" className="mt-8 inline-block text-sm text-slate-500 hover:underline">← Back to latest</a>
    </main>
  );
}
```

**Add `/briefing/[runId]` dynamic page** that fetches and renders a historical briefing using the same `BriefingView` component.

### 6.3 Parser Regression Tests

```bash
npm install -D jest @types/jest ts-jest
```

```js
// n8n/function-nodes/parsers/__tests__/ndtv.test.js
const { parseRss } = require('../rss-parser');
const fs = require('fs');
const path = require('path');

// Save a fixture: run once manually and save the RSS XML response to fixtures/
const fixture = fs.readFileSync(path.join(__dirname, '../fixtures/ndtv.xml'), 'utf8');

describe('NDTV RSS parser', () => {
  const articles = parseRss(fixture, 'ndtv', 'NDTV', 'https://feeds.feedburner.com/NDTV-News');

  test('returns at least 5 articles', () => {
    expect(articles.length).toBeGreaterThanOrEqual(5);
  });

  test('every article has required fields', () => {
    articles.forEach(a => {
      expect(a.id).toBeTruthy();
      expect(a.title.length).toBeGreaterThan(5);
      expect(a.url).toMatch(/^https?:\/\//);
      expect(a.sourceId).toBe('ndtv');
      expect(a.fetchedAt).toBeTruthy();
    });
  });

  test('content is truncated to token budget', () => {
    articles.forEach(a => {
      expect(a.content.length).toBeLessThanOrEqual(900);
    });
  });
});
```

Add to CI:

```yaml
# In .github/workflows/ci.yml — add after lint
- run: npm test
```

**Save fixtures on successful parse** — add a node in n8n that, on the first successful parse of each source, posts a sample HTML/XML to a `/api/fixtures/:sourceId` endpoint (development only) so fixtures stay fresh.

### 6.4 Vercel Analytics & Web Vitals

```tsx
// app/layout.tsx
import { Analytics }    from '@vercel/analytics/react';
import { SpeedInsights } from '@vercel/speed-insights/next';

// In JSX:
<Analytics />
<SpeedInsights />
```

Monitor in Vercel Dashboard → Analytics:
- Core Web Vitals (LCP, CLS, FID)
- Page views per briefing refresh
- Error rates from the error boundary

### 6.5 Uptime Monitoring

Use [UptimeRobot](https://uptimerobot.com) (free tier, 5-minute checks):

| Monitor | URL | Alert when |
|---------|-----|------------|
| API Health | `https://your-app.vercel.app/api/health` | Response not 200 |
| Frontend | `https://your-app.vercel.app` | Response not 200 |

Configure alert contacts: email + (optional) Telegram.

### 6.6 Token Cost Dashboard (optional)

Store LLM usage data in Vercel KV after each run:

```js
// After LLM calls, in n8n Code node:
const usage = {
  runId:          $('Build Briefing').first().json.runId,
  date:           new Date().toISOString().slice(0, 10),
  classifyTokens: $('AI Classify').first().json.usage?.total_tokens ?? 0,
  summarizeTokens: totalSummarizeTokens,
};
// POST to /api/usage (internal, protected by PUBLISH_SECRET)
```

Add `GET /api/usage?days=7` route that returns daily token totals.

**Phase 6 acceptance criteria**
- [ ] Article-page enrichment running for top 3 stories per priority category
- [ ] `/history` page lists last 24 briefings
- [ ] Individual historical briefings viewable at `/briefing/:runId`
- [ ] All parser functions have Jest tests with saved fixtures
- [ ] CI runs parser tests on every PR
- [ ] Vercel Analytics and Speed Insights active
- [ ] UptimeRobot monitors both API and frontend
- [ ] Developer can add a new parser, test it locally, and ship via PR without touching production directly

---

## Cross-Cutting Concerns

### Security Checklist (all phases)

| Concern | Implementation |
|---------|---------------|
| `PUBLISH_SECRET` | Min 32 chars random; stored in Vercel env vars + n8n credential store; rotated via `vercel env` if compromised |
| CORS | `vercel.json` headers restrict write access; read access allows `*` (public briefing) |
| Input validation | AJV validates every PUT payload before touching KV |
| No full article storage | `content` field capped at `tokenBudgetPerArticle` chars; only snippets + summaries in KV |
| LLM key | In n8n credential store only; never in workflow JSON or git |
| Rate limiting | Built into Vercel's edge network for GET; respect `robots.txt` for outbound crawls |
| Branch protection | `main` requires passing CI + at least 1 review |

### Performance Targets

| Metric | Target | How |
|--------|--------|-----|
| `GET /api/briefing/latest` | < 20 ms P99 | Vercel KV read at edge |
| Frontend LCP | < 2 s on 4G | ISR-cached HTML, no client-side fetch for initial paint |
| n8n run duration | < 3 min (Phase 1–4); < 5 min (Phase 5–6) | Parallel LLM calls for category summarization |
| Source fetch timeout | 15 s per source | n8n HTTP Request timeout setting |
| ISR revalidation | On-demand via `revalidatePath` | Triggered by successful `PUT /api/briefing` |

### Environment Variables — Complete Reference

```bash
# ── Vercel (set via Dashboard or `vercel env add`) ──────────────────
PUBLISH_SECRET                  # Min 32-char random; shared with n8n
KV_URL                          # Auto-added by Vercel KV
KV_REST_API_URL                 # Auto-added by Vercel KV
KV_REST_API_TOKEN               # Auto-added by Vercel KV
KV_REST_API_READ_ONLY_TOKEN     # Auto-added by Vercel KV
NEXT_PUBLIC_API_URL             # https://your-app.vercel.app (production)
EDGE_CONFIG                     # Optional: Vercel Edge Config connection string

# ── n8n (stored in Credential Store — NEVER in workflow JSON) ───────
OPENAI_API_KEY                  # or ANTHROPIC_API_KEY
PUBLISH_SECRET                  # Same value as Vercel PUBLISH_SECRET
BACKEND_URL                     # https://your-app.vercel.app

# ── Local dev only (.env.local — gitignored) ─────────────────────────
# All of the above, plus:
NEXT_PUBLIC_API_URL=http://localhost:3000
```

---

## Decision Log

| Decision | Phase 0–4 (locked) | Phase 5–6 option |
|----------|--------------------|------------------|
| Backend hosting | **Vercel** (API Routes) | — |
| Frontend hosting | **Vercel** (Next.js ISR) | — |
| Storage | **Vercel KV** (Upstash Redis) | Add Vercel Postgres for richer querying |
| n8n hosting | Local (dev) → n8n Cloud / Railway (prod) | Self-hosted VPS for cost control |
| LLM provider | OpenAI GPT-4o | Anthropic Claude 3.5 / configurable |
| AI strategy | One-shot (Phase 1–4) | Two-step classify→summarize (Phase 5) |
| Fetch strategy | RSS-first; HTML fallback | RSS-first remains |
| Parser tests | None (Phase 1–4) | Jest + fixture files (Phase 6) |
| Feature flags | Hardcoded | Vercel Edge Config (Phase 5+) |
| History | None (Phase 1–4) | KV sorted set + `/history` page (Phase 6) |

---

## Success Criteria — Full System (Mapped to Phases)

| Criterion (from `architecture.md §15`) | Phase |
|-----------------------------------------|-------|
| Multiple Indian news sources fetched on schedule | 1 |
| Articles extracted into normalized schema | 1 |
| Articles categorized into agreed enum | 1–4 |
| Category summaries are short, clear, include source links | 1–4 |
| Workflow runs hourly without manual intervention | 4 |
| Frontend shows latest briefing + last-updated time | 3 |
| Failed sources do not wipe a previously good briefing | 2 |
| Publish path is authenticated and atomic | 2 |
| Vercel deployment is live and publicly accessible | 3 |
| CI runs on every PR before production deploy | 5 |
| Parser regressions caught before production | 6 |
| Historical briefing archive accessible | 6 |

---

## Document History

| Version | Date | Notes |
|---------|------|-------|
| 1.0 | 2026-07-26 | Initial 3-phase plan |
| 2.0 | 2026-07-26 | Expanded to 6 phases with Vercel deployment as primary target; added Vercel KV, ISR, CI/CD, monorepo structure, full code snippets |
