# Architecture — AI News Summary Agent for India

## 1. Purpose

This document defines the system architecture for an AI-powered India news summarization agent. The system:

1. Fetches the latest articles from selected Indian news websites on a schedule.
2. Extracts, deduplicates, categorizes, and summarizes them with an LLM.
3. Publishes a structured JSON briefing to a small backend/API.
4. Displays the latest category-grouped summary on a public frontend website.

Email / Gmail delivery is **out of scope**. The primary consumer is the website.

---

## 2. Design Goals

| Goal | How architecture supports it |
|------|------------------------------|
| Fresh briefing | Hourly n8n schedule + last-updated timestamp |
| Readable output | Category-grouped summaries with source links |
| Traceability | Every bullet retains article title + URL |
| No half-updates | Atomic publish (swap / single-key overwrite) |
| Resilience | Per-source failure isolation; graceful degradation |
| Maintainability | Config-driven source list; parsers isolated per source |
| No hallucination | LLM sees only extracted article content |
| No full-article copy | Store titles, snippets, short summaries only |

---

## 3. High-Level System Overview

```mermaid
%%{init: {'theme': 'base', 'themeVariables': {'fontSize': '14px'}}}%%
flowchart LR
  %% ── Sources ─────────────────────────────────────────────────
  subgraph Sources["📰  News Sources"]
    direction TB
    S1(["India Today"])
    S2(["NDTV"])
    S3(["Times of India"])
    S4(["Hindustan Times"])
    S5(["Indian Express"])
  end

  %% ── n8n Agent pipeline ───────────────────────────────────────
  subgraph Agent["🤖  n8n AI Agent"]
    direction LR
    T["⏱️ Trigger"]
    F["⬇️ Fetch"]
    E["🧹 Extract"]
    D["🔁 Dedupe"]
    AI["🧠 AI"]
    FMT["📦 Format"]
    PUB["🚀 Publish"]
  end

  %% ── Backend ──────────────────────────────────────────────────
  subgraph Backend["🗄️  Backend"]
    direction TB
    API["🔌 REST API"]
    STORE[("💾 Store")]
  end

  %% ── Frontend ─────────────────────────────────────────────────
  subgraph Frontend["🖥️  Website"]
    UI["📑 Briefing UI"]
  end

  %% ── Data flow ────────────────────────────────────────────────
  S1 & S2 & S3 & S4 & S5 ==>|"HTML / RSS"| F
  T ==> F ==> E ==> D ==> AI ==> FMT ==> PUB
  PUB ==>|"PUT /api/briefing"| API
  API ==> STORE
  UI -. "GET /api/briefing/latest" .-> API

  %% ── Node colours (vibrant fills + white text) ────────────────
  classDef source fill:#E64A19,stroke:#BF360C,stroke-width:3px,color:#fff;
  classDef pipe   fill:#1565C0,stroke:#0D47A1,stroke-width:3px,color:#fff;
  classDef ai     fill:#6A1B9A,stroke:#4A148C,stroke-width:3px,color:#fff;
  classDef store  fill:#2E7D32,stroke:#1B5E20,stroke-width:3px,color:#fff;
  classDef front  fill:#283593,stroke:#1A237E,stroke-width:3px,color:#fff;

  class S1,S2,S3,S4,S5 source;
  class T,F,E,D,FMT,PUB pipe;
  class AI ai;
  class API,STORE store;
  class UI front;

  %% ── Subgraph tints matching their node colour ────────────────
  style Sources  fill:#FBE9E7,stroke:#E64A19,stroke-width:3px,color:#BF360C;
  style Agent    fill:#E3F2FD,stroke:#1565C0,stroke-width:3px,color:#0D47A1;
  style Backend  fill:#E8F5E9,stroke:#2E7D32,stroke-width:3px,color:#1B5E20;
  style Frontend fill:#EDE7F6,stroke:#5E35B1,stroke-width:3px,color:#4527A0;

  %% ── Arrows ───────────────────────────────────────────────────
  linkStyle default stroke:#455A64,stroke-width:3px;
```

### Logical layers

| Layer | Responsibility |
|-------|----------------|
| **Ingestion** | Pull HTML/RSS from configured news URLs |
| **Extraction** | Parse titles, links, dates, snippets/bodies |
| **Intelligence** | Deduplicate, categorize, summarize via LLM |
| **Publication** | Write structured JSON to backend atomically |
| **Presentation** | Render latest briefing for desktop and mobile |

---

## 4. Component Architecture

### 4.1 n8n AI Agent (orchestration)

n8n is the control plane. It owns scheduling, HTTP fetches, Function-node parsers, LLM calls, formatting, and publish.

**Why n8n**

- Visual, maintainable workflow for multi-source pipelines
- Built-in Schedule + Manual triggers
- HTTP Request, AI, and Function nodes cover the required steps
- Easy to swap sources or prompts without redeploying a custom service

**Deployment notes**

- Run as a always-on n8n instance (self-hosted or cloud)
- Credentials (LLM API keys, publish API token) stored in n8n credentials, not in workflow JSON
- Workflow should be single-writer for the “latest” briefing key

### 4.2 News sources (configuration)

Sources are **config**, not hard-coded logic. A Set / Config node (or env-backed JSON) holds 4–5 URLs, for example:

| Source | Example URL |
|--------|-------------|
| India Today | `https://www.indiatoday.in/` |
| NDTV | `https://www.ndtv.com/india` |
| Times of India | `https://timesofindia.indiatimes.com/india` |
| Hindustan Times | `https://www.hindustantimes.com/india-news` |
| Indian Express | `https://indianexpress.com/section/india/` |

**Ingestion strategy (per source)**

Prefer, in order:

1. **RSS / Atom** (stable, structured) when available
2. **List/section page HTML** with a dedicated parser
3. Optional **article-page fetch** for richer body text (rate-limited)

Each source has an adapter: `{ sourceId, fetch, parse }` so layout changes affect only one Function node / module.

### 4.3 Extraction & normalization

Normalized article schema (internal):

```json
{
  "id": "hash(canonicalUrl)",
  "title": "string",
  "url": "https://...",
  "canonicalUrl": "https://...",
  "publishedAt": "ISO-8601 or null",
  "snippet": "string",
  "content": "string (truncated)",
  "sourceName": "NDTV",
  "sourceId": "ndtv",
  "fetchedAt": "ISO-8601"
}
```

Rules:

- Strip ads, nav, cookie banners, and boilerplate before LLM input
- Truncate `content` to a safe token budget per article
- Never persist full article HTML long-term; keep normalized fields only for the run

### 4.4 Deduplication

Duplicates appear across sites covering the same story.

**Pipeline**

1. **Exact**: same `canonicalUrl` or normalized URL
2. **Near-duplicate**: title similarity (e.g. Jaccard / cosine on title tokens) above threshold
3. **Optional LLM merge**: if two items share a topic cluster, keep the richer snippet and union sources

Output of this stage is a unique article list (or clusters with primary + alternate sources).

### 4.5 AI categorization & summarization

**Categories (fixed enum)**

`Politics` · `Sports` · `Business` · `Technology` · `Entertainment` · `World` · `Health` · `Education` · `Crime` · `Weather` (Environment)

**Two-step vs one-shot**

| Approach | Pros | Cons |
|----------|------|------|
| **A. Classify per article, then summarize per category** | Better control, easier debugging | More LLM calls / cost |
| **B. Single prompt: categorize + summarize** | Simpler workflow | Harder to enforce per-article labels |

**Recommended:** Approach A for production quality; Approach B acceptable for MVP.

**Prompt contract (must enforce)**

- Use only provided article text
- No invented facts
- Short, factual, neutral language
- Include source title + URL
- Ignore ads / nav / unrelated chrome
- Avoid sensational or biased wording
- Skip empty categories in output (or include with empty array — frontend hides them)

### 4.6 Website backend / API

Minimal API surface:

| Method | Path | Purpose |
|--------|------|---------|
| `PUT` / `POST` | `/api/briefing` | n8n publishes latest briefing (auth required) |
| `GET` | `/api/briefing/latest` | Frontend loads current briefing |
| `GET` | `/api/health` | Liveness for ops |

**Auth:** shared secret / bearer token known only to n8n and backend.

**Storage options**

| Option | Fit |
|--------|-----|
| Single JSON file / object store key | Simplest for MVP |
| Postgres / SQLite row `briefings` with `is_latest` | Better history + auditing |
| KV (Redis, Cloudflare KV, Vercel Blob) | Good for serverless |

**Atomic publish**

- Write to temp key / new row, then flip `latest` pointer in one transaction, **or**
- Overwrite a single known key atomically (object store `put` / DB upsert)
- Reject concurrent publishes with optimistic versioning (`version` / `generatedAt`) or a short lock

Keep **at least the last successful** briefing if a new run fails mid-way (do not delete-then-write without a swap).

### 4.7 Frontend website

**Responsibilities**

- Fetch `/api/briefing/latest` on load (and optional soft refresh)
- Render `lastUpdated` prominently
- Render each non-empty category with summary bullets and source links
- Responsive layout (desktop + mobile)
- Handle empty / stale / error states gracefully

**Non-goals (v1)**

- User accounts, personalization, comments
- Full article reader / paywalled content
- Historical archive UI (optional later)

---

## 5. End-to-End Data Flow

```mermaid
%%{init: {'theme':'base','themeVariables':{'actorBkg':'#1A237E','actorTextColor':'#FFFFFF','actorLineColor':'#3949AB','signalColor':'#263238','signalTextColor':'#263238','activationBkgColor':'#BBDEFB','activationBorderColor':'#1565C0','noteBkgColor':'#FFF9C4','noteTextColor':'#37474F','labelBoxBkgColor':'#E8EAF6','labelBoxBorderColor':'#3949AB','labelTextColor':'#1A237E','loopTextColor':'#1A237E'}}}%%
sequenceDiagram
  autonumber
  participant Sch as ⏱️ Scheduler
  participant n8n as 🤖 n8n
  participant Src as 📰 Sources
  participant LLM as 🧠 LLM
  participant API as 🔌 API
  participant DB as 💾 Store
  participant Web as 🖥️ Frontend

  rect rgb(187, 222, 251)
  note over Sch,Src: 🔵 INGESTION — fetch raw articles
  Sch->>+n8n: trigger (hourly / manual)
  loop each configured source
    n8n->>+Src: HTTP GET
    Src-->>-n8n: HTML / RSS feed
    n8n->>n8n: parse, normalize articles
  end
  end

  rect rgb(200, 230, 201)
  note over n8n,LLM: 🟢 INTELLIGENCE — classify & summarize
  n8n->>n8n: deduplicate
  n8n->>+LLM: classify articles into categories
  LLM-->>-n8n: category labels
  n8n->>+LLM: summarize per category
  LLM-->>-n8n: bullets + source links
  n8n->>n8n: assemble Briefing JSON
  end

  rect rgb(225, 190, 231)
  note over n8n,DB: 🟣 PUBLISH — atomic write
  n8n->>+API: PUT /api/briefing (Bearer)
  API->>DB: atomic upsert latest
  API-->>-n8n: 200 OK
  deactivate n8n
  end

  rect rgb(255, 224, 178)
  note over API,Web: 🟠 PRESENT — render to user
  Web->>+API: GET /api/briefing/latest
  API-->>-Web: Briefing JSON
  Web->>Web: render category sections
  end
```

### Run lifecycle states

```mermaid
%%{init: {'theme': 'base', 'themeVariables': {'fontSize': '14px'}}}%%
stateDiagram-v2
  direction LR

  [*] --> IDLE

  IDLE          --> FETCHING      : start run
  FETCHING      --> EXTRACTING    : data received
  EXTRACTING    --> DEDUPING      : normalized
  DEDUPING      --> AI_PROCESSING : unique list ready
  AI_PROCESSING --> FORMATTING    : categorized + summarized
  FORMATTING    --> PUBLISHING    : JSON validated
  PUBLISHING    --> SUCCESS       : 200 OK
  SUCCESS       --> [*]

  FETCHING      --> FAILED        : all sources down
  EXTRACTING    --> FAILED        : parse error
  AI_PROCESSING --> FAILED        : LLM error
  PUBLISHING    --> FAILED        : API error
  FAILED        --> IDLE          : retain previous briefing

  classDef idle    fill:#ECEFF1,stroke:#607D8B,stroke-width:2px,color:#263238;
  classDef working fill:#1565C0,stroke:#0D47A1,stroke-width:3px,color:#fff;
  classDef ok      fill:#2E7D32,stroke:#1B5E20,stroke-width:3px,color:#fff;
  classDef bad     fill:#C62828,stroke:#B71C1C,stroke-width:3px,color:#fff;

  class IDLE idle;
  class FETCHING,EXTRACTING,DEDUPING,AI_PROCESSING,FORMATTING,PUBLISHING working;
  class SUCCESS ok;
  class FAILED bad;
```

---

## 6. Canonical Briefing JSON Schema

This is the contract between n8n and the website.

```json
{
  "schemaVersion": "1.0",
  "title": "India News Summary",
  "generatedAt": "2026-07-26T11:00:00+05:30",
  "lastUpdated": "2026-07-26T11:00:00+05:30",
  "timezone": "Asia/Kolkata",
  "runId": "uuid",
  "sourcesUsed": [
    { "id": "ndtv", "name": "NDTV", "url": "https://www.ndtv.com/india" }
  ],
  "stats": {
    "articlesFetched": 48,
    "articlesAfterDedup": 31,
    "categoriesWithContent": 7,
    "failedSources": []
  },
  "categories": [
    {
      "id": "politics",
      "name": "Politics",
      "summary": [
        {
          "text": "Concise factual bullet about the story.",
          "sources": [
            {
              "title": "Article title",
              "url": "https://...",
              "sourceName": "NDTV",
              "publishedAt": "2026-07-26T08:30:00+05:30"
            }
          ]
        }
      ]
    }
  ],
  "markdown": "optional debug markdown string"
}
```

### Category IDs (stable for frontend)

| id | Display name |
|----|----------------|
| `politics` | Politics |
| `sports` | Sports |
| `business` | Business |
| `technology` | Technology |
| `entertainment` | Entertainment |
| `world` | World |
| `health` | Health |
| `education` | Education |
| `crime` | Crime |
| `weather` | Weather / Environment |

Frontend should sort by a fixed display order, not by API array order alone (still send a sensible order from the agent).

### Conceptual Markdown view (debug / optional)

```markdown
# India News Summary

Last updated: 2026-07-26 11:00 IST

## Politics
- Summary of the most important political news.
- Source: Article title - URL
```

---

## 7. Suggested n8n Workflow Topology

```mermaid
%%{init: {'theme': 'base', 'themeVariables': {'fontSize': '14px'}}}%%
flowchart TD
  %% ── Triggers ─────────────────────────────────────────────────
  A["⏱️ Schedule<br/>every 1 hour"] ==> C
  B["👆 Manual<br/>Trigger"]        ==> C

  %% ── Config & fetch loop ──────────────────────────────────────
  C["⚙️ Config<br/>URLs + limits"] ==> D
  D["🔀 Loop<br/>each source"]     ==> E
  E["🌐 HTTP Fetch"]               ==> F

  F{"Fetch OK?"}
  F -- ✅ yes --> G["🧩 Parse<br/>HTML / RSS"]
  F -- ❌ no  --> H["⚠️ Log failure<br/>skip source"]

  %% ── Processing pipeline ──────────────────────────────────────
  G ==> I["➕ Merge Articles"]
  H ==> I
  I ==> J["🧹 Normalize<br/>+ truncate"]
  J ==> K["🔁 Deduplicate"]
  K ==> L["🧠 AI — Categorize"]
  L ==> M["🗂️ Group by<br/>Category"]
  M ==> N["🧠 AI — Summarize<br/>per category"]
  N ==> O["📦 Build<br/>Briefing JSON"]
  O ==> P["🚀 PUT /api/briefing<br/>Bearer auth"]
  P ==> Q{"Publish OK?"}

  Q -- ✅ yes --> R(["✅ SUCCESS"])
  Q -- ❌ no  --> S["🔔 Alert +<br/>retry once"]

  %% ── Node colours ─────────────────────────────────────────────
  classDef trigger  fill:#E64A19,stroke:#BF360C,stroke-width:3px,color:#fff;
  classDef config   fill:#37474F,stroke:#263238,stroke-width:3px,color:#fff;
  classDef process  fill:#1565C0,stroke:#0D47A1,stroke-width:3px,color:#fff;
  classDef ai       fill:#6A1B9A,stroke:#4A148C,stroke-width:3px,color:#fff;
  classDef decision fill:#E65100,stroke:#BF360C,stroke-width:3px,color:#fff;
  classDef ok       fill:#2E7D32,stroke:#1B5E20,stroke-width:3px,color:#fff;
  classDef warn     fill:#C62828,stroke:#B71C1C,stroke-width:3px,color:#fff;

  class A,B trigger;
  class C,D config;
  class E,G,I,J,K,M,O,P process;
  class L,N ai;
  class F,Q decision;
  class R ok;
  class H,S warn;

  %% ── Arrows ───────────────────────────────────────────────────
  linkStyle default stroke:#455A64,stroke-width:2.5px;
```

### Node responsibilities

| Step | Node type | Notes |
|------|-----------|-------|
| Trigger | Schedule + Manual | Hourly IST-aligned preferred |
| Config | Set | URLs, max articles/source, token limits |
| Fetch | HTTP Request | Timeout, User-Agent, follow redirects |
| Parse | Function / Code | Per-source parser functions |
| Dedup | Function / Code | URL + title similarity |
| Categorize | AI / OpenAI / HTTP to LLM | Structured JSON response preferred |
| Summarize | AI | Per category or batched |
| Format | Function | Validate against schema |
| Publish | HTTP Request | Bearer token; expect 2xx |

### Concurrency & overlapping runs

- Prefer **n8n workflow setting**: disallow concurrent executions of this workflow
- If overlap is possible: backend must ignore older `generatedAt` than current latest (last-write with timestamp guard)
- Never publish partial JSON mid-build; assemble full payload in memory, then one PUT

---

## 8. Frontend Architecture

```mermaid
%%{init: {'theme': 'base', 'themeVariables': {'fontSize': '14px'}}}%%
flowchart TB
  subgraph Client["🖥️  Browser / Client"]
    direction TB
    Page["📄 Briefing Page"]
    Loader["🔄 Fetch Manager"]
    Meta["🕒 Status Bar<br/>last updated · freshness"]
    Sections["🗂️ Category Sections<br/>bullets + source links"]
  end

  API["🔌 Briefing API<br/>GET /api/briefing/latest"]

  Page     ==>              Loader
  Loader   ==>|"HTTP GET"| API
  API      -. "Briefing JSON" .-> Loader
  Loader   ==> Meta & Sections

  %% ── Node colours ─────────────────────────────────────────────
  classDef client  fill:#283593,stroke:#1A237E,stroke-width:3px,color:#fff;
  classDef backend fill:#2E7D32,stroke:#1B5E20,stroke-width:3px,color:#fff;

  class Page,Loader,Meta,Sections client;
  class API backend;

  style Client fill:#EDE7F6,stroke:#5E35B1,stroke-width:3px,color:#4527A0;

  %% ── Arrows ───────────────────────────────────────────────────
  linkStyle default stroke:#455A64,stroke-width:2.5px;
```

### UI information architecture

1. **Brand / product name** (site identity)
2. **Last updated** (IST)
3. **Category sections** (only those with content)
4. Within each section: summary bullets + source links
5. Footer: source list / disclaimer (summaries may lag; not a substitute for original reporting)

### Client behavior

- Initial load: fetch latest briefing
- Optional: poll every N minutes or refresh on focus
- If API fails: show last cached briefing from `localStorage` / service worker **if available**, else clear error state
- Empty categories: omit from DOM

### Suggested tech (implementation choice)

Any static or SSR stack is fine for v1, for example:

- Static site + hosted API, or
- Next.js / similar with API route as the store adapter

Architecture does not mandate a framework; it mandates the **JSON contract** and **atomic latest** semantics.

---

## 9. Error Handling & Resilience

| Failure | Behavior |
|---------|----------|
| One source timeout / 4xx/5xx | Log in `stats.failedSources`; continue with others |
| Parser returns zero articles | Treat as soft failure for that source |
| All sources fail | Do **not** overwrite latest; mark run failed |
| LLM timeout / invalid JSON | Retry once with stricter schema prompt; else fail run |
| Publish 401/5xx | Retry once with backoff; alert operator |
| Overlapping runs | Serialize executions or reject stale `generatedAt` |

**Logging (minimum)**

- `runId`, start/end time
- Per-source fetch status and article counts
- Dedup counts
- LLM latency / token usage (if available)
- Publish status

---

## 10. Security & Compliance Considerations

- Respect robots.txt / terms where applicable; prefer RSS when offered
- Do not store or redistribute full article bodies
- Summaries must be transformative and short; always link to originals
- Protect publish endpoint with a secret; do not expose write access to the public frontend
- Rate-limit outbound fetches (polite concurrency, e.g. 1–2 parallel sources)
- Rotate LLM and API credentials via n8n credential store

---

## 11. Scheduling & Freshness

| Parameter | Recommendation |
|-----------|----------------|
| Cadence | Every **1 hour** |
| Timezone display | `Asia/Kolkata` (IST) |
| Manual trigger | Enabled for development and force refresh |
| Staleness UX | If `lastUpdated` older than e.g. 3 hours, show a mild “may be outdated” notice |

---

## 12. Role of Cursor / Antigravity in this architecture

Development assistants support:

- Custom JavaScript for n8n Function nodes (parsers, dedup, schema validation)
- Per-site HTML/RSS parsers
- LLM prompt design for categorization and summarization
- Frontend that consumes the briefing API
- Debugging HTTP/API responses and error paths
- Improving logging and atomic publish safeguards

They are **not** a runtime dependency; production runtime is n8n + backend + frontend.

---

## 13. Assumptions

1. Configured news sites are publicly reachable from the n8n host.
2. Fetching for summarization is permitted for the chosen URLs.
3. Some sites will need RSS or custom parsers as HTML layouts change.
4. The LLM only receives extracted content for the current run (no live web search required).
5. A frontend + small API/storage layer will be built as part of the project.
6. Email delivery is out of scope.

---

## 14. Constraints

1. Do not copy full articles into the published briefing.
2. Do not invent facts not present in extracted content.
3. Handle broken links and unavailable pages without failing the whole run when partial data exists.
4. Keep parsers maintainable (one adapter per source).
5. Avoid duplicate bullets for the same story across or within categories.
6. Publishing must be atomic so users never see a half-written briefing.
7. Concurrent runs must not corrupt the latest summary.

---

## 15. Success Criteria (architecture verification)

The architecture is realized when:

- [ ] Multiple Indian news sources are fetched on schedule
- [ ] Articles are extracted into the normalized schema
- [ ] Articles are categorized into the agreed enum
- [ ] Category summaries are short, clear, and include source links
- [ ] Workflow runs hourly without manual intervention
- [ ] Frontend shows the latest briefing + last-updated time
- [ ] Failed sources do not wipe a previously good briefing
- [ ] Publish path is authenticated and atomic

---

## 16. Deliverables Mapped to Architecture

| Deliverable | Architecture component |
|-------------|------------------------|
| n8n AI Agent workflow | Ingestion → AI → Format → Publish |
| Frontend website | Presentation layer consuming `GET /api/briefing/latest` |
| Shared contract | Briefing JSON schema (§6) |
| Ops | Schedule, logging, failure isolation, concurrency guard |

---

## 17. Suggested Implementation Phases

### Phase 1 — MVP

- 2–3 sources (prefer RSS where possible)
- One-shot or simple categorize+summarize prompt
- File/KV-backed `latest` JSON
- Minimal responsive frontend

### Phase 2 — Hardening

- Per-source adapters + better dedup
- Two-step classify → summarize
- Atomic publish + overlapping-run protection
- Structured logging + failedSources in UI

### Phase 3 — Quality

- Article-page enrichment for top stories
- History of briefings (optional)
- Soft staleness indicators
- Parser regression tests with saved HTML fixtures

---

## 18. Open Decisions (to lock during build)

| Decision | Options | Default recommendation |
|----------|---------|------------------------|
| LLM provider | OpenAI / Anthropic / other via n8n | Whatever credentials are available; require JSON-mode |
| Hosting | Self-hosted n8n + VPS/serverless API | Self-hosted n8n; simple Node API or serverless |
| Storage | File / SQLite / Postgres / KV | Single object + version for MVP |
| Fetch mode | RSS-first vs HTML-first | RSS-first |
| AI strategy | One-shot vs two-step | Two-step after MVP |

---

## 19. Document History

| Version | Date | Notes |
|---------|------|-------|
| 1.0 | 2026-07-26 | Initial architecture derived from `Docs/Context.txt` |
