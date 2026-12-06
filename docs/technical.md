# wtm

A personal meme library: add memes, let a vision model tag them, and find the
one you want later by describing the situation in your own words.

> *"When I do not understand what someone just said"* → the confused-face meme comes back,
> even though you never knew its name.

## Why

While chatting, you sometimes want to answer with a meme. You remember the **situation** it fits,
not its name, so you cannot find it. And a phone camera roll full of saved memes is hard to search
and takes up space. wtm keeps the pictures in one place, tagged with what they mean and when to
use them, so the situation you remember is enough to find them.

**English** · [繁體中文](README.zh-TW.md)

**Status:** the backend and a web UI (in Traditional Chinese) are complete and tested.

---

## What it does

The **library**: pictures come in (a folder, files or a pasted address), are de-duplicated, described by a vision model, and found again by meaning and keywords. On top of it,
users find memes, keep favorites, caption a favorite in their own browser, and report descriptions that do not fit.

## How it works

```mermaid
flowchart LR
    A[Administrator<br/>files, address] -->|collect, de-duplicate| L[(meme_template<br/>PostgreSQL)]
    L -->|tagging queue, SKIP LOCKED| V[Vision model<br/>describes the picture]
    V -->|meaning, tags, text| L
    L -->|index sync by state| S[Search index<br/>pgvector + BM25]
    U[User] -->|search| S
    U -->|report| R[(report_review<br/>queue)]
    R --> V2[Vision model<br/>looks again]
    V2 -->|proposal| AD[Administrator<br/>or clear-cut rules]
    AD -->|adopt| L
```

The code is split into four bounded contexts (found by event storming), and each one follows Clean Architecture:

```mermaid
flowchart TB
    subgraph context["each of Curation, Discovery, Feedback, Account"]
        direction LR
        adapter["adapter<br/>controllers, workers, JDBC, models, storage"]
        usecase["usecase<br/>port.in (use cases) · service · port.out"]
        entity["entity<br/>aggregates, value objects, policies"]
        adapter --> usecase --> entity
    end
    shared["shared<br/>shared kernel, shared exceptions, object storage and vision ports"]
    context -.-> shared
```

[![Context map](images/context-map.drawio.png)](images/context-map.drawio.png)

Inside a context, dependencies only point inward, and an ArchUnit test fails the build if they do not. A context reaches another one only through its use cases and `shared`, and the same test checks that too.
The words used are in [GLOSSARY.md](GLOSSARY.md).
The reasoning behind this and the other major choices, including what was measured and what the
trade-offs are, is in **[docs/DECISIONS.md](docs/DECISIONS.md)**.

### Batch meme annotation and indexing

Search runs semantic and keyword retrieval together over the same set of approved memes. Indexing starts with the original image and its source details, continues through batch annotation and approval, and writes the approved records to the index. [WTM Meme Search and Indexing Workflow](images/search-architecture.en.drawio.png)

- **Semantic retrieval** uses BGE-M3 via Ollama to embed queries and meme annotations, then retrieves candidates by cosine distance.
- **Keyword retrieval** uses BM25.
- **Fusion** uses Convex Fusion. Scale each retrieval list to 0–1 and sum the weighted scores. The default weights are 70% semantic and 30% keyword.

The flowchart introduces the use case, then shows how search reads from the index and indexing writes approved annotations to it. [arc42 runtime view](https://docs.arc42.org/section-6/) · [Google Search stages](https://developers.google.com/search/docs/fundamentals/how-search-works#introducing-the-three-stages-of-google-search)

The batch follows Woodpecker's approach of decomposing a description into questions and revising it using visual evidence. Chain-of-Verification's Two-Step variant separates planning from answering so the verifier never sees the draft. The papers evaluated visual hallucinations and text tasks respectively. Meme-specific annotation accuracy in WTM has yet to be measured. [Woodpecker](https://doi.org/10.1007/s11432-024-4251-x) · [Chain-of-Verification (Findings of ACL 2024)](https://aclanthology.org/2024.findings-acl.212/)

CoVe's 2-Step variant uses separate calls for planning and answering. Planning reads the draft, and the answering call receives only the verification questions. Lai and Huang evaluated a related design for multimodal models in 2026. On their subset of abnormal images paired with false text, withholding that text during the first visual pass improved GPT‑5.1 accuracy from 63.7% to 84.2% in a matched two-call comparison. This supports separating visual observation from later reconciliation. WTM's accuracy with Sol on memes has yet to be measured. [CoVe paper, Section 3](https://aclanthology.org/2024.findings-acl.212.pdf#page=2) · [Lai and Huang, Findings of EMNLP 2026](https://aclanthology.org/2026.findings-emnlp.479/)

An initial pass uses four Sol calls for drafting and planning, independent verification, revision, and final acceptance. The batch runner can approve new entries and sync the search index once the complete annotation passes.

If image text is unreadable on the first pass, a clearer original or a legible crop enables one targeted retry starting at **Plan Verifications**. Recheck the entire annotation after updating the transcription and any affected explanation or use cases. If usable evidence is unavailable or the retry still fails, hold indexing and send the image and reason for manual review. Recurring problems in the same batch can be handled together.

**Current batch runner**

1. **Generate Baseline Response.** GPT‑6.2 Sol reads the original and drafts descriptions, transcriptions, meanings, and use cases.
2. **Plan Verifications.** The same Sol call selects fields to check. The runner uses neutral questions covering text, subjects, actions, and visual contrasts for each image.
3. **Execute Verifications.** A fresh Sol call receives the original image, verification questions, and source excerpts. It reports observable details and their evidence.
4. **Generate Final Verified Response.** Sol revises the draft using the answers, and a separate call checks the entire annotation against the image and sources. Claims about identities, works, or origins require a quotation that directly supports the claim. The runner also checks that the quotation appears verbatim in the supplied excerpt.

[Batch runner instructions (Traditional Chinese)](annotation-batch.md)

## Tech stack

| | |
|---|---|
| Language / framework | Java 21, Spring Boot 3.5 |
| Web client | React 19, TypeScript, Vite, React Router (no UI library) |
| Database | PostgreSQL 16 with `pgvector` (semantic search), Flyway migrations. Keyword search is BM25 with Apache Lucene, in the application's memory |
| Object storage | Any S3-compatible store through the AWS SDK v2 (RustFS in Docker Compose) |
| Models | [Ollama](https://ollama.com): `bge-m3` for embeddings, `qwen2.5vl:7b` for looking at pictures; a deterministic mock is the default |
| Security | Spring Security resource server, HS256 JWT, BCrypt |
| Concurrency | PostgreSQL queues for tagging and report review (`FOR UPDATE SKIP LOCKED`), workers on virtual threads |
| Tests | JUnit 5, Mockito, Testcontainers, ArchUnit, Awaitility (backend); Vitest, Testing Library (web) |
| CI/CD | GitHub Actions, Docker (multi-stage builds), nginx, Docker Hub, Dependabot |

## Quick start

You need **JDK 21**, **Maven** and **Docker**. Ollama is optional.

```powershell
# 1. Create .env with freshly generated random secrets (never overwrites an existing one)
powershell -ExecutionPolicy Bypass -File operations/init-env.ps1

# 2. Start PostgreSQL (with pgvector) and the object storage
docker compose --project-directory . -f deployment/compose/docker-compose.yml up -d

# 3. Run the application
mvn -f backend/pom.xml spring-boot:run
```

The first administrator is created at startup from `WTM_ADMIN_USERNAME` and
`WTM_ADMIN_PASSWORD` in `.env`. The application refuses to start if a required secret is
missing. On Linux or macOS, create `.env` by hand from [`.env.example`](.env.example).

By default the models are **mocks**: fast, deterministic and fake. To use the real ones:

```powershell
ollama pull bge-m3
ollama pull qwen2.5vl:7b
$env:WTM_EMBEDDING_PROVIDER = "ollama"
$env:WTM_VISION_PROVIDER = "ollama"
$env:WTM_EXPLAINER_PROVIDER = "ollama"
mvn -f backend/pom.xml spring-boot:run
```

The local vision model is small and does not know many memes, so it describes what it sees but cannot say where a meme
comes from. Pictures can instead be described by Google's Gemini, which knows far more (decision 25): put a key from
Google AI Studio in `.env` as `GEMINI_API_KEY` and set `WTM_VISION_PROVIDER=gemini`. The picture then leaves your
machine, and on the free tier Google may use it to improve its products, so use it for pictures that are already public.

### The web UI

You need **Node.js 20 or newer**. With the backend running:

```bash
cd frontend
npm install
npm run dev        # http://localhost:5173
```

Sign in with the administrator from `.env`, or create an ordinary account from the sign-in page.
The web client has three pages for everyone:

- **找梗圖** (find memes): a search bar, the most common recent searches as shortcuts, and below them random memes.
  Every meme has a download button, a favorite button and a report button (for a description or tags that do not fit).
- **梗圖收藏** (favorites): your own shortlist, so a meme you will need again is one click away.
- **梗圖模板** (meme maker): pick a favorite, draw text boxes on it, type the text and download the result. The
  picture is drawn in the browser and never sent to the server, so what you make is for your own use.

Administrators also get **圖庫收集** (add pictures: choose files or a folder, or paste an address; shows tagging progress), **意見回報** (reported memes: the complaints next to the vision model's new
proposal, to adopt or dismiss) and **圖庫管理** (describe, edit and approve library entries and templates).
The dev server forwards `/api` to `localhost:8080`, so the browser sees
a single origin and no CORS setup is needed. `npm run build` produces static files in `frontend/dist` that
any static host can serve, as long as `/api` is forwarded to the backend (the application does not serve
them itself).

### Try it with `curl`

```bash
BASE=http://localhost:8080

# Sign in as the administrator (password is WTM_ADMIN_PASSWORD in .env)
ADMIN=$(curl -s -H 'Content-Type: application/json'   -d '{"username":"admin","password":"<WTM_ADMIN_PASSWORD>"}' $BASE/api/auth/login | jq -r .token)

# Add a meme you found on the web: a picture of Nick Young looking confused, with "???" around him
# ([docs/images/confused-nick-young.jpeg](docs/images/confused-nick-young.jpeg)). It is stored once
# (a copy of the same picture is recognised and skipped) and queued for tagging.
curl -s -H "Authorization: Bearer $ADMIN"   -F "files=@docs/images/confused-nick-young.jpeg" $BASE/api/admin/collection/files | jq

# A moment later the vision model has written its tags: what the picture means, when to use it,
# the feeling, and the text in it ("???")
curl -s -H "Authorization: Bearer $ADMIN" $BASE/api/admin/collection/status | jq
curl -X POST -H "Authorization: Bearer $ADMIN" $BASE/api/admin/index/sync   # or wait ~15 s

# Find it again by describing the situation
curl -s -H "Authorization: Bearer $ADMIN" -G $BASE/api/templates/search   --data-urlencode "q=when I do not understand what someone just said" | jq '.[0]'
```

The first hit is the picture above, with its meaning, tags, emotions and where it came from.
You can also drop pictures into the `inbox` folder of the data folder, paste an address
(`POST /api/admin/collection/url`).

> The examples use `curl` and `jq` in a bash shell. On Windows, putting non-ASCII text (such as Chinese)
> directly inside a `curl -d '...'` argument hands it to `curl.exe` in the legacy system encoding, so the
> JSON is not valid UTF-8 and the server answers `400`. Pass such JSON on standard input instead
> (`--data-binary @-` with a here-document) or from a UTF-8 file. [README.zh-TW.md](README.zh-TW.md)
> shows this form.

## Docker images, CI and releases

**CI** (`.github/workflows/ci.yml`) runs on every push to `main` and every pull request, three jobs in parallel: the
backend tests (`mvn verify`, with Testcontainers; no graphics card is needed because the models are mocks), the web
checks (type check, tests, build) and a check that both Docker images build. The evaluation of the search
(`tests/evaluation/`) uses the real models and a real library, so it is not part of CI.

**Images.** `deployment/backend/Dockerfile` builds the backend (Maven, then a Java 21 runtime, running as a non-root user) and
`deployment/frontend/Dockerfile` builds the web client (Vite, then nginx, which also passes `/api` on to the backend). Nothing secret
is inside an image: the database, storage, secrets and model settings are environment variables.

**Release.** Pushing a tag such as `v0.1.0` runs CI again and then publishes `russellli/wtm-backend` and
`russellli/wtm-web` to Docker Hub as `0.1.0`, `0.1` and `latest`. It needs two repository secrets,
`DOCKERHUB_USERNAME` and `DOCKERHUB_TOKEN` (an access token, not the password).

**Run it from the images.** [`deployment/compose/docker-compose.app.yml`](deployment/compose/docker-compose.app.yml) starts the web client, the backend,
PostgreSQL and the object storage together; open http://localhost:8080. Ollama is not in a container: run it on the
same machine, or leave the model providers on `mock`.

```bash
docker compose --project-directory . -f deployment/compose/docker-compose.app.yml up -d
```

The backend reaches the object storage by its container name, but a browser cannot, so the temporary picture
addresses use `WTM_STORAGE_PUBLIC_ENDPOINT` (default `http://localhost:9000`). If the application is opened from
another machine, set it to an address that machine can reach.

[`deployment/kubernetes/wtm.yaml`](deployment/kubernetes/wtm.yaml) is the same stack written for Kubernetes (a learning exercise). Its YAML and the names it uses
were checked against the Compose file, but it has **not been run on a cluster** and is not tested in CI.

## API

| Method and path | Who | Purpose |
|---|---|---|
| `POST /api/auth/register` | anyone | Create a user account |
| `POST /api/auth/login` | anyone | Get a bearer token (2 h) |
| `GET /api/templates/search?q=&limit=` | signed in | Search the library by meaning and keywords (short searches that find something are counted, unless `record=false`) |
| `POST /api/templates/pick` | signed in | Describe a situation (`{"situation": "..."}`, at most 300 characters): the eight closest memes come back as `chosen` (the closest one), `reason` (a language model's note on why it fits or does not; missing when the model cannot be reached) and `others`. Ten a minute per person |
| `POST /api/templates/pick/prepare` | signed in | Returns 204 immediately. The backend preloads the configured Ollama models at startup and when the search page requests preparation. Overlapping requests share one load. |
| `POST /api/templates/pick/stream` | signed in | Same input, ranking and rate limit as pick. The first NDJSON line contains `chosen`, `others` and a null `reason`. When a meme is chosen, a second line supplies `reason` (null if unavailable). |
| `GET /api/library/random?limit=` | signed in | Published memes in random order |
| `GET /api/library/hot-searches?limit=` | signed in | The most common searches of the last 7 days |
| `GET /api/library/{id}/image` | signed in | The original picture of a published meme (download, or drawing on a canvas) |
| `GET /api/favorites` · `PUT` · `DELETE /api/favorites/{id}` | signed in | Your own favorites |
| `POST /api/reports` | signed in | Report a meme (`templateId`, `reason`, `comment`); asks the vision model to look again |
| `POST /api/admin/templates` | admin | Upload a template image (multipart `name`, `file`) |
| `GET /api/admin/templates[?status=]`, `GET /api/admin/templates/{id}` | admin | List / read templates |
| `PUT /api/admin/templates/{id}/profile` | admin | Meaning, usage examples, emotions, aliases |
| `POST` · `PUT` · `DELETE /api/admin/templates/{id}/slots[/{n}]` | admin | Define, change, remove a text slot (used by the admin template editor) |
| `POST /api/admin/templates/{id}/approve` · `/retire` | admin | Publish / withdraw a template |
| `GET /api/admin/reports` | admin | Reported memes: complaints, current description, the model's proposal |
| `POST /api/admin/reports/{id}/apply` · `/dismiss` · `/reanalyze` · `/undo`, `GET /api/admin/reports/automatic` | admin | Adopt the proposal, set the reports aside, ask the model again, take an automatic decision back, list what the rules did |
| `POST /api/admin/index/sync` | admin | Bring the search index up to date now |
| `GET /actuator/health` | anyone | Health check |

Errors are returned as problem-details JSON. `429` responses carry `Retry-After` when the wait is known.

## Limits that protect the system

| What | Default |
|---|---|
| Failed sign-ins per account from one address | 5 per 15 min, then locked |
| Failed sign-ins from one address | 30 per 15 min |
| Registrations from one address | 5 per hour |
| Different memes one person may report per day | 10 (and 30 open reports at most) |
| Reporters' combined weight before the vision model looks on its own | 2 (newcomer 1, proven reporter 2, repeat false reporter 0, administrator 2) |
| Time before the vision model looks at the same meme again | 24 hours |
| Looks by the vision model for reports, whole site, per day | 50 (an administrator's request is exempt) |
| Combined weight at which a proposal is adopted without an administrator | 3 |

All are configurable under `wtm.security.throttling.*` and `wtm.reports.*`;
registration can be switched off with `wtm.security.registration-enabled=false`.

## Tests

```bash
mvn -f backend/pom.xml test
```

Unit, integration and architecture tests are in `backend/src/test/` (see [TESTING.zh-TW.md](TESTING.zh-TW.md)). The backend has 355 tests that run by default (plus the on-demand evaluation below). The integration
tests start real PostgreSQL (pgvector) and an S3-compatible store with Testcontainers and are skipped
automatically when Docker is not running.

The web client has 354 tests (pages, the box editor and text fitting, the API client, favorites, sign-in state):

```bash
cd frontend
npm test
npm run typecheck
```

One evaluation uses the **real** embedding model and is excluded from the normal build:

```bash
mvn -f backend/pom.xml test -Dtest=SearchQualityEvalTest -Dwtm.eval=true   # retrieval quality → backend/target/search-eval.txt
```

## What was measured

**Current numbers (library of 1,948 memes, 2026-10-22; full evaluation in [EVALUATION.zh-TW.md](EVALUATION.zh-TW.md)):**
on the author's 237 searches the first result is right 70% of the time and the right meme is in the top ten 91.6% of the
time (MRR 0.776). On searches written by other models that only knew the names of memes, the top ten holds the right
meme 84% (held-out set, 134 searches) and 78% of the time (newest 643 memes, 238 searches; a lower bound, because
some of its queries are vague and some right answers are copies of the same meme). The numbers fall a little each time
the library grows, because similar memes pile up; part of that is labels that did not grow with the library. The weight
of the semantic ranking (0.7) is in a flat region (0.5 to 1.0 cannot be told apart) and was not changed.

The two tables below are the **earliest** measurements, kept as history: they are from before the keyword ranking
was changed (pg_trgm to BM25) and before the library grew.

Real `bge-m3`, 12 hand-written templates, 20 situation queries (written by the author, so treat the
absolute numbers as optimistic and use them to compare changes):

| Search | first result correct | in top 3 |
|---|---|---|
| semantic (vector) | 75% | 90% |
| keyword | 5% | 5% |
| hybrid (what the app uses) | 75% | 90% |

- The keyword ranking adds nothing for situation queries; it is a fallback for when the embedding
  service is down. By *name* it works (90%).
- Looking at one picture takes the vision model **about 30 seconds** on one RTX 4060 (`qwen2.5vl:7b`), so
  collecting 200 pictures takes about an hour and a half to describe.

### On the real library

`tests/evaluation/queries/library-queries.json` holds 237 searches with a right answer (situations, looks, nicknames, names, works and
characters, remembered lines, typos) and 8 that have none, together with the memes that answer them;
`node tests/evaluation/search.mjs` runs them against the running application and prints the hit rates and what was found
instead for every miss. The full, current evaluation, with a comparison of ways of ranking, confidence intervals and the
limits, is in [EVALUATION.zh-TW.md](EVALUATION.zh-TW.md) (Traditional Chinese). The first measurement, on 46 of those
searches and 171 searchable memes, with `bge-m3`:

| Kind of search | n | first result | in top 3 | in top 10 |
|---|---|---|---|---|
| situation | 17 | 76% | 82% | 94% |
| look | 18 | 89% | 100% | 100% |
| nickname | 6 | 67% | 83% | 100% |
| name | 5 | 100% | 100% | 100% |
| **all** | 46 | **83%** | **91%** | **98%** |

Median search time 117 ms; the first search after a quiet period took 4.4 s while the embedding model loaded.

How far to trust it: the queries were written by the same person who built the library, and they only ask for
well-known memes that have a proper name (the 50 PTT pictures are all called 「未命名梗圖」 and cannot be asked for by
name, so none is in the set). Treat the numbers as an upper bound and as a way to compare changes. The misses are
mostly bad descriptions, not bad search: *Bad Luck Brian* was described as "a surprised face", so no query about bad
luck finds it.

More detail, including an experiment that was **not** adopted and why, is in
[docs/DECISIONS.md](docs/DECISIONS.md#5-hybrid-search-and-what-the-numbers-say-about-it).

## Known limitations

- **The web UI was checked by hand in a browser, with no automated browser (end-to-end) tests.** The
  template editor in particular has only been tried at desktop width; the other pages were also checked on
  a phone-sized screen and in dark mode.
- **PTT's 笨板 was a poor source of memes.** Most of its pictures are photos of funny real-life things, news and
  screenshots, not pictures people send to answer someone. Of the 50 that were published, 41 were withdrawn by hand
  after review. That is one reason collecting from websites was taken out (decision 24). Users can report a picture as "not a meme", which is
  always left to the administrator.
- **The vision model decides whether a picture is a meme, and it is cautious.** Of 201 collected pictures it
  withdrew 35, including six well-known Imgflip templates. Withdrawn pictures can be looked at and brought back by
  an administrator.
- **The pictures are other people's work.** The library was filled by importing pictures from public meme sites, and
  the copyright stays with the original authors. It is meant for private use. Putting it on the public internet
  would need a different source of pictures or a take-down process first; no decision has been written for it yet.
- **Descriptions written by Gemini are not checked one by one.** Spot checks of several hundred found a mistake in
  about one of every ten to twenty, mostly an invented name of a person or a work. Withdrawn pictures can be brought back,
  and the descriptions can be edited by an administrator.
- **The same meme often appears more than once** (different screenshots, with and without text). The duplicate check only
  stops pictures that look almost the same. Search shows every copy, so one meme can take several places in the top ten.
- **Capacity.** On one personal computer: about 65 searches a second; around 150 people at once feel smooth, 250 still
  work but each search takes about 1.5 seconds. Overload makes searches slower, not failing. "Pick one for me" is heavy
  and slows searches down (9 picks a minute move the 95th percentile of a search from 0.1 to 7.9 seconds), because both
  models share one graphics card. See [LOAD-TEST.zh-TW.md](LOAD-TEST.zh-TW.md) (Traditional Chinese).
- **Search always returns the nearest templates**, even for an unrelated description; relevant and
  irrelevant distances overlap, so no cut-off is applied.
- **Sign-in and registration throttling is per instance** (in memory), and the client address is
  `getRemoteAddr()`. Behind a reverse proxy, forwarded headers must be configured first. See
  [decision 9](docs/DECISIONS.md#9-stateless-jwt-and-throttling-that-is-honest-about-its-limits).
- **Hot searches are shared.** A short phrase (2 to 30 characters) that found something is counted, and the most
  common ones are shown to every signed-in user, without saying who typed them. Longer sentences are never
  recorded. Rows are kept forever; only the last 7 days are read.
- **Each look by the vision model costs about a minute**, so what reports can cost is capped (see the limits above):
  trust weights, a cooldown per meme, a daily budget for the whole site. The budget is the real ceiling: however many
  accounts there are, the model is not kept busy for more than 50 looks a day. Reports above the limits are still
  recorded for the administrator. With the mock model the proposal is fixed text (a complaint containing `[keep]`
  makes it find nothing wrong, for testing).
- **Reports can change a description on their own**, but only when the evidence is clear: the model finds nothing wrong
  and few people insist (reports closed), or at least three trusted-weight reporters agree and the model proposes a
  usable new description (adopted). Anything about whether a picture belongs, a "not a meme" answer, many people
  against the model, and any look an administrator asked for are left to the administrator. Every automatic decision
  is listed for 7 days and can be taken back. It is only as good as a 7B model plus the people reporting.
- **The meme maker keeps nothing.** What you make exists only until you download it or close the tab, and an
  animated GIF becomes a still picture once text is added.
- No password reset, e-mail verification or logout.
- No template images are included (licensing). The evaluation uses hand-written descriptions only.

## Project layout

The first level of folders says what each part is for:

```
backend/       the Spring Boot application (Maven project)
frontend/      the React + TypeScript web client (Vite)
tests/         tests that need the running system: evaluation/ (search quality), load/ (k6)
deployment/    how it is shipped: backend/ and frontend/ (Dockerfiles, nginx), compose/, kubernetes/
operations/    scripts to run it: create .env, export and import the data
docs/          documentation
```

Inside the backend:

```
backend/src/main/java/com/wtm
├── curation        core: pictures become described, approved templates
├── discovery       core: search, picking a meme, favorites, the search index
├── feedback        supporting: reports and the model's second look
├── account         generic: users, sign-in, JWT, throttling
│     each of them:
│     ├── entity          aggregates, value objects and policies (no framework code)
│     ├── usecase
│     │   ├── port/in         one use case per file (command/ and query/), with its Input and Output as nested types
│     │   ├── port/out        what the use cases need, grouped by purpose
│     │   └── service         the use case implementations
│     └── adapter
│         ├── in/web          REST controllers (in/scheduling: background workers)
│         └── out/...         JDBC, Ollama / Gemini / mock models, S3, image checks, downloader
├── shared          the shared kernel (TemplateId, UserId, MemeProfile, Slot, Reference), shared exceptions, the ports for object storage, rate limiting and the vision model, the S3 adapter
└── config          wiring per context, error mapping and the startup check for required secrets
backend/src/main/resources/db/migration    Flyway migrations
docs/DECISIONS.md                  why it is built this way
```

## Configuration

Secrets come from `.env` or real environment variables. None has a default.

| Variable | Meaning |
|---|---|
| `DB_USERNAME`, `DB_PASSWORD` | PostgreSQL |
| `S3_ACCESS_KEY`, `S3_SECRET_KEY` | Object storage |
| `WTM_JWT_SECRET` | Signs tokens (at least 32 characters). Anyone who knows it can forge admin tokens |
| `WTM_ADMIN_USERNAME`, `WTM_ADMIN_PASSWORD` | The first administrator |
| `WTM_VISION_PROVIDER` | `mock` (default), `ollama` or `gemini` |
| `WTM_EMBEDDING_PROVIDER`, `WTM_EXPLAINER_PROVIDER` | `mock` (default) or `ollama` |
| `GEMINI_API_KEY` | Only for `WTM_VISION_PROVIDER=gemini`: a key from Google AI Studio. Never commit it |

Everything else is in [`application.yml`](backend/src/main/resources/application.yml).
