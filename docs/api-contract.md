# Mnemio Backend — API Contract for Frontend Integration

> Audience: the frontend (`mnemio-frontend`) developer / AI replacing the
> `localStorage`-backed mocks in `app/api/*.ts` with real HTTP calls.
> Read [`backend-plan.md`](./backend-plan.md) for the *why*; this file is the *what*.

## 0. Status

**Contract is complete.** P0 + P1 + P2 from `backend-plan.md` are all shipped,
plus the post-MVP additions (Google OAuth, account deletion, welcome flags,
Quizlet/text imports, deck import/export, real-time AI chat, and paid
subscriptions via Paddle). **65 endpoints under `/api/v1`** + `GET /health` +
`GET /ready` + static `/media/*`. Nothing in this document is "coming later"
unless it says so explicitly.

### Endpoint inventory (69 under `/api/v1`)

| Domain | Endpoints |
|---|---|
| Auth | `POST /auth/register`, `verify-email`, `resend-otp`, `login`, `refresh`, `logout` · `GET /auth/me` · `GET /auth/oauth/google`, `/auth/oauth/google/callback` · `POST /auth/oauth/exchange` |
| Users | `PATCH /users/me` · `DELETE /users/me` · `GET /users/me/preferences` · `PATCH /users/me/preferences` |
| Decks | `GET /decks` · `POST /decks` · `GET /decks/:id` · `PATCH /decks/:id` · `DELETE /decks/:id` · `GET /decks/:id/export` · `POST /decks/:id/cards/import` |
| Cards | `POST /decks/:id/cards` · `POST /decks/:id/cards/bulk` · `PATCH /cards/:id` · `DELETE /cards/:id` |
| Sessions | `POST /sessions` · `PATCH /sessions/:id` · `POST /sessions/:id/complete` · `POST /sessions/:id/exit` · `POST /sessions/:id/resume` · `GET /sessions/active` · `GET /sessions/incomplete` |
| SRS | `POST /srs/rate` · `GET /srs/due` · `GET /srs/queue` · `GET /srs/progress` |
| Dashboard | `GET /dashboard` |
| Achievements | `GET /achievements` · `GET /achievements/unseen` · `POST /achievements/ack` |
| Stats | `GET /stats/overview` · `GET /stats/series` · `GET /stats/activity` · `GET /stats/decks` · `GET /stats/study-time` · `GET /stats/decks-studied` · `GET /stats/card-series` |
| Library | `GET /library` |
| Discover | `GET /discover/decks` · `GET /discover/featured` · `GET /discover/categories` · `POST /decks/:id/copy` |
| AI | `GET /ai/usage` · `POST /ai/enrich-words` · `POST /ai/generate-deck` · `POST /ai/deck-from-image` · `POST /ai/classify-subject` · `POST /ai/suggest` |
| Imports | `POST /imports/quizlet` · `POST /imports/text` |
| Chat | `GET /chat/conversations` · `POST /chat/conversations` · `GET /chat/conversations/:id` · `PATCH /chat/conversations/:id` · `DELETE /chat/conversations/:id` · `POST /chat/conversations/:id/messages` |
| Public (SEO) | `GET /public/discover/decks` · `GET /public/discover/categories` · `GET /public/taxonomy` · `GET /public/decks/:id` · `GET /public/sitemap/decks` |
| Media | `POST /media/uploads` (+ static serve at `GET /media/<userId>/<file>`) |
| Billing | `GET /billing/subscription` - `POST /billing/portal` - `POST /billing/cancel` - `POST /billing/pause` - `POST /billing/resume` - `POST /billing/change-plan/preview` - `POST /billing/change-plan` - `GET /billing/payment-method-transaction` - `GET /billing/invoices` - `GET /billing/invoices/:id/pdf` - `POST /billing/webhook` |
| Ops | `GET /health` · `GET /ready` (both un-prefixed) |

### Invariants the FE must respect

| # | Rule |
|---|---|
| 1 | Refresh token is an **HttpOnly cookie** `mnemio_refresh` on path `/api/v1/auth`. **Never in any body.** Send `credentials: 'include'` on every call. |
| 2 | Access token in `localStorage`, sent as `Authorization: Bearer …`. |
| 3 | On `{ code: 'AUTH_INVALID_TOKEN' }` → `POST /auth/refresh` (no body), retry once; on `{ code: 'AUTH_INVALID_REFRESH' }` → hard logout, never retry. |
| 4 | `POST /srs/rate` body is `{ cardId, rating, tz? }` — `'again'\|'hard'\|'good'\|'easy'`. Server derives `deckId`. |
| 5 | Session XP is **server-computed** `correct*10 + 25`. The +25 is awarded **at most once per `runId`**, to the first session of the run that completes; sessions without `runId` always get it. Never send `xp`. The user's total `xp` changes server-side — refresh via `/auth/me` or `/dashboard.stats.xp`. |
| 6 | `User.fullName` (was `displayName`); `User.streak` is exposed but always `0` — use `/stats/overview.streak` instead. |
| 7 | Username-taken error code is `AUTH_USERNAME_TAKEN`. |
| 8 | Every list response is `{ items, nextCursor }`; the paged ones (`GET /decks`, `GET /library`, Discover) add `total`. Cursor is opaque. |
| 9 | Ownership is checked at the repo layer — listing/**modifying** someone else's deck/card/session always returns `404 *_NOT_FOUND` or `403 *_FORBIDDEN`. **Exception (public decks):** an authenticated non-owner may **read, study, and rate** a deck with `isPublic = true` — `GET /decks/:id`, `POST /sessions`, and `POST /srs/rate` succeed. SRS is keyed by `(requesterId, cardId)`, so each studier has fully independent progress and a viewer never touches the owner's. **Writes stay owner-only** (`PATCH`/`DELETE` deck, all card create/update/delete). Flipping `isPublic = false` re-locks read/study/rate immediately (back to `404`); previously-written viewer SRS rows persist but become unreachable. |
| 10 | Only one `active` session per user. Both `POST /sessions` and `POST /sessions/:id/resume` flip a pre-existing active session to `incomplete` atomically. |
| 11 | Every auth response (`login`, `verify-email`, `refresh`, `me`) now carries `welcome: { hasDeck, hasSession, hasReviewed }` — use it for dashboard variant selection instead of fanning out three count probes from the FE. |
| 12 | `/imports/*` and `/ai/*` share a per-user daily-cap rollup in `ai_usage`. A user can hit the import cap without affecting AI calls and vice versa — distinct error codes (`IMPORT_BUDGET_EXCEEDED` vs `AI_BUDGET_EXCEEDED`). |
| 13 | `/chat/conversations/:id/messages` is the only endpoint where partial-success matters: a streamed assistant reply that gets cut mid-flight is persisted with `status: 'partial'` and the user is NOT charged a daily-cap unit. The FE can render the half-reply and offer "retry." |
| 14 | `GET /auth/me` (and every token-issuing auth response) now returns `plan: 'free' \| 'premium'` at the top level. Store it in auth state alongside `user` — the FE uses it to show/hide premium UI and to optimistically gate features before the server enforces them. On `403 PREMIUM_REQUIRED` from any endpoint, show the paywall modal (the server enforces even if the FE shows the feature). |
| 15 | `deck.subject` is always one of the 12 `Subject` slugs (never null, never free text); a deck created without one gets `languages` (source ≠ target) or `other`. Discover's `subject` filter takes the same slugs. |

### Demo data
`npm run seed` creates `demo@mnemio.local` / `demo-password-123` (pre-verified,
profile complete, 2 decks of 8–10 cards). Skips the OTP scrape during FE
integration testing.

---

## 1. Conventions

### Base URL
- All endpoints are prefixed `/api/v1`.
- Dev: `http://localhost:3001/api/v1` (backend on **3001**; Nuxt frontend on **3000**).
- CORS: server allows `WEB_URL` only (default `http://localhost:3000`) with
  **`credentials: true`** (required so the browser sends the refresh cookie).
- Frontend `fetch` must use `credentials: 'include'` on every call.

### Authentication
- **Access token** — JWT (HS256), 15 min TTL. Claims: `sub` (userId),
  `emailVerified`, `role`. **Lives in `localStorage`**, sent as
  `Authorization: Bearer <accessToken>` on every non-public request.
- **Refresh token** — opaque base64url string (32 bytes of entropy), 30-day TTL,
  rotates on every `/auth/refresh`. **Lives in an HttpOnly cookie named
  `mnemio_refresh`**, scoped to path `/api/v1/auth`. The frontend never reads,
  writes, or sees this token — the browser handles it automatically because
  CORS uses `credentials: true`.
- **Cookie attributes:** `HttpOnly`, `SameSite=Lax`, `Path=/api/v1/auth`.
  `Secure` is set only when `NODE_ENV === 'production'` (so it works on
  `http://localhost` in dev).
- **Reuse detection:** presenting a previously-rotated refresh token revokes
  *all* of that user's refresh tokens. The next `/auth/refresh` will return
  `AUTH_INVALID_REFRESH` — force a full logout.

Public endpoints (no access token required): everything under `/auth/*`
except `/auth/me`, plus `/health`.

### Request / response format
- Bodies and responses are JSON. `Content-Type: application/json`.
- All dates are ISO 8601 UTC strings (`2026-05-25T17:42:00.000Z`).
- Birthday is `YYYY-MM-DD` (date-only).
- IDs are UUID strings.
- The refresh token is **never** present in any request body or response body —
  it's only ever in the `mnemio_refresh` cookie.

### Error envelope
Every error response follows the same shape:
```ts
type ApiError = {
  code: string;                       // machine-readable, SCREAMING_SNAKE_CASE
  message: string;                    // human-readable English (FE handles i18n)
  details?: Record<string, unknown>;  // optional, e.g. Zod tree of issues
};
```

| Status | Meaning |
|---|---|
| 400 | Validation error (`VALIDATION_ERROR` or domain code) |
| 401 | Unauthenticated (bad / expired access token, bad credentials) |
| 403 | Authenticated but not allowed (ownership check failed) |
| 404 | Not found |
| 409 | Conflict (e.g. duplicate email / username) |
| 422 | Business-rule violation |
| 429 | Rate-limited |
| 500 | Internal — backend bug |

**Codes the FE should map specifically:**
| Code | Where | UX |
|---|---|---|
| `VALIDATION_ERROR` | any | Field errors from `details` |
| `AUTH_EMAIL_TAKEN` | `POST /auth/register` | "An account already exists. Log in instead." |
| `AUTH_INVALID_CREDENTIALS` | `POST /auth/login` | "Email or password is incorrect." (do **not** distinguish "no such user" from "wrong password") |
| `AUTH_INVALID_CODE` | `POST /auth/verify-email` | "Invalid verification code." |
| `AUTH_OTP_EXHAUSTED` | `POST /auth/verify-email` | "Too many attempts. Request a new code." |
| `AUTH_OTP_COOLDOWN` | `POST /auth/resend-otp` | "Wait {N}s before requesting another code." |
| `EMAIL_NOT_VERIFIED` | `POST /auth/login` | Route the user to OTP step; `details.userId` included |
| `AUTH_INVALID_TOKEN` | any auth-required endpoint | Try `/auth/refresh`; on failure → logout |
| `AUTH_INVALID_REFRESH` | `POST /auth/refresh` | Hard logout — token is revoked or stolen |
| `AUTH_USERNAME_TAKEN` | `PATCH /users/me` | Inline field error on `username` |
| `DECK_NOT_FOUND` / `CARD_NOT_FOUND` / `SESSION_NOT_FOUND` | resource routes | 404 page or toast |
| `DECK_EMPTY` | `POST /sessions` | Disable "Study" CTA when `cardCount === 0` |
| `SESSION_NOT_ACTIVE` | `POST /sessions/:id/complete` | Refetch session, sync FE state |
| `SESSION_NO_CARDS` | `POST /sessions` | None of the `cardIds` belong to this deck — a client bug; show a generic error |
| `AI_TOO_MANY_WORDS` | `POST /ai/enrich-words` | "Max {max} words per batch — got {got}." `details.{max,got}` |
| `AI_BUDGET_EXCEEDED` | any `/ai/*` | "Daily AI quota reached." `details.kind`, `details.capPerDay` |
| `AI_PROVIDER_ERROR` | any `/ai/*` | Generic "AI is having a moment — try again." `details.providerStatus` for logs |
| `AI_VALIDATION_FAILED` | any `/ai/*` | Same UX as provider error; LLM returned garbage |
| `AI_IMAGE_MISSING` | `POST /ai/deck-from-image` · `POST /chat/conversations/:id/messages` (multipart) | Client bug — no `image` field in the multipart body. |
| `AI_IMAGE_UNSUPPORTED_TYPE` | `POST /ai/deck-from-image` · image-attached chat message | "That image type isn't supported — try PNG, JPEG, WEBP, or GIF." `details.allowed` |
| `AI_IMAGE_TOO_LARGE` | `POST /ai/deck-from-image` · image-attached chat message | "That image is too large." `details.maxBytes` |
| `IMPORT_BAD_URL` | `POST /imports/quizlet` | "URL must be a `quizlet.com` set link." |
| `IMPORT_NOT_FOUND` | `POST /imports/quizlet` | "Set is private, removed, or doesn't exist." |
| `IMPORT_PARSE_FAILED` | `POST /imports/*` · `POST /decks/:id/cards/import` | "Couldn't parse this content." Suggest pasting text instead for Quizlet. |
| `IMPORT_UPSTREAM_ERROR` | `POST /imports/quizlet` | "Quizlet didn't respond — try again." `details.providerStatus` |
| `IMPORT_BUDGET_EXCEEDED` | `POST /imports/*` | "Daily import quota reached." `details.capPerDay` |
| `OAUTH_NOT_CONFIGURED` | `/auth/oauth/*` | "Google sign-in isn't enabled on this deployment." Hide the button. |
| `OAUTH_BAD_EXCHANGE_CODE` | `POST /auth/oauth/exchange` | "Sign-in code missing — start over." |
| `OAUTH_EXCHANGE_EXPIRED` | `POST /auth/oauth/exchange` | "Sign-in took too long — start over." |
| `OAUTH_EMAIL_UNVERIFIED` | `/auth/oauth/google/callback` | Surface via the `/auth/oauth/error?reason=` redirect. |
| `AUTH_EMAIL_UNVERIFIED_LINK` | `/auth/oauth/google/callback` | The user already has an unverified password account with that email; tell them to verify it first or use a different Google account. |
| `NOT_READY` | `GET /ready` | 503 — DB ping failed. Ops-only; FE doesn't call `/ready`. |
| `CHAT_NOT_FOUND` | any `/chat/conversations/:id*` | 404 — conversation missing or owned by someone else. |
| `CHAT_BUSY` | `POST /chat/conversations/:id/messages` | 409 — a reply is already streaming in this conversation (another tab). Nothing was written; wait for it to finish. |
| `PREMIUM_REQUIRED` | any gated endpoint | 403 — feature requires an active subscription. Show paywall/upgrade modal. |
| `BILLING_NOT_CONFIGURED` | any `/billing/*` | 400 — Paddle keys absent on this deployment. Hide billing UI entirely. |
| `BILLING_NO_SUBSCRIPTION` | Billing management endpoints (including portal) | 404 — user has no subscription row. Treat the same as `plan: 'free'`. `GET /billing/subscription` returns `200 null` instead. |
| `BILLING_INVALID_STATE` | Billing actions | 409 - action not allowed in the current state. |
| `BILLING_PROVIDER_ERROR` | Billing management | 502 - Paddle request failed; no local subscription change. Provider code is logged, raw messages are not exposed. |
| `BILLING_INVOICE_NOT_FOUND` | Invoice PDF | 404 - transaction belongs to another subscription/customer or has no nonzero invoice. |
| `BILLING_PRICE_NOT_CONFIGURED` | FE checkout | Raised client-side when a plan has no Paddle price ID in `app/data/plans.ts`. |

**429 envelope:** `@fastify/rate-limit` is now configured with our standard
envelope, so a rate-limited request returns
`{ code: 'RATE_LIMITED', message, details: { retryAfter, max } }`.

### Rate limiting
- Global default: 120 req/min/IP.
- `/auth/register`, `/auth/login`: 10 req/min/IP.
- `/auth/verify-email`, `/auth/resend-otp`: 5 req/min/IP.
- `/auth/refresh`: 30 req/min/IP.

### Pagination contract
- Cursor-based. Send `?cursor=<opaque>&limit=<n>`; receive `{ items, nextCursor }`.
- `nextCursor === null` → no more pages.
- Hard cap on `limit`: **100** for general lists.
- A few endpoints expose `total` alongside the page (currently `GET /decks`) for
  list-header counters; most omit it because counting on every page is expensive.
- The cursor is **opaque** — never parse or construct it; pass it through verbatim.

```ts
type Page<T> = {
  items: T[];
  nextCursor: string | null;
};
type PageWithTotal<T> = Page<T> & { total: number };
```

---

## 2. Domain types

```ts
type User = {
  id: string;                  // uuid
  email: string;
  fullName: string | null;     // null until profile completion
  username: string | null;     // null until profile completion
  birthday: string | null;     // 'YYYY-MM-DD' or null
  avatarUrl: string | null;    // populated by POST /media/uploads?kind=avatar
  emailVerified: boolean;
  onboarded: boolean;          // false = genuinely new (first-run not finished or
                               // skipped). Route first-run by this, not needsProfile.
  role: 'user' | 'admin';
  xp: number;                  // updated atomically on session complete
  streak: number;              // ALWAYS 0 — use /stats/overview.streak instead
  createdAt: string;
  updatedAt: string;
};

// Returned at the top level of GET /auth/me and every token-issuing response
// alongside `user`. Distinct from User so auth state can hold both without nesting.
type Plan = 'free' | 'premium';

// Current subscription details. Returned by GET /billing/subscription.
// A 200 null response means no subscription row exists — treat as plan: 'free'.
type Money = { amount: number; currency: string }; // major currency units
type SubscriptionDto = {
    id: string;
    status: 'trialing' | 'active' | 'past_due' | 'paused' | 'canceled';
    plan: 'monthly' | 'annual';
    currentPeriodStart: string;
    currentPeriodEnd: string;
    cancelAtPeriodEnd: boolean;
    trialEnd: string | null;
    scheduledChange: {
        action: 'cancel' | 'pause' | 'resume';
        effectiveAt: string;
        resumeAt: string | null;
    } | null;
    price: Money | null; // what the customer pays per period: country price, incl. tax (not the base list price)
    paymentMethod: {
        brand: string;
        last4: string;
        expMonth: number | null;
        expYear: number | null;
        declineReason: string | null;
    } | null;
    pastDue: {
        amount: number;
        currency: string;
        failedAt: string;
        nextRetryAt: string | null;
        graceEndsAt: string;
    } | null;
    scheduledPlanChange: 'monthly' | 'annual' | null;
};
type Subscription = SubscriptionDto;

type DeckStats = {
  total: number;          // = cardCount
  mastered: number;       // cards reviewed to mastery (repetitions ≥ 3) — matches the FE card dot
  learning: number;       // has a progress row but not yet mastered (repetitions < 3)
  new: number;            // cards without a CardProgress row
  due: number;            // cards due now (nextReviewAt ≤ now)
  masteredPct: number;    // 0..100, rounded
};

// The fixed deck taxonomy (spec 002). Labels are the FE's job (en + uk).
type Subject =
  | 'languages' | 'medicine' | 'science' | 'math' | 'technology' | 'humanities'
  | 'social' | 'business' | 'law' | 'arts' | 'test-prep' | 'other';

type Deck = {
  id: string;
  ownerId: string;
  title: string;
  description: string;
  sourceLanguage: string;      // ISO 639-1, e.g. 'en'
  targetLanguage: string;
  isPublic: boolean;
  cardCount: number;
  coverColor: string | null;   // P2: '#RRGGBB' hex
  glyph: string | null;        // P2: short symbol/emoji, ≤ 8 chars
  subject: Subject;            // always one of the 12 fixed subjects (spec 002)
  featured: boolean;           // P2: curator-flagged for Discover home
  copyCount: number;           // P2: # of times this deck has been cloned
  sourceDeckId: string | null; // P2: id of the public deck this was copied from
  importedFrom: 'anki' | null; // set for decks created by POST /imports/apkg
  stats: DeckStats;            // P1: embedded per-deck stats
  createdAt: string;
  updatedAt: string;
};

// Discover responses use a variant that bundles an author summary so the FE
// doesn't need a second roundtrip to render a username.
type DeckWithAuthor = Deck & {
  author: {
    id: string;
    username: string | null;
    fullName: string | null;
  };
};

type Card = {
  id: string;
  deckId: string;
  word: string;
  definition: string;
  phonetic: string | null;
  reading: string | null;                // P1
  partOfSpeech: string | null;           // P1
  example: string | null;                // P1
  exampleTranslation: string | null;     // P1
  tags: string[];                        // P1
  difficulty: 'easy' | 'medium' | 'hard'; // P1; default 'medium'
  type: 'basic' | 'cloze' | 'image';     // P1; default 'basic'
  audioUrl: string | null;               // P1
  imageUrl: string | null;
  position: number;            // 0-indexed, server-assigned on create
  createdAt: string;
  updatedAt: string;
};

type CardProgress = {
  cardId: string;
  repetitions: number;
  interval: number;            // in days
  easeFactor: number;          // SM-2, min 1.3
  nextReviewAt: string;
  lastReviewedAt: string | null;
};

type SessionCounts = {
  again: number;
  hard: number;
  good: number;
  easy: number;
};

type StudySession = {
  id: string;
  userId: string;
  deckId: string;
  mode: 'flashcard' | 'multiple_choice' | 'srs';
  status: 'active' | 'incomplete' | 'complete';
  cardIds: string[];           // snapshot of the queue at session start
  cardIndex: number;
  correct: number;
  xpAwarded: number;
  cardsStudied: number;
  correctAnswers: number;
  srsEnabled: boolean;         // mirrors the FE mode-picker's SRS toggle
  counts: SessionCounts;       // P1: per-grade tally
  revisitCardIds: string[];    // P1: cards the user flagged to revisit
  durationMs: number;          // P1: ms spent in this session
  runId: string | null;        // groups the per-deck sessions of one review run
  startedAt: string;
  endedAt: string | null;
  completedAt: string;
};

type Rating = 'again' | 'hard' | 'good' | 'easy';

type Achievement = {
  id: string;                  // = key
  key: string;
  name: string;
  description: string;
  iconKey: string;             // FE maps to the actual asset
  earned: boolean;
  earnedAt: string | null;
  progress: number;            // 0..100
};

type Preference = {
  interests: string[];
  goal: string | null;
  nativeLanguage: string | null;
  learningLanguages: string[];
  avatarHue: number | null;    // 0..360
  mimiPlacement: 'left' | 'right' | null;
  mascot: 'panda' | 'red' | 'pink' | 'axolotl'; // panda when stored null
  palette: 'green' | 'violet' | 'pink'; // green when stored null
  defaultStudyMode: 'srs' | 'know' | null;
  favorites: string[];         // deckIds
  updatedAt: string;
};

// Returned on every token-issuing auth response + GET /auth/me.
type WelcomeState = {
  hasDeck: boolean;
  hasSession: boolean;
  hasReviewed: boolean;
};

// Ephemeral card draft — used as both the AI-enrichment / generate-deck /
// deck-from-image output and the /imports/* output, so the FE renders one
// review/preview UI for all four sources. For deck-from-image specifically,
// `example` is the actual sentence the word appeared in on the image (not a
// generated one) whenever the source material had one.
type AiCardDraft = {
  word: string;
  definition: string;
  phonetic?: string;
  partOfSpeech?: string;
  example?: string;
  exampleTranslation?: string;
  tags?: string[];
  difficulty?: 'easy' | 'medium' | 'hard';
};

// Real-time chat (POST /chat/*). Conversations are server-persisted so the
// user can resume across devices. Messages are append-only — re-sending the
// same prompt creates a new ChatMessage row, never edits an existing one.
type Conversation = {
  id: string;
  title: string;           // auto-set from the first user message; user can rename
  createdAt: string;
  updatedAt: string;
  lastMessageAt: string;   // drives sidebar order
};

type ChatMessageRole = 'user' | 'assistant' | 'system';
type ChatMessageStatus = 'complete' | 'partial' | 'streaming';
// 'partial'   — the stream was cut; the content so far is saved, and the FE may
//               offer Retry (send `retryOf` so the failed pair is replaced).
// 'streaming' — a reply is being generated for this row right now. Show the
//               typing indicator and re-fetch; never render it as interrupted.

type ChatMessage = {
  id: string;
  conversationId: string;
  role: ChatMessageRole;
  content: string;                 // plain text or markdown — no HTML
  status: ChatMessageStatus;
  tokensInput: number | null;      // assistant rows only
  tokensOutput: number | null;     // assistant rows only
  attachments?: ChatAttachment[];  // present when the assistant ran a tool
  createdAt: string;
};

// Structured side-effect produced when the chat model called a tool. Today
// the only kind is 'deck' (the create_deck / add_cards tools). Future tools
// (audio, image, study session…) extend this discriminated union without
// breaking the FE contract.
type ChatAttachment = {
  type: 'deck';
  deckId: string;
  title: string;
  cardCount: number;                  // the deck's CURRENT total after the tool ran
  action?: 'created' | 'appended';    // 'created' = create_deck, 'appended' = add_cards
  addedCount?: number;                // cards just appended (only on action: 'appended')
  skippedCount?: number;              // requested words already in the deck, so not
                                      // duplicated (only on action: 'appended')
  sourceLanguage?: string;            // the deck's definitions language (ISO 639-1)
  targetLanguage?: string;            // the deck's words language (ISO 639-1)
                                      // (both absent on messages saved before 2026-09)
};
```

### `needsProfile` flag
Most auth responses include `needsProfile: boolean` alongside `user`. It's
`true` when `user.username` or `user.fullName` is `null`. **Use this flag — not
local heuristics — to decide whether to send the user to the account-details
step.**

### `welcome` flags
Auth responses also carry a `welcome` block — three booleans the FE can use to
pick between the empty-state dashboard and "Continue studying":
```ts
welcome: {
  hasDeck:     boolean,  // user has authored at least one deck
  hasSession:  boolean,  // user has at least one completed study session
  hasReviewed: boolean,  // user has at least one CardProgress row
}
```
Computed via three `count > 0` probes in parallel (~3ms). Refreshed on every
`/auth/me`, `/auth/login`, `/auth/refresh`, `/auth/verify-email` — so once a
user creates their first deck, the next response flips `hasDeck`.

---

## 3. Endpoint reference

### Auth

All auth responses that issue tokens set the `mnemio_refresh` HttpOnly cookie
as a side effect; the JSON body contains **only** `accessToken`, `user`,
`needsProfile`. Frontend stashes `accessToken` in `localStorage` and forgets
the cookie exists.

#### `POST /auth/register`  *(public)*
Create an unverified user; trigger OTP email. **No tokens issued.**
```ts
// Request
{ email: string; password: string }   // password ≥ 8 chars

// 201 Response
{ userId: string; email: string }

// Errors: 409 AUTH_EMAIL_TAKEN · 400 VALIDATION_ERROR
```

#### `POST /auth/verify-email`  *(public)*
Consume an OTP; on success, mark verified (first time only), set refresh cookie,
return access token. **A valid, unexpired code is required on every call**, also
for an already-verified account (that is how `/auth/email-code` signs people in).
```ts
// Request
{ userId: string; code: string }      // 6-digit code

// 200 Response  +  Set-Cookie: mnemio_refresh=...
{ accessToken: string; user: User; needsProfile: boolean; welcome: WelcomeState }

// Errors: 400 AUTH_INVALID_CODE · 400 AUTH_OTP_EXHAUSTED
```

#### `POST /auth/email-code`  *(public)*
Passwordless sign-up **or** sign-in (works in in-app browsers where Google is
blocked). Unknown email → creates a passwordless, unverified account with a
random username (`visual_learner4821`). Then emails a 6-digit code; finish with
`POST /auth/verify-email { userId, code }`. Same response for new and existing
emails. 60-second cooldown per user; 5/min/IP.
```ts
// Request: { email: string }
// 200 Response: { userId: string; cooldownSeconds: number }
// Errors: 400 VALIDATION_ERROR · 429 AUTH_OTP_COOLDOWN
```

#### `POST /auth/resend-otp`  *(public)*
60-second cooldown per user.
```ts
// Request: { userId: string }
// 200 Response: { ok: true; cooldownSeconds: number }
// Errors: 429 AUTH_OTP_COOLDOWN (message includes remaining seconds)
```

#### `POST /auth/login`  *(public)*
```ts
// Request: { email: string; password: string }

// 200 Response  +  Set-Cookie: mnemio_refresh=...
{ accessToken: string; user: User; needsProfile: boolean; welcome: WelcomeState }

// Errors:
// 401 AUTH_INVALID_CREDENTIALS
// 401 EMAIL_NOT_VERIFIED  (details.userId — route the user to OTP step)
```

#### `POST /auth/refresh`  *(public — uses cookie, **no body**)*
Reads `mnemio_refresh` cookie, rotates the token (old one revoked, new one
sent via `Set-Cookie`), returns a fresh access token.
```ts
// Request: (no body)
// 200 Response  +  Set-Cookie: mnemio_refresh=... (rotated)
{ accessToken: string; user: User; needsProfile: boolean; welcome: WelcomeState }

// Errors: 401 AUTH_INVALID_REFRESH  → hard logout (cookie was rotated/stolen)
```

#### `POST /auth/logout`  *(public — uses cookie, **no body**)*
Revokes the current refresh token and clears the cookie. Idempotent.
```ts
// 204 No Content  +  Set-Cookie: mnemio_refresh=; Max-Age=0
```
FE should also delete `accessToken` from `localStorage` after this call.

#### `GET /auth/me`  *(auth)*
```ts
// 200 Response: { user: User; needsProfile: boolean; welcome: WelcomeState; plan: Plan }
// Errors: 401 AUTH_INVALID_TOKEN → try /auth/refresh
```
`plan` is the fast entitlement check — `'premium'` when the user has an active
subscription (`status ∈ {trialing, active, past_due, canceled}` and
`currentPeriodEnd > now`). Use it to show/hide UI. The server enforces gating
independently; the FE never fully trusts it for hard access control.

#### Google OAuth flow (3 endpoints)

End-to-end:
1. FE redirects the user to `GET /auth/oauth/google?returnOrigin=<this FE's
   own origin>` (backend sets state + PKCE cookies, redirects to Google).
   `returnOrigin` is validated against `WEB_URLS` (falling back to `WEB_URL`
   if unset/not on the allowlist) and stashed in a cookie alongside state/PKCE
   — this is what lets multiple deployed frontends (e.g. a dev and a prod
   origin) share one backend without OAuth always landing back on whichever
   origin `WEB_URL` happens to be. Omitting it, or passing an origin not on
   the allowlist, just falls back to `WEB_URL` — nothing breaks.
2. Google sends the user to `/auth/oauth/google/callback?code=...&state=...`.
   Backend validates state, exchanges the code, looks up or creates the
   user, **sets the `mnemio_refresh` cookie**, generates a short-lived
   exchange code, and 302-redirects to
   `${returnOrigin}/auth/oauth/callback?code=<short_lived>` (the origin
   stashed in step 1, re-validated against the current allowlist; `WEB_URL`
   if none was stashed).
3. FE swaps the short code via `POST /auth/oauth/exchange { code }` and
   gets `{ accessToken, user, needsProfile, welcome }`.

Identity-linking policy:
- Existing OAuth identity for `(provider, providerUserId)` → sign in that user.
- Existing **verified** password user with the same email → link OAuth
  identity, sign in.
- Existing **unverified** password user with the same email → error
  `AUTH_EMAIL_UNVERIFIED_LINK` (would let an attacker hijack a half-finished
  registration).
- Else → create a new user with `emailVerifiedAt = now()`, link identity, sign in.

```ts
GET /auth/oauth/google?returnOrigin=<optional>  → 302 to https://accounts.google.com/...
GET /auth/oauth/google/callback?code=&state=
  → on success: 302 to ${returnOrigin ?? WEB_URL}/auth/oauth/callback?code=<short>
  → on failure: 302 to ${returnOrigin ?? WEB_URL}/auth/oauth/error?reason=<...>
                 (reasons: missing_state | bad_state | missing_code |
                  exchange_failed | OAUTH_EMAIL_UNVERIFIED | etc.)

POST /auth/oauth/exchange
  Body: { code: string }
  200:  { accessToken, user, needsProfile, welcome }   // refresh cookie already set
  Errors:
    400 OAUTH_BAD_EXCHANGE_CODE
    400 OAUTH_EXCHANGE_EXPIRED      — older than 60s or already redeemed
    400 OAUTH_NOT_CONFIGURED        — server is missing Google creds
```

### Users

#### `PATCH /users/me`  *(auth)*
Profile completion. All fields optional; at least one required.
```ts
// Request
{
  fullName?: string;      // trimmed, 1–64 chars
  username?: string;      // 3–24 chars, /^[a-zA-Z0-9_]+$/, lowercased server-side,
                          // reserved names rejected (admin, root, mnemio, …)
  birthday?: string;      // 'YYYY-MM-DD'; must be ≥ 13 years ago
  avatarUrl?: null;       // only null is accepted — removes the profile photo
                          // (upload a new one via POST /media/uploads?kind=avatar)
  onboarded?: true;       // first-run finished or skipped; idempotent (keeps the
                          // first timestamp), can't be set back to false
}

// 200 Response: { user: User; needsProfile: boolean }

// Errors: 400 VALIDATION_ERROR · 409 AUTH_USERNAME_TAKEN
```

#### `DELETE /users/me`  *(auth)*
Permanently delete the signed-in account. Cascades wipe decks, cards,
sessions, progress, achievements, preferences, AI usage, refresh tokens,
email verifications, and OAuth identities. `audit_log` rows survive with
`userId = NULL` (security trail). Idempotent — re-issuing returns 204.
```ts
// Request: (no body)
// 204 No Content  +  Set-Cookie: mnemio_refresh=; Max-Age=0
```
FE should also delete `accessToken` from `localStorage` and hard-redirect
to the marketing landing page.

### Decks

#### `GET /decks`  *(auth)*
```ts
// Query: ?cursor?=string&limit?=number(<=100)&q?=string  default limit 20
// 200 Response: PageWithTotal<Deck>
//   = { items: Deck[]; nextCursor: string | null; total: number }
```
`q` does case-insensitive `contains` over `title` + `description`. Sort:
`updatedAt DESC, id DESC` (stable keyset). `total` is the full match count for
the filter, independent of the current page.

Example (after `npm run seed`):
```json
{
  "items": [
    { "id": "…", "title": "Japanese: Hiragana Starter", "cardCount": 10, "…": "…" },
    { "id": "…", "title": "Spanish: Greetings & Basics", "cardCount": 8,  "…": "…" }
  ],
  "nextCursor": null,
  "total": 2
}
```

#### `POST /decks`  *(auth)*
```ts
// Request
{
  title: string;              // 2–120 chars
  description?: string;       // ≤ 500 chars, default ''
  sourceLanguage: string;     // supported language: ISO 639-1 code, region tag
  targetLanguage: string;     // ("uk-UA"), alias ("ua", "eng") or name ("English",
                              // "українська") — stored as the ISO 639-1 code.
                              // Unsupported → 400 "Unrecognized language".
  isPublic?: boolean;         // privacy toggle; **default false** (private)
  coverColor?: string | null; // P2: '#RRGGBB' hex
  glyph?: string | null;      // P2: 1–8 chars (emoji ok)
  subject?: Subject;          // fixed list; omitted → 'languages' if source ≠ target, else 'other'.
                              // Anything else (legacy slug, free text, null) → 400 VALIDATION_ERROR.
}
// 201 Response: Deck
```
> **Privacy:** `isPublic` is enforced server-side. A deck is **private by
> default** (`isPublic: false`) — omitting the field creates a private deck.
> A **public** deck is viewable/copyable by anyone; a private deck is visible
> only to its owner. `isPublic` is owner-settable on create and `PATCH` and is
> returned on every `Deck`. Discovery surfaces (`GET /discover/*`,
> `/discover/categories` counts, featured) already exclude private decks — they
> never appear in results or counts.

#### `GET /decks/:id`  *(auth)*
The FE's Deck Detail page, study queue, and Add Card flow all assume the entire
card list is present, so the deck detail returns cards **inline** rather than
paged. Hard cap is 1000 (matches the FE per-deck limit).

Returns to the **owner** OR any authenticated user when the deck is
`isPublic = true` (see invariant #9). `role`/`isOwner` tell the FE which UI to
render; `stats` always reflect **the requester's** SRS, never the owner's. A
private deck 404s for non-owners.
```ts
// Query: ?cardsLimit?=number(<=1000)  default 1000

// 200 Response
{
  deck: Deck;                // deck.stats = the REQUESTER's progress
  cards: Card[];             // sorted by (position ASC, id ASC), up to cap
  role: 'owner' | 'viewer';
  isOwner: boolean;
}
// Errors: 404 DECK_NOT_FOUND   (also when a non-owner requests a private deck)
```
**Access:** owner always sees their own deck; a public deck is viewable by
anyone. A **private deck requested by a non-owner returns `404 DECK_NOT_FOUND`**
(intentionally not `403` — so private decks aren't enumerable). For a non-owner
viewing a public deck, `deck.stats` is viewer-scoped and therefore neutral
(all cards `new`).
Example:
```json
{
  "deck": { "id": "…", "title": "Japanese: Hiragana Starter", "cardCount": 10, "…": "…" },
  "cards": [
    { "id": "…", "deckId": "…", "word": "あ", "definition": "a (vowel)", "phonetic": "/a/", "position": 0, "…": "…" },
    { "id": "…", "deckId": "…", "word": "い", "definition": "i (vowel)", "phonetic": "/i/", "position": 1, "…": "…" }
  ]
}
```

#### `PATCH /decks/:id`  *(auth)*
```ts
// Request: any subset of the POST /decks body, including isPublic /
//          coverColor / glyph / subject. null clears coverColor / glyph;
//          `subject` is never null (400) — it must be one of the 12.
// 200 Response: Deck
```

#### `DELETE /decks/:id`  *(auth)*
```ts
// 204 No Content   (cascades to cards, progress, sessions)
```

#### `GET /decks/:id/export?format=csv|json`  *(auth)*
File download of every card in the deck (in `position` order).
- `csv` (default): columns `word,definition,phonetic,reading,partOfSpeech,
  example,exampleTranslation,tags,difficulty,type`. `tags` are joined with
  `;`. Quoting follows RFC 4180 for embedded commas, quotes, and newlines.
- `json`: `{ deck: { title, description, sourceLanguage, targetLanguage },
  cards: Card[] }` — drop IDs, timestamps, and media URLs (those don't
  re-import).

```ts
// 200 Response:
//   Content-Type: text/csv | application/json
//   Content-Disposition: attachment; filename="<deck-slug>.<ext>"
//   Body: file payload
// Errors: 404 DECK_NOT_FOUND
```

#### `POST /decks/:id/cards/import`  *(auth)*
Bulk-add cards to an existing deck from a CSV or JSON payload (typically
produced by `GET /decks/:id/export` from this app or another). Pasted text
is fine — multipart isn't required.
```ts
// Request
{
  format: 'csv' | 'json';
  text: string;       // ≤ 1 000 000 chars
}

// 201 Response: { created: number; newAchievements: Achievement[] }
// newAchievements: any achievement(s) unlocked by this import, empty array
// otherwise — see "Achievements" below.

// Errors:
// 400 VALIDATION_ERROR        — empty body or unknown format
// 404 DECK_NOT_FOUND          — caller doesn't own the deck
// 422 IMPORT_PARSE_FAILED     — couldn't extract any cards from the input
```

CSV must include a header row with at least `word` and `definition`.
Unknown columns are ignored. Invalid `difficulty`/`type` values are
dropped (the import doesn't fail). JSON accepts either a bare card array
or `{ deck?, cards: [...] }` — `deck` metadata is ignored, only `cards`
are imported.

### Cards

#### `POST /decks/:id/cards`  *(auth)*
```ts
// Request — all fields beyond word/definition optional (P1 rich fields)
{
  word: string;                          // 1–120 chars
  definition: string;                    // 1–1000 chars
  phonetic?: string;                     // ≤ 120 chars
  reading?: string;                      // ≤ 120 chars
  partOfSpeech?: string;                 // ≤ 40 chars
  example?: string;                      // ≤ 500 chars
  exampleTranslation?: string;           // ≤ 500 chars
  tags?: string[];                       // ≤ 20 tags, each ≤ 40 chars
  difficulty?: 'easy' | 'medium' | 'hard';  // default 'medium'
  type?: 'basic' | 'cloze' | 'image';    // default 'basic'
  audioUrl?: string;                     // URL
  imageUrl?: string;                     // URL
}
// 201 Response: Card & { newAchievements: Achievement[] }
// newAchievements: unlocked by this create, empty otherwise — see "Achievements".
```

#### `POST /decks/:id/cards/bulk`  *(auth)*
```ts
// Request: { cards: <same field set as POST /decks/:id/cards>[] }   // 1–100 items
// 201 Response: { created: number; newAchievements: Achievement[] }
```

#### `PATCH /cards/:id`  *(auth)*
```ts
// Request: any subset of the create body + { position? }
// 200 Response: Card
// Errors: 404 CARD_NOT_FOUND · 403 CARD_FORBIDDEN
```

#### `DELETE /cards/:id`  *(auth)*
```ts
// 204 No Content  (deck.cardCount recomputed)
```

### Sessions

**Invariant:** at most one `active` session per user. Both `POST /sessions` and
`POST /sessions/:id/resume` enforce this atomically — any pre-existing active
session is flipped to `incomplete` before the new one becomes `active`.

#### `POST /sessions`  *(auth)*
```ts
// Request: {
//   deckId: string;
//   mode: 'flashcard' | 'multiple_choice' | 'srs';
//   srsEnabled?: boolean;      // default true; false = "Just browse" (no SM-2 grading)
//   cardIds?: string[];        // 1–1000 uuids: the cards this round will show, in order.
//                              // Intersected with the deck's cards; none left → 400 SESSION_NO_CARDS.
//                              // Absent = the whole deck.
//   runId?: string;            // uuid; groups the sessions of one review run (see below)
// }

// 201 Response: StudySession  (status: 'active', cardIds: deck snapshot or the
//                              requested subset, cardIndex: 0, correct: 0)
// Errors: 404 DECK_NOT_FOUND · 400 DECK_EMPTY · 400 SESSION_NO_CARDS
```
> **Review runs.** `/review` keeps no session open while reviewing. When the run
> ends (or the user leaves) the client writes one session per deck it touched —
> `POST /sessions { deckId, mode, srsEnabled, runId, cardIds }` then
> `POST /sessions/:id/complete { correct, counts, revisitCardIds, durationMs }` —
> sequentially, all with the same client-generated `runId`. Only the first of
> them to complete gets the +25 (invariant #5), so a run over N decks earns
> exactly `10 × Σcorrect + 25`.

#### `PATCH /sessions/:id`  *(auth)*
Append progress and Session Summary state mid-session. **At least one** field
required; FE patches incrementally.
```ts
// Request
{
  cardIndex?: number;
  correct?: number;
  counts?: { again, hard, good, easy };     // P1: per-grade tally
  revisitCardIds?: string[];                // P1: ≤ 1000 ids
  durationMs?: number;                      // P1: ms spent so far
}
// 200 Response: StudySession
// Errors: 404 SESSION_NOT_FOUND  (also if no longer 'active')
```

#### `POST /sessions/:id/complete`  *(auth)*
Close session. **XP is server-computed**: `correct * 10 + 25`, where the +25 is
skipped if another session with the same `runId` already completed. User's total
XP incremented atomically.
```ts
// Request: optional; an empty body behaves exactly as before.
// {
//   correct?: number;
//   counts?: { again, hard, good, easy };
//   revisitCardIds?: string[];                // ≤ 1000 ids
//   durationMs?: number;
// }
// Same field rules as PATCH /sessions/:id. Applied and completed in a single
// write, so XP uses the snapshot's `correct`.
// 200 Response: StudySession & { newAchievements: Achievement[] }
//   (status: 'complete', xpAwarded set)
// Errors: 400 SESSION_NOT_ACTIVE · 404 SESSION_NOT_FOUND
```
> **Side effect:** `user.xp` increases by `xpAwarded`. The response contains the
> session, not the user — refresh user state via `GET /auth/me` (or
> `GET /dashboard.stats.xp`) if the UI shows it.
> `newAchievements`: any achievement(s) unlocked by finishing this session,
> empty array otherwise — see "Achievements" below.
> **Browse-mode activity:** when the session was started with `srsEnabled: false`,
> completing it also rolls the day's `dailyActivity` counters
> (`reviews += cardsStudied`, `correct += correctAnswers`) directly, since a
> browse-mode session never calls `POST /srs/rate` per-card. SRS sessions get
> this per-card via `/srs/rate` instead, so it is not duplicated here.

#### `POST /sessions/:id/exit`  *(auth)*
Explicit user-triggered exit. Marks an active session as `incomplete` (no XP
awarded). Use this for the "Exit" button in study mode.
```ts
// Request: (empty body)
// 200 Response: StudySession  (status: 'incomplete', endedAt set)
// Errors: 404 SESSION_NOT_FOUND  (no active session with that id)
```

#### `POST /sessions/:id/resume`  *(auth)*
Flip an incomplete session back to `active`. Atomically marks any *other*
currently-active session as `incomplete` first.
```ts
// Request: (empty body)
// 200 Response: StudySession  (status: 'active')
// Errors: 404 SESSION_NOT_FOUND  (no incomplete session with that id)
```

#### `GET /sessions/active`  *(auth)*
Current active session (or `null`).
```ts
// 200 Response: { session: StudySession | null }
```

#### `GET /sessions/incomplete`  *(auth)*
Most-recent incomplete session (or `null`). Powers "Continue studying" CTA.
```ts
// 200 Response: { session: StudySession | null }
```

### SRS

#### `POST /srs/rate`  *(auth)*
Rate a card. Server runs Mnemio's SRS engine (`services/srs-engine.ts`,
spec in `docs/srs-algorithm.md`, checked against transitions recorded from
Anki) and upserts the user's `CardProgress`.
```ts
// Request: { cardId: string; rating: 'again' | 'hard' | 'good' | 'easy'; tz?: string /* IANA; else X-Timezone header */ }
// 200 Response: CardProgress & {
//   newAchievements: Achievement[];
//   requeueAt: string | null;   // set while the card is in an intraday (re)learning step
//   previews: Previews | null;  // button previews for that next appearance
// }
// Errors: 404 CARD_NOT_FOUND · 403 CARD_FORBIDDEN · 400 VALIDATION_ERROR (bad tz)
```
`CardProgress` additionally carries `state: 'new'|'learning'|'review'|'relearning'`,
`lapses`, `leeched`, `remainingSteps`, `reps`.

Defaults (Anki-compatible): learning steps 1m 10m, relearning 10m, graduating 1d / easy 4d,
starting ease 2.5 (min 1.3; again −0.2, hard −0.15, easy +0.15), easy bonus 1.3,
hard ×1.2, lapse multiplier 0, max interval 36500d, leech at 8 lapses, review
fuzz and learning-step fuzz (deterministic per card + reps). `hard` is a pass.
Review days roll over at 04:00 in `tz`. `repetitions` = consecutive passing
answers (again → 0), which keeps the mastery rule (`repetitions >= 3`).

```ts
type Previews = Record<'again'|'hard'|'good'|'easy', { kind: 'secs' | 'days'; value: number }>;
```

#### `GET /srs/queue`  *(auth)*
The Anki-style study queue for "now", ready to render in one response (no
client-side per-deck fan-out).
```ts
// Query: ?deckId?=uuid
//        &deckIds?=uuid,uuid,…   // 1–50, comma-separated, deduped; NOT with deckId
//        &extraNew?=0..100       // only meaningful with deckId; ignored otherwise
//        &limit?=number(<=2000, due reviews; default 200)
// Timezone: X-Timezone header (else ?tz), as everywhere else
// 200 Response
{
  items: {
    card: Card;                     // the full card, as GET /decks/:id returns it
    state: SrsState;
    dueAt: string | null;           // null for new cards
    previews: Previews;
    progress: CardProgress | null;  // includes deckId; null for new cards
    deckId: string;
    deckTitle: string;
  }[];
  counts: { new: number; learning: number; review: number };
  nextDueAt: string | null;      // earliest future due beyond the returned items
  newAvailable: number;          // new cards held back by the daily limit
  limits: { newPerDay: number; newIntroducedToday: number };
  byDeck: {
    deckId: string;
    deckTitle: string;
    coverColor: string | null;
    glyph: string | null;
    due: number;                 // ≥ 0
    nextDueAt: string | null;    // earliest scheduled review of the deck's studied cards
  }[];
}
// Errors: 404 DECK_NOT_FOUND · 403 CARD_FORBIDDEN (deckId only) · 400 VALIDATION_ERROR
```
With `deckId`: due (re)learning + due reviews + new cards by `position`
(20/day per deck, + `extraNew`). With `deckIds`: the same due cards as the
unscoped queue, narrowed to those decks (no new cards; `limit` caps reviews
across the selection). If **any** id is missing or private-not-owned → `404
DECK_NOT_FOUND` (not 403, so private decks can't be enumerated). `deckId` +
`deckIds`, more than 50 ids, an empty list or a non-uuid → `400
VALIDATION_ERROR`. Without either: due cards across all accessible
decks, no new cards. Order: due learning, then reviews with new cards mixed in
evenly, then learning cards due within 20 minutes (learn-ahead).

`byDeck` is always present (may be `[]`): every deck in the request's scope the
user has studied (has SRS progress in), with the due cards the query would
return **ignoring `limit`** (`nextReviewAt ≤ now`, plus intraday
learning/relearning within the learn-ahead window). New cards are never
counted; `due` may be `0` (nothing due yet; see `nextDueAt`). Order:
`due DESC, nextDueAt ASC, deckTitle ASC, deckId ASC`. Powers the `/review` hub.

#### `DELETE /srs/decks/:deckId/progress`  *(auth)*
```ts
// 200 Response
{ deleted: number }   // progress rows removed (0 when there were none)
// Errors: 400 VALIDATION_ERROR (deckId not a uuid)
```
"Remove from Practice": deletes only the caller's `CardProgress` rows for the
deck's cards, so its cards become new again and the deck leaves `byDeck`.
Sessions, XP and daily activity are kept.

#### `GET /srs/due`  *(auth)*
```ts
// Query: ?limit?=number(<=200)  default 50

// 200 Response
{
  items: {
    cardId: string;
    deckId: string;
    word: string;
    definition: string;
    phonetic: string | null;
    nextReviewAt: string;
    interval: number;
    easeFactor: number;
    repetitions: number;
  }[];
}
```
`nextReviewAt ASC` (most-overdue first). Only cards with an existing
`CardProgress` row appear (i.e. rated at least once and now due).

#### `GET /srs/progress`  *(auth)*
Full progress map for the user. Powers the FE's `srs.progress` store. Capped
at 2000 entries (well above the MVP perf budget of 200 decks × 1000 cards =
200k cards, but only studied cards have rows).
```ts
// Query: ?limit?=number(<=2000)  default 2000

// 200 Response: { items: CardProgress[] }   // sorted by nextReviewAt ASC
```

### Dashboard

#### `GET /dashboard`  *(auth)*
One round-trip for the dashboard / home page.
```ts
// 200 Response
{
  stats: { decks: number; cards: number; xp: number };
  dueCount: number;
  recentDecks: Deck[];            // up to 5, by updatedAt DESC
  continueStudying: StudySession | null;
  lastPracticedDeck: Deck | null; // deck of the most recent session (any status)
  mostPracticedDecks: Deck[];     // up to 4, ranked by session count desc
}
```
**Home "Quick continue" CTA:** resume `continueStudying` via
`POST /sessions/:id/resume` when it's non-null; otherwise start a fresh session
on `lastPracticedDeck` via `POST /sessions`. `lastPracticedDeck` is `null` only
when the user has never started a session.

**Home "Most practiced" quick-start block:** render `mostPracticedDecks` (≤ 4,
ranked by number of study sessions, ties broken by most recent session). Each
entry is a full `Deck` with embedded `stats`, so a card can call
`POST /sessions { deckId, mode }` directly. Empty array until the user has
practiced at least one deck.

### Preferences  *(P1)*

User preferences live on a separate endpoint from `/users/me` so the FE can
PATCH them independently (avatar hue picker, favorite toggle, onboarding goals,
etc.).

#### `GET /users/me/preferences`  *(auth)*
Lazy-creates an empty row on first access; never returns 404.
```ts
// 200 Response: Preference
```

#### `PATCH /users/me/preferences`  *(auth)*
All fields optional; **at least one** required. `null` clears nullable fields; arrays
replace. Mascot/palette accept only enum strings (not null); invalid values return 400 `VALIDATION_ERROR`.
```ts
// Request
{
  interests?: string[];            // ≤ 40 items, each ≤ 40 chars
  goal?: string | null;            // 1–120 chars, or null to clear
  nativeLanguage?: string | null;  // same rules as Deck languages (see POST /decks)
  learningLanguages?: string[];    // ≤ 10 entries
  avatarHue?: number | null;       // 0..360
  mimiPlacement?: 'left' | 'right' | null;
  mascot?: 'panda' | 'red' | 'pink' | 'axolotl';
  palette?: 'green' | 'violet' | 'pink';
  favorites?: string[];            // deckIds, ≤ 500
  defaultStudyMode?: 'srs' | 'know' | null; // null = ask every time
}
// 200 Response: Preference
// Errors: 400 VALIDATION_ERROR
```

### Achievements  *(P1)*

Catalog is server-defined (currently 7 entries: `first_steps`, `quick_learner`,
`marathoner`, `accuracy_ace`, `reviewer_100`, `builder_50`, `polyglot`).
Evaluated automatically on `/sessions/:id/complete`, `/srs/rate`, and card
create.

#### `GET /achievements`  *(auth)*
```ts
// 200 Response: { items: Achievement[] }
```
Each entry includes `earned: boolean`, `earnedAt: string|null`, and
`progress: 0..100` so the FE can show progress bars even before unlock.

**Instant unlock delivery:** rather than requiring a poll of `GET /achievements`,
newly-earned achievements ride along on the response of the triggering call —
`POST /srs/rate`, `POST /sessions/:id/complete`, `POST /decks/:id/cards`,
`POST /decks/:id/cards/bulk`, and `POST /decks/:id/cards/import` all include a
`newAchievements: Achievement[]` field (empty when nothing unlocked). This is
how the FE shows an unlock toast the instant it happens, mid-session included.

Each `UserAchievement` also tracks `notifiedAt` (not exposed on `Achievement`
directly): null until the unlock has been acknowledged via `POST
/achievements/ack`. This is the persistent, cross-device "seen" flag backing
the notification bell — it's what stops the same unlock from re-toasting on a
later visit.

#### `GET /achievements/unseen`  *(auth)*
Achievements that are earned but not yet acknowledged (`notifiedAt IS NULL`),
oldest first. Powers the notification-bell dropdown/badge and lets a client
catch up on unlocks it missed (e.g. earned on another device/tab) — call this
once on boot in addition to reacting to `newAchievements` on trigger responses.
```ts
// 200 Response: { items: Achievement[] }
```

#### `POST /achievements/ack`  *(auth)*
Marks unseen achievements as acknowledged so they stop appearing in
`GET /achievements/unseen` / as toasts.
```ts
// Request: { keys?: string[] }   // omit (or []) to ack everything unseen
// 200 Response: { acknowledged: string[] }   // keys actually acked
```

### Statistics  *(P1)*

Backed by a `DailyActivity` rollup table that updates on every `/srs/rate`
(and on browse-mode `/sessions/:id/complete`).
All endpoints scoped to the authenticated user.

**Local days (`X-Timezone`).** The client sends its IANA zone on every request
as the `X-Timezone` header (e.g. `Europe/Kyiv`; a `tz` query param is also
accepted). `/srs/rate` and `/sessions/:id/complete` roll activity into the
user's **local** calendar day, and `/stats/overview` (range windows + streak),
`/stats/series` (labels are local `YYYY-MM-DD` days) and `/stats/activity`
("today"/current month) read in the same zone. Missing or invalid zone → UTC.
Rows written before this change stay on their UTC day.

#### `GET /stats/overview?range=7|30|90|all`  *(auth)*  — default `30`
```ts
// 200 Response
{
  range: '7' | '30' | '90' | 'all';
  reviewed: number;        // total reviews in the range
  correct: number;         // total correct (rating 'good' | 'easy') in the range
  retention: number;       // 0..100, rounded
  streak: number;          // consecutive-day streak ending today (UTC)
  dueCount: number;        // cards due now (same as /srs counter)
  trends: {
    reviewed:  { current: number; previous: number; deltaPct: number };
    retention: { current: number; previous: number; deltaPct: number };
  };
}
```
`trends.*.previous` is the same-length window immediately before the current
one (e.g. `range=30` compares last 30 days vs the 30 days before that).
`deltaPct` is rounded.

#### `GET /stats/series?range=7|30|90|all`  *(auth)*  — default `30`
Per-day review counts. Always one point per day in the range, including zeros.
```ts
// 200 Response
{
  range: '7' | '30' | '90' | 'all';
  points: { label: string; value: number }[];  // label = 'YYYY-MM-DD' UTC
}
```

#### `GET /stats/activity`  *(auth)*
Year heatmap (53 weeks × 7 days, Sun..Sat) and current-month calendar.
```ts
// 200 Response
{
  yearHeat: number[][];                    // 53 columns × 7 rows; values = reviews
  monthCalendar: {
    month: string;                         // 'YYYY-MM' (current UTC month)
    days: ({ date: string; reviews: number } | null)[];
    //   ^ leading nulls pad to start of week; each entry is one day of the month
  };
}
```

#### `GET /stats/decks`  *(auth)*
Per-deck performance for the Statistics screen.
```ts
// 200 Response
{
  items: {
    deckId: string;
    title: string;
    cardCount: number;
    masteryPct: number;       // 0..100 — % of cards with repetitions >= 3
    progressPct: number;      // 0..100 — graded: Σ min(repetitions, 3) / (cardCount × 3)
    retention: number;        // 0..100 — proxy from CardProgress repetitions
    reviewed: number;         // all-time review count over the deck's cards
  }[];
}
```
> Note: until a per-rating event log lands (post-P1), `retention` and
> `reviewed` come from `CardProgress.repetitions` as a proxy. Matches the FE's
> current `useDeckStats` heuristic — same numbers either way.

#### Session-based stats — timezone note
`/stats/study-time`, `/stats/decks-studied`, and `/stats/card-series` aggregate
**completed study sessions** (not the DailyActivity rollup) and bucket by the
user's **local calendar day**. Pass `tz` as an IANA zone (e.g. `Europe/Kyiv`);
omitted → `UTC`; an unknown zone → `400 VALIDATION_ERROR`. `range` handling
matches the other stats endpoints (`7 | 30 | 90 | all`, default `30`); per-day
series cap `all` at 365 points. Only completed sessions are counted and each
session completes once, so nothing is double-counted. Session `durationMs` is
persisted on `POST /sessions/:id/complete` (the client's PATCHed active duration
if any, else wall-clock since `startedAt`).

#### `GET /stats/study-time`  *(auth)*  — item 2
Per-day total study time (sum of completed-session durations), local-day
bucketed. Same shape/range handling as `/stats/series`; one point per day
including zeros, oldest → today. `value` is **milliseconds**.
```ts
// Query: ?range?=7|30|90|all (default 30) &tz?=<IANA> (default UTC)
// 200 Response
{
  range: '7' | '30' | '90' | 'all';
  unit: 'ms';
  points: { label: string; value: number }[];  // label='YYYY-MM-DD' local; value=ms
}
```

#### `GET /stats/decks-studied`  *(auth)*  — item 4
Decks with at least one completed session in the range. Sorted by
`lastStudiedAt` DESC. `cardsReviewed` = sum of `cardsStudied` across the deck's
sessions in range.
```ts
// Query: ?range?=7|30|90|all (default 30) &tz?=<IANA> (default UTC)
// 200 Response
{
  range: '7' | '30' | '90' | 'all';
  items: {
    deckId: string;
    title: string;
    sessionCount: number;
    cardsReviewed: number;
    lastStudiedAt: string;   // ISO 8601 UTC
  }[];
}
```

#### `GET /stats/card-series`  *(auth)*  — item 3 (mastery curve)
Cumulative count of cards **ever mastered** (`repetitions >= 3`) over time — a
monotonic non-decreasing growth curve, local-day bucketed. `pending` is now
`false` and `metric` is `'cumulative_mastered'`. `point[0]` includes every card
mastered on or before the first day of the range (a baseline), so the curve
never restarts at 0 for a user who already had mastered cards.
```ts
// Query: ?range?=7|30|90|all (default 30) &tz?=<IANA> (default UTC)
// 200 Response
{
  range: '7' | '30' | '90' | 'all';
  pending: false;                              // implemented
  metric: 'cumulative_mastered';
  points: { label: string; value: number }[]; // label='YYYY-MM-DD' local; value=running total
}
```
> Backed by a set-once `CardProgress.masteredAt` (first time a card reached
> `repetitions >= 3`; never cleared on lapse). Because it's "ever mastered", the
> final value can sit slightly above a deck's *current* `stats.mastered` when
> cards have lapsed — intended. Historical `masteredAt` (backfilled) is
> approximate; masteries recorded from the migration onward are exact.

### Library

#### `GET /library`  *(auth)*
Every deck the requester is **learning or owns**: the decks they authored, plus
any deck — theirs or someone else's public one — they have studied enough of.
`GET /decks` is unchanged and stays "decks I authored".
```ts
// Query
?scope?='all' | 'my' | 'learning'     // default 'all'
&subject?=Subject                     // one of the 12
&lang?=string                         // ISO 639-1 (aliases normalize); matches targetLanguage
&cursor?=string&limit?=number(<=50)   // default 24

// 200 Response
{
  items: LibraryDeck[];
  nextCursor: string | null;
  total: number;                      // matches scope + subject + lang
  facets?: LibraryFacets;             // FIRST PAGE ONLY (no cursor)
}

type LibraryDeck = DeckWithAuthor & {
  isOwner: boolean;
  studiedCount: number;               // distinct cards the requester studied (0 if never)
  lastStudiedAt: string | null;       // ISO 8601; null = never studied (own decks only)
  // deck.stats is the REQUESTER's progress, as GET /decks/:id
};

type LibraryFacets = {
  scopes: { all: number; my: number; learning: number };    // ignore scope/subject/lang
  subjects: { subject: Subject; count: number }[];          // within scope; taxonomy order; zeros omitted
  languages: { lang: string; count: number }[];             // within scope, decks with subject='languages'
};
// Errors: 400 VALIDATION_ERROR (scope / subject / lang / limit) · 400 INVALID_CURSOR
```
Membership:
- **my** — `authorId = requester`.
- **learning** — the requester has studied `>= LEAST(5, cardCount)` distinct
  cards of the deck (so a fully studied 3-card deck counts; an empty deck never
  does), **and** the deck is still readable by them (theirs, or `isPublic`).
- **all** — my ∪ learning.

"Studied" means any mode: an SRS rating, progress through a flashcard /
multiple-choice round (the cards before `cardIndex`), or a completed round —
including browse mode (SRS off), abandoned rounds and review runs. A card
counts once however often it is studied. It is a best-effort side effect: it
never changes XP, streaks, daily activity, achievements or `/stats/*`.

Sort: `COALESCE(lastStudiedAt, deck.createdAt) DESC, id DESC` — most recently
studied first, and a just-created own deck lands on top. The cursor is opaque
(keyset on that key). A deck another user makes private (or deletes) leaves the
requester's Learning on the next load; their progress is kept, so it returns
if the deck becomes public again.

### Discover  *(P2)*

Browse, search, and clone public decks.

#### `GET /discover/decks`  *(auth)*
Paginated public-deck catalog. Same opaque cursor model as `GET /decks`.
```ts
// Query
?cursor?=string
&limit?=number(<=50)             // default 20
&q?=string                       // case-insensitive search on title/description
&lang?=string                    // ISO 639-1 (aliases normalize; unknown → 400); matches
                                 // targetLanguage ONLY — the language being learned
&subject?=Subject                // one of the 12 fixed subjects; anything else → 400
&sort?='popular' | 'recent'      // default 'recent'
&featured?='true' | 'false'      // 'true' → curator-flagged starter decks only (onboarding)

// 200 Response: PageWithTotal<DeckWithAuthor>
//   = { items: DeckWithAuthor[]; nextCursor: string | null; total: number }
```
Public decks with no cards are never listed (here or in `GET /public/discover/decks`).

Sort keys:
- `recent` → `updatedAt DESC, id DESC`
- `popular` → `copyCount DESC, id DESC`

#### `GET /discover/featured`  *(auth)*
Curator-flagged decks (`featured = true`), max 12. Sorted by `updatedAt DESC`.
```ts
// 200 Response: { items: DeckWithAuthor[] }
```

#### `GET /discover/categories`  *(auth)*
Public-catalog deck counts per fixed subject, plus the language facet.
```ts
// 200 Response
{
  items: { subject: Subject; count: number }[];   // always all 12, taxonomy order,
                                                  // zero counts included (FE hides empties)
  languages: { lang: string; count: number }[];   // targetLanguage of public decks with
                                                  // subject='languages', count > 0, by count DESC
}
```

#### `POST /decks/:id/copy`  *(auth)*
Clone a public deck (cards + cosmetics) into the viewer's account. Atomic:
the source's `copyCount` is incremented in the same transaction. The clone
starts **private** (`isPublic: false`) and carries `sourceDeckId = <original>`.
Same access rule as `GET /decks/:id`: anyone may copy a public deck; the owner
may copy their own (public or private); a **private deck copied by a non-owner
returns `404 DECK_NOT_FOUND`** (not enumerable).
```ts
// Request: (empty body)
// 201 Response: Deck                          // the freshly-created copy
// Errors:
// 404 DECK_NOT_FOUND  (no such deck, or a private deck the caller doesn't own)
```

### AI  *(P2)*

Mnemio's AI surface. The backend supports two providers via `AI_PROVIDER` env:
- `mock` (default) — deterministic placeholders; FE-safe, no LLM cost.
- `anthropic` — Claude Haiku 4.5 via `@anthropic-ai/sdk`. Requires
  `ANTHROPIC_API_KEY`.

**Response shapes are identical across providers.** The FE never branches on
provider.

#### `POST /ai/enrich-words`  *(auth)* ⭐ key feature
Takes a user-supplied list of words and returns one `AiCardDraft` per word
with definition + optional metadata. **Server does not persist** — the FE
shows the result, lets the user review, then commits via the existing
`POST /decks/:id/cards/bulk` (works for both "add to open deck" and
"create new deck then bulk-add" flows).

```ts
// Request
{
  words: string[];               // 1–100 (server-enforced cap), each 1–80 chars
  sourceLanguage: string;        // language for the definition (e.g. 'en')
  targetLanguage: string;        // language of the input words (e.g. 'es')
  context?: string;              // optional disambiguation hint, ≤ 200 chars
  fields?: ('phonetic' | 'partOfSpeech' | 'example' | 'exampleTranslation'
            | 'tags' | 'difficulty')[];   // which optional fields to fill;
                                          // default: all
}

// 200 Response (non-streaming — no Accept: text/event-stream)
{
  provider: 'mock' | 'anthropic';
  cards: AiCardDraft[];          // SAME order/length as request `words`
                                 // (after server-side trim + de-dup)
  meta: {
    requested: number;           // = words.length after de-dup
    enriched: number;            // = cards where definition !== ''
    durationMs: number;
    tokensInput: number;
    tokensOutput: number;
  };
}
```

**Invariants:**
- **Order preserved.** `cards[i].word` matches `words[i]` (post-trim/dedup).
- **Partial success.** Words the LLM can't define come back with
  `definition: ''` and `tags: ['ai-unfilled']`. Blocked content returns
  `tags: ['ai-blocked']`. Never fails the whole batch on a single bad word.
- **Server-side dedup.** Duplicates in the paste are collapsed before the
  LLM call (case-insensitive). FE re-expands if it needs the user's paste
  order verbatim.

**Errors:**
- `400 AI_TOO_MANY_WORDS` — input exceeds `MIMI_MAX_WORDS_PER_REQUEST` (default 100).
- `429 AI_BUDGET_EXCEEDED` — daily per-user cap hit.
- `502 AI_PROVIDER_ERROR` — upstream LLM failure; retry with backoff.
- `502 AI_VALIDATION_FAILED` — provider output failed schema validation
  after one retry.

##### Streaming variant — same endpoint, `Accept: text/event-stream`

For 50-word batches that take 5–8s, the FE can stream cards as they arrive
instead of staring at a spinner. Send `Accept: text/event-stream` on the same
POST (or `?stream=1`) and the backend writes Server-Sent Events:

```
event: start
data: { "provider": "anthropic" }

event: card
data: { "type": "card", "position": 0,
        "card": { "word": "agua", "definition": "water", "..." } }

event: card
data: { "type": "card", "position": 1,
        "card": { "word": "pan", "definition": "bread", "..." } }

...

event: done
data: { "type": "done", "meta": { "requested": 8, "enriched": 8, "..." } }
```

If a mid-stream error occurs, the backend emits one `event: error` frame with
the standard envelope (`{ code, message, details? }`) before closing.

FE pattern: read with `fetch().then(r => r.body.getReader())` and parse the
SSE frames; map each `card` event into the table by `position`.

#### `POST /ai/generate-deck`  *(auth)*
Generates a deck draft from a topic (no input word list). Useful when the
user has no list yet ("just give me 8 Italian café terms"). **Server does
not persist** — the FE shows the draft and the user accepts via
`POST /decks` + `POST /decks/:id/cards/bulk`.

```ts
// Request
{
  topic: string;                 // 2–160 chars
  sourceLanguage?: string;       // default: the user's nativeLanguage, else 'en'
  targetLanguage: string;        // ISO 639-1
  count?: number;                // 1–20, default 8
}

// 200 Response (non-streaming)
{
  provider: 'mock' | 'anthropic';
  draft: {
    title: string;
    description: string;
    sourceLanguage: string;
    targetLanguage: string;
    subject?: Subject;             // always one of the 12 (server-normalized; never free text)
    glyph?: string;
    cards: AiCardDraft[];
  };
}
```

##### Streaming variant — `Accept: text/event-stream`

Same SSE protocol as enrich-words, but with one additional event type:
`header` fires first (with `title/description/subject/glyph/…`) so the FE can
render the deck shell before any cards arrive. Then `card` events for each
generated card, then `done`.

#### `POST /ai/deck-from-image`  *(auth)* ⭐ key feature
"Вчися з будь-чого" — extracts a study-ready deck from a single image (a
screenshot, a photo of a textbook page, a video subtitle frame). The image is
**read once and never persisted** — it exists only for the duration of the
request. **Server does not persist the deck either** — same accept flow as
`generate-deck` (`POST /decks` + `POST /decks/:id/cards/bulk`).

Request is `multipart/form-data` (not JSON):

```ts
// Request (multipart/form-data)
{
  image: File;                   // field name "image" — png/jpeg/webp/gif,
                                  // ≤ AI_IMAGE_MAX_BYTES (default 5 MB)
  sourceLanguage?: string;       // language of definitions; default: the user's
                                 // nativeLanguage, else 'en'
  targetLanguage?: string;       // omit to let the model detect it from the image
  count?: number;                // 1–20, default 8 (upper bound — fewer cards
                                  // come back if the image doesn't have that many)
  instructions?: string;         // ≤ 300 chars — refine hint on a re-submit of
                                  // the same image, e.g. "more words", "harder"
}

// 200 Response (non-streaming)
{
  provider: 'mock' | 'anthropic';
  draft: {
    title: string;
    description: string;
    sourceLanguage: string;
    targetLanguage: string;
    subject?: Subject;             // always one of the 12 (server-normalized; never free text)
    glyph?: string;
    cards: AiCardDraft[];        // may be empty — see `note` below
  };
  note?: 'no_text';              // present when the image had no readable,
                                  // learnable text. This is NOT an error —
                                  // show a friendly empty state, not a toast.
}
```

**Invariants:**
- **Only real words.** Cards are built exclusively from words the model
  found in the image — never invented. This is a trust guarantee, not just a
  prompt hint.
- **Context, not a bare translation.** `example` is the sentence the word
  appeared in on the image, where the source material had one.
- **Honest empty state.** No readable/learnable text → `cards: []` +
  `note: 'no_text'`, HTTP 200. The FE should show a clear message ("couldn't
  find any words — try a clearer photo") and a retry action, not a generic
  error toast.

**Errors:**
- `400 AI_IMAGE_MISSING` — no `image` field in the multipart body.
- `400 AI_IMAGE_UNSUPPORTED_TYPE` — MIME type isn't png/jpeg/webp/gif.
- `400 AI_IMAGE_TOO_LARGE` — image exceeds `AI_IMAGE_MAX_BYTES`.
- `429 AI_BUDGET_EXCEEDED` — daily `deck` cap hit (a photo deck is a deck).
- `502 AI_PROVIDER_ERROR` / `502 AI_VALIDATION_FAILED` — same as generate-deck.

##### Streaming variant — `Accept: text/event-stream`

Same SSE protocol as `generate-deck` (`start` → `header` → `card`×N →
`done`), with one difference: the `done` frame carries `note` when present.

```
event: start
data: { "provider": "anthropic" }

event: header
data: { "type": "header", "deck": { "title": "...", "..." } }

event: card
data: { "type": "card", "position": 0, "card": { "..." } }

event: done
data: { "meta": { "durationMs": 1200, "tokensInput": 900, "tokensOutput": 300 } }
```

A `no_text` result streams `start` → `header` (explaining there's nothing to
learn) → `done` with `note: 'no_text'` and zero `card` events — the FE can
treat "no cards arrived" and `note` as the same signal.

#### `POST /ai/classify-subject`  *(auth)*
Files a deck under one of the 12 fixed subjects. Used by the AI-import dialog
when its category picker is left on **Auto-detect**. One enum answer from the
cheapest model on ≤ 20 words.

**Not budgeted:** no `ai_usage` reservation, no cap, never `403
PREMIUM_REQUIRED` / `AI_BUDGET_EXCEEDED` — a system cost, identical for free and
premium. Only the 30/min per-user rate limit applies. **Never fails on an AI
problem:** a provider error, a 4 s timeout or an off-list answer returns the
keyword rules' answer (then the language heuristic) with `source: 'rules'`.
```ts
// Request
{
  title: string;              // 1–120
  description?: string;       // ≤ 500
  sourceLanguage: string;     // as POST /decks (aliases normalize; unknown → 400)
  targetLanguage: string;
  words?: string[];           // ≤ 20 entries, ≤ 80 chars each; default []
}
// 200 Response
{ subject: Subject; source: 'ai' | 'rules' }
// Errors: 400 VALIDATION_ERROR · 429 RATE_LIMITED
```

#### `POST /ai/suggest`  *(auth)*
Contextual Mimi nudge for the dashboard / deck detail / review screens.
Always single-response (small payload, no streaming needed).
```ts
// Request
{
  context: 'dashboard' | 'deck_detail' | 'review';  // default 'dashboard'
  deckId?: string;                                   // for context='deck_detail'
}

// 200 Response
{
  suggestion: string;
  kind: 'tip' | 'deck' | 'review';
  actions: { label: string; href: string }[];
}
```

#### Common — rate limits + budget

| Limit | Free tier | Premium tier | Throws |
|---|---|---|---|
| Request rate | 30/min/user | 30/min/user | `429 RATE_LIMITED` |
| Daily `deck` cap — new decks Mimi makes | 2/day | 100/day (hidden, env) | `429 AI_BUDGET_EXCEEDED` |
| Daily `message` cap — chat messages the user sends | 50/day | 1000/day (hidden, env) | `429 AI_BUDGET_EXCEEDED` |
| Daily `action` cap — Mimi generates cards into an existing deck | 5/day | 200/day (hidden, env) | `429 AI_BUDGET_EXCEEDED` |
| Daily `tip` cap — automatic suggestions (not shown to users) | 100/day | 100/day (env) | `429 AI_BUDGET_EXCEEDED` |
| Daily `import` cap | 20/day | 200/day (env) | `429 IMPORT_BUDGET_EXCEEDED` |
| Max words per request (word-list fill) | 100 | 100 | `400 AI_TOO_MANY_WORDS` |
| Max image size (`deck-from-image` + chat attachment) | 5 MB (env) | 5 MB (env) | `400 AI_IMAGE_TOO_LARGE` |

Limits count **what the user gets**, not which AI call produced it:

| User sees | Charged |
|---|---|
| A new deck — `POST /ai/generate-deck`, `POST /ai/deck-from-image`, chat `create_deck` | 1 `deck` |
| Cards added to an existing deck — chat `add_cards`, `POST /ai/enrich-words` (word-list fill) | 1 `action` |
| A chat message (with or without an image) | 1 `message` |
| Mimi's automatic tip — `POST /ai/suggest` | 1 `tip` |

A chat message that creates a deck costs 1 `message` + 1 `deck`. Internal
retries never charge twice, and nothing is charged when the call fails.

**`GET /ai/usage`** *(auth)* reports today's consumption for every kind, so the
UI can show a limit before the user hits it:
```ts
// 200 Response
{
  plan: 'free' | 'premium';
  resetsAt: string;                 // ISO — next UTC midnight; counters are per UTC day
  freeCaps: Record<'deck' | 'message' | 'action' | 'tip' | 'import', number>; // free-plan daily caps, even for Premium
  kinds: Record<
    'deck' | 'message' | 'action' | 'tip' | 'import',
    { used: number; cap: number; remaining: number; unlimited: boolean }
  >;
}
```
`unlimited` is `true` for Premium: the cap is a hidden safety net, so the FE
shows no counter. Free users only need a counter when `remaining` is low.
Every `429 AI_BUDGET_EXCEEDED` also carries `details.resetsAt` alongside
`details.kind` and `details.capPerDay`. Show the real reset time; nothing is
retried automatically.

Free and premium caps are independently configurable via env
(`MIMI_{DECKS,MESSAGES,ACTIONS}_PER_DAY_{FREE,PREMIUM}`, `MIMI_TIPS_PER_DAY`). The cap used is determined server-side from the caller's active
subscription — the FE never sends plan information in the request body.

### Imports  *(Quizlet + paste-text + Anki .apkg)*

#### `POST /imports/apkg`  *(auth, multipart/form-data)*
Imports an Anki package (`collection.anki21b` → `anki21` → `anki2`, zstd and
legacy media maps). Unlike the other imports it **persists**: one deck per Anki
deck that has cards. Only fields Mnemio cards already have are filled (front/
back from the rendered templates, tags, cloze type, first image/audio, reading/
example/part of speech by field name); everything else is kept in
`Card.sourceData` / `Deck.sourceData` (never returned by the API).
```ts
// Fields: file (the .apkg) · sourceLanguage · targetLanguage (as in POST /decks)
//         · subject? (one of the 12). Present → applied to every deck created.
//           Absent → each deck is classified from its title + first 10 card words
//           (system cost; falls back to rules, never fails the import).
// 201 Response
{
  decks: { id: string; title: string; cardCount: number }[];
  cardsImported: number; cardsSkipped: number; mediaImported: number;
  warnings: string[]; newAchievements: Achievement[];
}
// Errors: 400 IMPORT_APKG_INVALID · 413 IMPORT_APKG_TOO_LARGE (IMPORT_APKG_MAX_BYTES, default 100 MB)
//         422 IMPORT_APKG_EMPTY · 422 IMPORT_APKG_UNSUPPORTED · 429 import budget
```


Stateless: nothing is persisted by these endpoints. They return
`AiCardDraft[]` in the same shape as `/ai/enrich-words` so the FE reuses
the existing review/preview UI, then commits with `POST /decks` and
`POST /decks/:id/cards/bulk`.

#### `POST /imports/quizlet`  *(auth)*
Fetches a Quizlet public-set URL, extracts term/definition pairs from the
embedded `__NEXT_DATA__` JSON, returns the cards.
```ts
// Request
{ url: string }   // https://quizlet.com/<setId>/<slug>/

// 200 Response
{
  source: { kind: 'quizlet'; setId: string; title: string };
  cards: AiCardDraft[];     // same shape as /ai/enrich-words result
}

// Errors:
// 400 IMPORT_BAD_URL          — url isn't a quizlet.com set URL
// 404 IMPORT_NOT_FOUND        — set is private, removed, or 404
// 422 IMPORT_PARSE_FAILED     — fetched OK but couldn't extract cards
//                               (Quizlet may have changed their HTML)
// 429 IMPORT_BUDGET_EXCEEDED  — daily per-user cap reached (details.capPerDay)
// 502 IMPORT_UPSTREAM_ERROR   — Quizlet returned non-200 or timed out
```

Counts against a shared `import` daily cap (`IMPORT_DAILY_CAP_PER_USER`,
default 20) regardless of which import endpoint is used.

> **ToS note for the FE:** add a one-line confirmation in the FE flow —
> "By importing, you confirm you have the right to use this content."
> Quizlet's ToS prohibits automated scraping; this is the same pattern
> Anki-style importers use, but the legal responsibility ultimately
> belongs to the importing user.

#### `POST /imports/text`  *(auth)*
Paste-fallback for users who can't or won't share a Quizlet URL. Parses
TSV (`word<TAB>definition`), CSV (`word,definition`), or newline-paired
(`word\ndefinition\nword\n…`).
```ts
// Request
{
  text: string;
  format?: 'tsv'|'csv'|'newline'|'auto'   // default 'auto' (detect by first-line punctuation)
}

// 200 Response
{
  source: { kind: 'text'; format: 'tsv'|'csv'|'newline' };
  cards: AiCardDraft[];
}

// Errors:
// 400 VALIDATION_ERROR       — empty text or > 100 000 chars
// 422 IMPORT_PARSE_FAILED    — no card pairs could be extracted
// 429 IMPORT_BUDGET_EXCEEDED — shared cap with /imports/quizlet
```

### Chat  *(real-time AI)*

Server-persisted multi-turn chat against Claude Haiku 4.5. Conversations
live in their own tables so users can resume on any device; the sidebar
orders by `lastMessageAt DESC`. Each user-message turn counts against the
`message` daily cap (`MIMI_MESSAGES_PER_DAY_FREE`, default 50); a turn that
creates a deck or adds cards is additionally charged 1 `deck` / 1 `action`.

The send-message endpoint streams tokens via SSE; all other endpoints are
plain JSON. SSE-or-JSON negotiation is the same `Accept: text/event-stream`
+ `?stream=1` switch the other AI endpoints use.

#### `GET /chat/conversations`  *(auth)*
Sidebar list. Cursor-paginated by `lastMessageAt DESC, id DESC`. Conversations
with no messages are omitted — the FE creates a conversation before it sends
the first message, so a failed first send must not leave a ghost row behind.
```ts
// Query: ?cursor?=string&limit?=number(<=100)   default limit 20
// 200 Response: Page<Conversation>
```

#### `POST /chat/conversations`  *(auth)*
Create a new conversation. Empty body is fine — the FE typically creates
first and sends the user's first message in a follow-up call.
```ts
// Request
{ title?: string }                  // 1..120 chars; defaults to 'New chat'

// 201 Response: Conversation
```

#### `GET /chat/conversations/:id`  *(auth)*
`GET /api/v1/chat/conversations/:id?before=<cursor>` returns
`{ conversation, messages, hasMore, before }`. Without `before` it returns the latest
50 messages; each page is chronological. When `hasMore` is true, `before` is an
opaque base64url cursor for the oldest returned message (`{ ts: createdAt, id }`).
Pass it unchanged to fetch up to 50 strictly older messages. Timestamp ties use
the id as a tiebreaker. The final page returns `hasMore: false, before: null`.
Ownership is checked on every page (404 for another user's conversation);
malformed cursors return 400 `INVALID_CURSOR`.

A page is returned oldest-first. A message with `status: 'streaming'` means a reply is being
generated right now: render the typing indicator and re-fetch until it
settles, rather than treating an empty assistant row as a failure.
```ts
// 200 Response: { conversation: Conversation; messages: ChatMessage[]; hasMore: boolean; before: string | null }
// Errors: 400 INVALID_CURSOR; 404 CHAT_NOT_FOUND
```

#### `PATCH /chat/conversations/:id`  *(auth)*
Rename. Replaces the auto-generated title.
```ts
// Request: { title: string }       // 1..120 chars
// 200 Response: Conversation
// Errors: 404 CHAT_NOT_FOUND
```

#### `DELETE /chat/conversations/:id`  *(auth)*
Hard delete. Cascades to all messages. Send no body and no `Content-Type` —
an empty JSON body is rejected by Fastify (400, not 500 since 2026-09).
```ts
// 204 No Content
// Errors: 404 CHAT_NOT_FOUND
```

#### `POST /chat/conversations/:id/messages`  *(auth)*
Append a user message and stream the assistant reply.
```ts
// Request (JSON — Content-Type: application/json)
{
  content: string;                  // 1..4000 chars (trimmed)
  deckId?: string;                  // uuid — the deck the user currently has OPEN.
                                    // When present (and owned), unlocks the
                                    // add_cards tool so "add these words to this
                                    // deck" appends instead of creating a new deck.
  locale?: string;                  // the chat/UI language, e.g. "uk", "en-US".
                                    // Normalized to an ISO 639-1 code server-side.
                                    // Drives the reply language; it is only the
                                    // last-resort default for a new deck's
                                    // definitions (see **Language** below).
  retryOf?: string;                  // uuid of the caller's own 'partial' assistant
                                    // message. That message and the user message
                                    // before it are DELETED, then this turn runs —
                                    // so a retry replaces the failed pair instead
                                    // of appending a duplicate one.
}
```

**One reply at a time.** A conversation may only have one turn generating at
once. A second concurrent send (another tab, a re-POST) is rejected with
`409 CHAT_BUSY` and writes nothing; retry once the first reply finishes. An
abandoned generation (process died) is released after 3 minutes.

**Image attachment (multipart/form-data)** — same endpoint, sent as
`multipart/form-data` instead of JSON when the user drops an image into the
chat ("Вчися з будь-чого" from the chat surface):

```ts
// Request (multipart/form-data)
{
  image: File;                      // field name "image" — png/jpeg/webp/gif,
                                    // ≤ AI_IMAGE_MAX_BYTES (default 5 MB)
  content?: string;                 // optional here — image-only messages are
                                    // valid; when both are sent, content is
                                    // additional instruction alongside the image
  deckId?: string;                  // same semantics as the JSON body
  locale?: string;                  // same semantics as the JSON body
}
```

The model reads the image itself (no separate extraction endpoint) and, when
it finds words worth learning, calls the existing `create_deck` tool — same
`tool_use`/`tool_result` SSE frames as a text request. **The image is never
persisted** — it's held in memory for the request only. An image-attached
turn is metered against the **`image`** daily cap, not `chat` (vision calls
cost more). If the image has no readable, learnable text the model just
replies saying so — no tool call, no attachment.

**SSE response** (when `Accept: text/event-stream` or `?stream=1`):
```
event: start
data: {
  userMessage: ChatMessage,
  assistantMessageId: string        // the still-empty placeholder we'll fill via tokens
}

event: token
data: { delta: string }             // one event per provider chunk

# Optional pair — emitted only when the model calls a tool.
# Tools: the server picks per turn from the message (create_deck for "create",
# add_cards for "add" or when the request carried a deckId the user owns; both
# when unclear). add_cards needs the user to own at least one deck.
event: tool_use
data: { name: 'create_deck' | 'add_cards', input: { topic?, words?, ... } }

event: tool_result
data: {
  name: 'create_deck' | 'add_cards',
  ok: boolean,                       // true on success
  data: ChatAttachment | { reason: string }  // attachment on ok:true, reason on ok:false
}

# IMPORTANT (BUG-2506-12): any tokens streamed BEFORE `tool_use` are a neutral
# pre-tool preamble, NOT a result — the FE should clear them on `tool_use` and
# render the post-`tool_result` tokens. The persisted `assistantMessage.content`
# is the post-tool text only, so a "added it" confirmation can never appear
# without a matching successful `tool_result`. More `event: token` frames follow
# after the tool runs.

event: done
data: {
  assistantMessage: ChatMessage,    // status: 'complete', tokens populated, attachments populated when a tool fired
  conversationTitle: string,        // may have been auto-set on the first turn
  tokensInput: number,              // sum of round-1 + round-2 when a tool fired
  tokensOutput: number
}

event: error                         // mid-stream failure
data: { code: string, message: string, details?: object }
```

**Tool semantics:** two deck tools, chosen by the model:
- **`create_deck`** — when the user wants a NEW deck (explicit words, topic
  request, "make me a deck"…). Persists a fresh `Deck` + `Card[]`; attachment
  `action: 'created'`.
- **`add_cards`** — appends to one of the caller's own decks: the attached
  `deckId` by default, or another owned deck the model names (exact, near-miss
  or id match; an unknown name writes nothing). The new cards use that deck's
  own languages. Persists `Card[]` onto the existing deck via the same
  bulk-create path; attachment `action: 'appended'`, `addedCount: N`, and
  `cardCount` = the deck's new total.

Both run via the existing `enrich-words` / `generate-deck` pipeline. The final
`assistantMessage.attachments` carries the affected deck so the FE can render a
link card and refresh the open deck.

**Content matching the chat text:** the model is instructed to pass `words` —
the exact items it names in its reply — for any enumerable request ("10 names
of X", a specific list/category); `topic` is reserved for genuinely open-ended
requests. This keeps the persisted cards in sync with what Mimi told the user.
The `tool_result` JSON the model sees (not the FE-facing attachment) also
includes the first ~10 persisted `words`, so the model's post-tool reply is
grounded in what was actually saved rather than re-deriving it from memory.
The `topic` branch (`generateDeck`) additionally gets one deterministic retry
if the draft comes back empty or well short of the requested `count`.

**Subject:** `create_deck` also takes `subject` (enum = the 12) and
`targetLanguage` (enum = the 28 codes; the preferred spelling of
`wordsLanguage`, which stays accepted), so the model picks both in the **same
call** — there is no separate classification request. A missing or invalid
`subject` falls back to the keyword rules on the title, then to `languages`
(source ≠ target) / `other`. The deck is stored with `subjectSource 'ai'` or
`'rules'` accordingly.

**Language:** `add_cards` always uses the open deck's own pair. For
`create_deck` the model sees `wordsLanguage` (the language being learned →
`Deck.targetLanguage`) and `definitionsLanguage` (the language the user knows →
`Deck.sourceLanguage`), plus the user's profile languages in its system prompt.
The server resolves the pair (`resolveDeckLanguages` in `chat.tools.ts`):

- An explicit value from the model wins (it carries what the user asked for,
  e.g. "Spanish words, Polish definitions").
- Definitions otherwise: `Preference.nativeLanguage` → request `locale` → `en`.
- Words otherwise: the user's learning language when exactly one remains after
  excluding the definitions language. Several → `WORDS_LANGUAGE_AMBIGUOUS`
  (`details.options` lists them); none → `WORDS_LANGUAGE_NEEDED`. The server
  never invents a language — the model asks the user instead.
- Words and definitions may only be equal when the model passed both (an
  explicit monolingual deck); otherwise `SAME_LANGUAGE_PAIR`.
- An explicit value that isn't a supported language → `UNSUPPORTED_LANGUAGE`
  (`details: { field, value }`) — never silently replaced.

Every language value is normalized to a supported ISO 639-1 code
(`src/shared/lang.ts`) — names like "English"/"українська" and aliases like
"ua"/"eng" map to `en`/`uk` — so the FE's code-keyed language `<select>` always
has a match. On success, the attachment carries the deck's
`sourceLanguage`/`targetLanguage`, and later turns feed them back to the model
so "make another one" keeps the same pair.

If the tool fails (`ok: false`), no attachment is persisted, the model writes a
text apology (post-tool), and `assistantMessage.attachments` is omitted. The
user is still charged one `chat` budget unit. The error code lives in
`tool_result.data.reason` (`AI_BUDGET_EXCEEDED`, `DECK_NOT_FOUND`,
`NEEDS_WORDS_OR_TOPIC`, `AI_PROVIDER_ERROR`, `INTERNAL`, the language reasons
above, …). For the language reasons the model's reply asks the user the
question that resolves it (e.g. "English or German?").

After an `event: error` the assistant message stays in the database with
`status: 'partial'` and whatever text we got before the failure. The user
is NOT charged a daily-cap unit. The FE should render the partial reply
and offer the user a "retry" affordance.

**Errors specific to the multipart (image) request:**
- `400 CHAT_EMPTY_MESSAGE` — neither `content` nor `image` was sent.
- `400 AI_IMAGE_MISSING` — multipart body has no `image` field.
- `400 AI_IMAGE_UNSUPPORTED_TYPE` / `400 AI_IMAGE_TOO_LARGE` — see the AI
  section's common errors table.
- `429 AI_BUDGET_EXCEEDED` with `details.kind === 'image'` on an image turn
  (vs `'chat'` for a text-only turn).

**Non-SSE response** (default JSON):
```ts
// 200 Response
{
  userMessage: ChatMessage,
  assistantMessage: ChatMessage,
  conversationTitle: string,
  tokensInput: number,
  tokensOutput: number
}

// Errors:
// 404 CHAT_NOT_FOUND        — caller doesn't own this conversation
// 429 AI_BUDGET_EXCEEDED    — details.kind === 'chat', details.capPerDay
// 429 RATE_LIMITED          — per-route 30 req/min/user throttle
// 502 AI_PROVIDER_ERROR     — Anthropic returned non-200
// 502 AI_VALIDATION_FAILED  — provider returned nothing usable
```

**Interrupted replies and retries:** `POST /chat/conversations/:id/cancel` (body `{}`)
requires ownership and returns 204 after requesting cancellation of the active
reply in this API process. This explicit request also works through proxies
that keep the upstream SSE connection open. Closing SSE directly cancels the active
chat provider request; the turn also has a two-minute deadline. The partial
reply is saved without charging the chat allowance. Reopening a conversation
marks abandoned streaming placeholders older than three minutes as partial.
An optional `retryOf` UUID replaces only the latest partial assistant reply
and its matching user message. The original text must match, and a reply that
already saved a deck cannot be retried. Invalid/repeated retries return
`400 CHAT_RETRY_UNAVAILABLE`. Concurrent sends to one conversation return
`409 CHAT_BUSY`. Chat route throttles are per authenticated user, so customers
sharing an IP do not consume each other's allowance.

**Context window:** the backend sends only the most recent
`AI_CHAT_CONTEXT_TURNS` (default 20) `user`+`assistant` messages to the
LLM, oldest first. Older messages remain in the DB; `GET /chat/conversations/:id` returns the
newest 50 for display and accepts `before` to load older pages (see the GET contract above).

**Auto-title rule:** on the user's first message in a conversation, the
title flips from `"New chat"` to the trimmed message (up to 60 chars, ellipsis
suffix when truncated). Subsequent turns leave the title alone.

### Public (SEO)

Unauthenticated, read-only mirror of the discover surface for marketing
pages, server-rendered deck previews, and `sitemap.xml` generation. All
filters match the authed `/discover/*` endpoints — when a deck flips
`isPublic` to false, it disappears from both sides in lock-step.

Per-route throttle: 60 req/min/IP on the browsing endpoints, 10 req/min/IP
on the sitemap.

#### `GET /public/discover/decks`  *(public)*
```ts
// Same query string as authed GET /discover/decks:
//   ?cursor?=string&limit?=number(<=50)&q?=string&lang?=string
//   &subject?=Subject&sort?=popular|recent   (default 'recent')
// 200 Response: PageWithTotal<DeckWithAuthor>
```

Per-user mastery is omitted (no viewer concept). `stats.mastered`,
`stats.learning`, `stats.due` are all `0` — `stats.total`, `stats.new`,
`stats.masteredPct` still come from the deck's own `cardCount`.

#### `GET /public/discover/categories`  *(public)*
Identical body to the authed `GET /discover/categories` (`{ items, languages }`).

#### `GET /public/taxonomy`  *(public, `Cache-Control: public, max-age=3600`)*
The single source of the fixed lists. Labels are the FE's job (`subject.<slug>`,
`lang.<code>` in en + uk).
```ts
// 200 Response
{
  subjects: Subject[];                      // the 12, display order
  languages: string[];                      // the 28 supported ISO 639-1 codes
  legacySubjects: Record<string, Subject>;  // pre-002 category slug → new slug
}
```
**SEO rule:** every legacy `/discover/<old-subject>` URL must answer an HTTP
**301** to `/discover/<mapped slug>` (FE, server-side in the SSR pass; look the
slug up, lower-cased, in `legacySubjects`). The sitemap is generated from
`subjects` only — never from deck data or legacy keys.

#### `GET /public/decks/:id`  *(public)*
```ts
// 200 Response: { deck: DeckWithAuthor; cards: Card[] }
// Errors: 404 DECK_NOT_FOUND   (deck is private, missing, or has isPublic=false)
```
Cards inlined the same way as the authed `GET /decks/:id`. SEO renderer
can build the page without a second request.

#### `GET /public/sitemap/decks`  *(public)*
Minimal projection — id + ISO `updatedAt` — for the FE's `sitemap.xml`
generator. Hard cap of 50 000 rows per the sitemap protocol; split into
shards before then.
```ts
// 200 Response: { items: { id: string; updatedAt: string }[] }
```

### Media  *(P2)*

Single multipart upload endpoint for avatars / card images / card audio. The
MVP backend stores files on local disk and serves them via static handler;
production swaps in S3 presigned PUT URLs without changing the contract shape.

#### `POST /media/uploads?kind=avatar|card_image|card_audio`  *(auth)*
Multipart form: one field named `file`.

| Kind | MIME allowlist | Max size |
|---|---|---|
| `avatar` | `image/png\|jpeg\|webp` | 2 MB |
| `card_image` | `image/png\|jpeg\|webp\|gif` | 5 MB |
| `card_audio` | `audio/mpeg\|mp3\|wav\|ogg\|webm` | 10 MB |

```ts
// Request: multipart/form-data with `file` field
// Query:   ?kind=avatar | card_image | card_audio

// 201 Response (card_image / card_audio)
{
  url: string;          // public URL — store this in card.imageUrl/audioUrl
  kind: 'card_image' | 'card_audio';
  size: number;
  mimeType: string;
}

// 201 Response (avatar) — side-effect: also sets user.avatarUrl
{
  url: string;
  kind: 'avatar';
  size: number;
  mimeType: string;
  user: User;           // the updated user row
}

// Errors:
// 400 MEDIA_NO_FILE      (no `file` field in the multipart)
// 400 MEDIA_BAD_MIME     (MIME outside the allowlist for the kind)
// 422 MEDIA_TOO_LARGE    (exceeds the per-kind size cap)
```

After upload, the URL is served at `GET <url>` (no auth needed; treat as a
public link). For card uploads, `PATCH /cards/:id { audioUrl | imageUrl }` to
attach. For avatars, the response already updated the user row.

### Billing

Paddle-powered subscription management. Requires `PADDLE_API_KEY`,
`PADDLE_WEBHOOK_SECRET`, `PADDLE_ENV`, `PADDLE_PRICE_MONTHLY`, and
`PADDLE_PRICE_ANNUAL` to be set in the backend env. When `PADDLE_API_KEY` is
absent, every `/billing/*` call returns `400 BILLING_NOT_CONFIGURED` — the FE
hides its billing UI in that case (useful for local dev without a Paddle
account).

> **There is no `POST /billing/checkout`.** Checkout is opened client-side by
> Paddle.js (`Paddle.Checkout.open`) directly from the pricing page, so the
> server never mints a checkout session. The FE must pass
> `customData: { userId }` when opening checkout — that is how the webhook
> attaches the resulting Paddle subscription to the right Mnemio account.

#### `GET /billing/subscription`  *(auth)*
Current subscription details.
```ts
// 200 Response: Subscription | null   // null = never subscribed (plan: 'free').
//                                     // Being on the free plan is the normal
//                                     // case, not an error — this used to 404
//                                     // on every page load.
```

After checkout completes, the FE lands on `/billing/success` and polls this
until `status` becomes `active` or `trialing`. Fulfillment is driven by the
webhook, not by the browser redirect, so the poll is what confirms it.

#### `POST /billing/portal`  *(auth)*
Create a Paddle customer portal session and return the URL. The portal lets
the user cancel, change payment method, or download invoices — all without any
custom UI. The Paddle customer ID is resolved server-side from the session's
user; a client-supplied ID is never trusted.
```ts
// Request: (empty body)

// 201 Response
{ url: string }   // redirect the user here

// Errors:
// 400 BILLING_NOT_CONFIGURED
// 404 BILLING_NO_SUBSCRIPTION — user has never subscribed
```

#### `POST /billing/webhook`  *(public — Paddle-signed, **no** JWT)*
Paddle event receiver. The FE **never calls this directly** — it is only for
Paddle's servers. Listed here for completeness.

Signature is verified against `PADDLE_WEBHOOK_SECRET` (the notification
signing secret, **not** the API key) over the RAW request body. A failed
verification returns non-2xx so Paddle keeps retrying.

The backend processes:
| Paddle event | Effect |
|---|---|
| `subscription.created` | Upsert subscription row (→ `trialing`/`active`) |
| `subscription.activated` / `.trialing` / `.updated` / `.paused` / `.resumed` | Fetch the real recurring total from Paddle first (a failed fetch fails the webhook so Paddle retries). Update status, plan, period, scheduled change, price and cancelAtPeriodEnd; clear failure totals when status leaves past_due. |
| `subscription.canceled` | Persist status, scheduled change, price and period; clear past-due fields. |
| `transaction.completed` | Revenue analytics, captured card, clear decline/past-due fields. No receipt email. |
| `transaction.payment_failed` | Store eligible renewal/past-due transaction totals, failure date and error code; no status change or email. |
| `transaction.past_due` | Store eligible transaction totals/failure date; no status change or email. |
| `subscription.past_due` | Preserve known failed totals, store failure date when absent; claim one deferred Payment failed email per episode using pastDueEmailSentAt. |
| `adjustment.created` | Ledger only; invoices read refund adjustments live. |

Every subscription upsert with status past_due atomically claims pastDueEmailSentAt if null and returns one deferred Payment failed email. This includes subscription.updated, so notification order does not suppress mail. Leaving past_due clears the marker with the failure fields; transaction events do not reset the marker.

All events are idempotent: each `event_id` is recorded in `paddle_webhook_events`
inside the same transaction that applies it, so an at-least-once redelivery is a
no-op. Unhandled event types are recorded and ignored, returning 200.

#### In-app subscription management _(auth)_

All paths below are under `/api/v1`. Subscription/customer IDs come only from the JWT user's stored row.
Actions return 200 `SubscriptionDto` and persist Paddle's response before replying. Provider errors return 502 without local writes. Mutations/preview: 10 requests/minute per route; payment-method/invoice reads: 30/minute per route.

| Endpoint | Body / response and allowed state |
|---|---|
| `POST /billing/cancel` | CancelInput below. Active/trialing without a scheduled cancel. Cancel next billing period; store reason, feedback and request time. Cancelled email is deferred until after response. |
| `POST /billing/pause` | PauseInput below. Active or paused, no scheduled cancellation/plan. Pause next period; resume at currentPeriodEnd plus calendar months, clamped to month end. Clear a scheduled pause before replacing it. For an already paused subscription, schedule a resume on the new date; a date not in the future returns 409. |
| `POST /billing/resume` | No body (with or without Content-Type: application/json) or `{}`. Remove a scheduled cancel/pause, or resume paused immediately. |
| `POST /billing/change-plan/preview` | ChangePlanInput below. Different plan, active/trialing, no scheduled change/plan. Annual to monthly requires renewal. Trial upgrades now are allowed. Returns the preview below; no local changes. |
| `POST /billing/change-plan` | Same body and rules as preview; returns SubscriptionDto. Renewal stores scheduledPlanChange until Paddle reports the target price. |
| `GET /billing/payment-method-transaction` | Any non-canceled subscription; returns `{ transactionId: string }` for Paddle.js card update. |
| `GET /billing/invoices` | Returns the list below, newest first, max 50. Fetches completed/past_due/billed/paid transactions for this subscription with live adjustments. |
| `GET /billing/invoices/:id/pdf` | Returns `{ url: string }` only after verifying transaction subscription AND customer ownership and a nonzero invoice. |

```ts
// Request bodies
// Any feedback longer than 500 characters is rejected.
type CancelInput = {
  reason: 'too_expensive'|'not_using'|'free_enough'|'missing_feature'|'not_working'|'other';
  feedback?: string;
};
type PauseInput = { months: 1|2|3 };
type ChangePlanInput = { plan: 'monthly'|'annual'; when: 'now'|'renewal' };
```

```ts
// POST /billing/change-plan/preview response
{
    plan: 'monthly' | 'annual';
    when: 'now' | 'renewal';
    newPrice: Money;
    credit: Money;
    dueToday: Money;
    nextBilledAt: string | null;
}
// credit is positive; all Money amounts are major currency units.
// GET /billing/invoices response
{
    items: Array<{
        id: string;
        billedAt: string;
        plan: 'monthly' | 'annual' | null;
        amount: number;
        currency: string;
        status: 'paid' | 'failed' | 'refunded' | 'trial';
        hasPdf: boolean;
    }>;
}
```

Invoice status: zero total means trial (no PDF); an approved refund adjustment means refunded;
past_due means failed; otherwise paid. Unrecognized price IDs fall back to the price billing cycle (month = monthly, year = annual); otherwise invoice plan is null. Subscription mapping then falls back to the previous stored plan. PDF URLs are temporary Paddle URLs.

`pastDue` is non-null only for past_due with known totals/date. Its graceEndsAt is exactly currentPeriodEnd (the entitlement boundary). The SDK data supplies no next retry date, so nextRetryAt is null. Scheduled cancellation leaves status active/trialing and preserves access until the period ends. Paused/canceled do not grant Premium.

Plan changes use `prorated_immediately` for now and `full_next_billing_period` for renewal. SDK 3.10 accepts both; the billing/interval-change behavior of full_next_billing_period still needs Paddle sandbox verification.

Billing errors: 400 BILLING_NOT_CONFIGURED, 404 BILLING_NO_SUBSCRIPTION, 409 BILLING_INVALID_STATE, 502 BILLING_PROVIDER_ERROR, 404 BILLING_INVOICE_NOT_FOUND. Zod validation uses the existing 400 VALIDATION_ERROR envelope. GET /billing/subscription retains 200 null when no row exists and reads the local mirror even without a Paddle key.

Subscribe in the Paddle dashboard to the existing subscription.created/activated/trialing/canceled and transaction.completed events, plus **subscription.paused, subscription.resumed, subscription.updated, subscription.past_due, transaction.payment_failed, transaction.past_due, adjustment.created**.

Billing mail uses APP_URL links to /settings/billing (card updates add ?action=update-card), MAIL_PROVIDER and MAIL_FROM. Mail and analytics run after the webhook ACK; failures are logged. The hourly trial-ending job claims future trials ending within 48 hours without a scheduled cancel, once per subscription. Failed mail sends keep the claim (at-most-once attempt; no automatic resend). **No Mnemio receipt email:** Paddle, our merchant of record, sends receipts/invoices already.

#### Subscription lifecycle UX
| `status` from `GET /billing/subscription` | What the FE should show |
|---|---|
| No subscription (`null`) | "Upgrade to Premium" CTAs; AI quota 429 → paywall modal |
| `trialing` | "Trial ends on {trialEnd}" banner — full premium access |
| `active` | Normal premium experience |
| `past_due` | "Payment failed — update card" banner (link to `POST /billing/portal`); access intact during dunning |
| `paused` | Premium features gate with paywall |
| `canceled` | Reverts to free-tier; premium features gate with paywall |

A pending cancellation is surfaced as `cancelAtPeriodEnd: true` while `status`
stays `active` — show "Plan ends on {currentPeriodEnd}" and keep access. Access
also stops at currentPeriodEnd; paused/canceled statuses do not grant access.

### Health (ops)

Both endpoints are unauthenticated and live **outside** the `/api/v1`
prefix. Hit them at the server root.

#### `GET /health`  *(public, **no** `/api/v1` prefix)*
Cheap liveness — no I/O. Point uptime monitors (BetterUptime, etc.) here.
```ts
// 200 Response: { status: 'ok' }
```

#### `GET /ready`  *(public, **no** `/api/v1` prefix)*
Readiness — runs `SELECT 1` against Postgres. Use this as the container
orchestrator's healthcheck path (Railway, k8s, Docker `HEALTHCHECK`).
A 503 here means "don't route traffic yet."
```ts
// 200 Response: { status: 'ready' }
// 503 Response: { code: 'NOT_READY', message: 'Database is not reachable.' }
```

---

## 4. Recommended frontend wiring

### `$fetch` / `useFetch` wrapper
Single client in `app/api/_client.ts`:
1. **Base URL**: `http://localhost:3001/api/v1` (read from runtime config).
2. **`credentials: 'include'`** on every call — required so the browser sends
   the `mnemio_refresh` cookie on `/auth/refresh` and `/auth/logout`.
3. **Auth header**: if `accessToken` in `localStorage` → `Authorization: Bearer …`.
4. **401 → auto-refresh**: on response `{ code: 'AUTH_INVALID_TOKEN' }`, call
   `POST /auth/refresh` (no body, cookie travels automatically). On success,
   store the new `accessToken`, retry the original request **once**. On failure
   (`AUTH_INVALID_REFRESH`), hard logout: delete `accessToken`, redirect to
   `/login`.
5. **401 with `AUTH_INVALID_REFRESH`**: hard logout immediately; **never retry**.

### Auth-flow state machine
```
register(email, password)
  → 201 { userId, email }                  → OTP step (carry userId)
verifyEmail(userId, code)
  → 200 { accessToken, user, needsProfile, welcome } + cookie set
       !user.onboarded && needsProfile → profile setup (/onboarding, PATCH /users/me)
       otherwise → /dashboard ("how it works" shows there while !user.onboarded)
```
Only `user.onboarded === false` means "new user". A returning user with a
missing username (`needsProfile === true`) still goes straight to /dashboard.
For login:
```
login(email, password)
  → 200 → same routing rule as above
  → 401 EMAIL_NOT_VERIFIED → OTP step with details.userId
```
For Google sign-in (when `OAUTH_GOOGLE_CLIENT_ID` is set on the server):
```
click "Continue with Google"
  → window.location = `${API}/auth/oauth/google`     // backend redirects to Google
                                                     // → user picks an account
                                                     // → Google → /auth/oauth/google/callback
                                                     // → backend sets refresh cookie
                                                     // → 302 to ${WEB_URL}/auth/oauth/callback?code=<short>
on FE /auth/oauth/callback?code=<short>:
  POST /auth/oauth/exchange { code }
  → 200 { accessToken, user, needsProfile, welcome }
  → route by user.onboarded (+ needsProfile), same as login
on FE /auth/oauth/error?reason=<...>:
  show a friendly error; common reasons: missing_state, bad_state,
  exchange_failed, AUTH_EMAIL_UNVERIFIED_LINK, OAUTH_EMAIL_UNVERIFIED.
```

### Welcome-state wiring
Every token-issuing auth response carries `welcome: { hasDeck, hasSession,
hasReviewed }`. Use those to pick the dashboard variant:
- `hasDeck === false` → empty-state CTA "Create your first deck"
- `hasDeck && !hasReviewed` → "Pick a card to start reviewing"
- `hasReviewed && hasSession` → "Continue studying" card

These flip naturally on the next `/auth/refresh`, so the dashboard stays in
sync without extra count calls.

### Import + commit pattern
Both `/imports/quizlet` and `/imports/text` are **stateless** — they return
`AiCardDraft[]` without writing anything. The FE reuses the AI-enrichment
preview UI, then commits with the existing endpoints:
```
POST /imports/quizlet { url } | /imports/text { text }
  → { source, cards: AiCardDraft[] }
   → preview UI (same as /ai/enrich-words)
       → "Create new deck":  POST /decks → POST /decks/:id/cards/bulk
       → "Add to <deck>":    POST /decks/:id/cards/bulk
```

For deck round-trips between users, `GET /decks/:id/export?format=csv|json`
produces a file the recipient can re-import via
`POST /decks/:id/cards/import { format, text }`.

### Account deletion
`DELETE /users/me` cascades everything the user owns and clears the refresh
cookie. After the 204:
1. Delete `accessToken` from `localStorage`.
2. Hard-redirect to the marketing page (don't try to refresh — the cookie is
   gone and the user no longer exists).

### Chat / SSE consumption
The send-message endpoint is the only place in the API where a single
response can fail *after* it has already started writing data. The FE
must treat the stream as authoritative for the live message rendering,
but fall back to refetching `GET /chat/conversations/:id` for the final
persisted state.

Outline of a Nuxt-side consumer:
```ts
// 1. Open the stream
const res = await fetch(`${API}/chat/conversations/${id}/messages`, {
    method: 'POST',
    credentials: 'include',
    headers: {
        'authorization': `Bearer ${accessToken}`,
        'content-type': 'application/json',
        'accept': 'text/event-stream',
    },
    body: JSON.stringify({ content }),
});

// 2. Parse SSE frames (one event: line + one data: line per frame, blank line terminator).
const reader = res.body!.getReader();
const decoder = new TextDecoder();
let buf = '';
let assistantId: string | null = null;
let assistantContent = '';

for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    // Frames are separated by a blank line ("\n\n").
    let idx;
    while ((idx = buf.indexOf('\n\n')) >= 0) {
        const frame = buf.slice(0, idx);
        buf = buf.slice(idx + 2);
        const event = /^event:\s*(.+)$/m.exec(frame)?.[1] ?? 'message';
        const data = JSON.parse(/^data:\s*(.+)$/m.exec(frame)?.[1] ?? '{}');
        switch (event) {
            case 'start':
                assistantId = data.assistantMessageId;
                // optimistic-insert userMessage into the FE store
                break;
            case 'token':
                assistantContent += data.delta;
                // append delta to the placeholder in the FE store
                break;
            case 'tool_use':
                // OPTIONAL: render a "Creating deck…" indicator next to
                // the assistant placeholder. data = { name, input }.
                break;
            case 'tool_result':
                // OPTIONAL: swap the indicator for a preview chip. The
                // canonical attachment also arrives on `done` so the
                // simplest FE just waits for that.
                break;
            case 'done':
                // replace the placeholder with data.assistantMessage;
                // attachments[] is on the assistantMessage when a tool
                // fired. update conversation title.
                break;
            case 'error':
                // surface a toast; the partial reply is preserved server-side
                // so a refetch of GET /chat/conversations/:id will show it.
                break;
        }
    }
}
```

Important edge cases:
- **User navigates away mid-stream:** the FE just stops reading. The
  server keeps the partial assistant row (`status: 'partial'`); the next
  `GET /chat/conversations/:id` returns it with whatever content the
  server saw. No charge against the daily cap.
- **Multiple tabs:** each opens its own stream. The server doesn't
  multiplex — two concurrent sends to the same conversation produce two
  independent assistant rows, both of which the next fetch returns.
- **JSON fallback:** if SSE is awkward (proxy, library, test rig), omit
  the `Accept: text/event-stream` header and the endpoint returns the
  same final payload as a single JSON body.

### Billing / subscription flow

```
// Subscribe (pricing page CTA) — entirely client-side, no backend call.
Paddle.Checkout.open({
  items: [{ priceId, quantity: 1 }],
  customer:   { email },              // pre-fill the signed-in user
  customData: { userId },             // REQUIRED: links the sub to our user
  settings:   { displayMode: 'overlay', variant: 'one-page', successUrl }
})
     └─ success → ${WEB_URL}/billing/success
          // Paddle → POST /billing/webhook grants access (source of truth).
          // Meanwhile the page polls GET /billing/subscription every ~3s
          // until status ∈ {active, trialing}, then refreshes auth state
          // (GET /auth/me) so plan flips to 'premium'.
     └─ dismissed → user closes the overlay; nothing was created, stays free

// Manage / cancel (billing settings page)
POST /billing/portal
  → { url }
  → window.location = url                // Paddle customer portal (cancel, card, invoices)

// Read current state (billing settings page)
GET /billing/subscription
  → Subscription or null (= free)

// Hard gate: server returns 403 PREMIUM_REQUIRED
// → show paywall / upgrade modal regardless of FE plan state
```

**Auth state:** store `plan` from every auth response alongside `user`. Update
it on every `GET /auth/me` call. The FE uses `plan === 'premium'` to show or
hide UI elements, but always handles `403 PREMIUM_REQUIRED` from the server as
the authoritative gate.

**`BILLING_NOT_CONFIGURED`:** when the backend is running without Paddle keys
(local dev, staging without billing), provider-backed `/billing/*` calls return this
code. GET /billing/subscription continues to read the local mirror. Guard: before rendering any billing UI, check that a prior call didn't
return this error; if it did, hide all upgrade/subscription UI silently.

### Session flow
- Starting a new session implicitly ends the active one. Don't fight it from FE.
- Exit button → `POST /sessions/:id/exit`.
- "Continue studying" → `POST /sessions/:id/resume` then route into the study page.
- Don't send `xp` to `/complete`; read it back from the response.
- Review runs (`/review`) open no session while reviewing; they write one
  completed session per deck touched at the end, sharing a `runId`.

### Pagination wiring
Stash `nextCursor` per list view. "Load more" passes `?cursor=<nextCursor>`.
`null` means "no more pages". Only `GET /decks` exposes `total` (for the
Library header counter); other lists don't, by design.

---

## 5. Local development

```bash
# 1. Start Postgres (Docker Compose)
docker compose up -d db

# 2. Apply migrations
npx prisma migrate deploy
# (If it complains about a prior failed migration:
#   PRISMA_USER_CONSENT_FOR_DANGEROUS_AI_ACTION="yes" npx prisma migrate reset --force )

# 3. Seed demo data (skip the OTP scrape during FE integration)
npm run seed
#   → demo@mnemio.local / demo-password-123  (verified, profile complete,
#                                              2 decks of 8–10 cards)

# 4. Run the backend
npm run dev                   # http://localhost:3001
```

For brand-new users in dev, `MAIL_PROVIDER=console` prints OTPs to the backend's
stdout — grep the dev console after `POST /auth/register` for the 6-digit code.

### Quick smoke against the seed (curl)
```bash
BASE=http://localhost:3001/api/v1

# 1. Login (sets mnemio_refresh cookie in cookies.txt)
curl -sX POST "$BASE/auth/login" -c cookies.txt \
     -H 'content-type: application/json' \
     -d '{"email":"demo@mnemio.local","password":"demo-password-123"}'
# → { "accessToken": "...", "user": { ... }, "needsProfile": false, "welcome": { ... } }

ACCESS=...      # paste the accessToken from above

# 2. List decks
curl -s "$BASE/decks" -H "Authorization: Bearer $ACCESS"
# → { items: Deck[2], nextCursor: null, total: 2 }

# 3. Deck detail (note: cards is inline, not paginated)
curl -s "$BASE/decks/<deckId>" -H "Authorization: Bearer $ACCESS"
# → { deck: Deck, cards: Card[] }

# 4. Refresh (no body; cookie travels via -b)
curl -sX POST "$BASE/auth/refresh" -b cookies.txt -c cookies.txt
# → { accessToken (new), user, needsProfile, welcome }
```

### Chat smoke (mock provider — no Anthropic credits burned)
```bash
# Make sure AI_PROVIDER=mock in .env to avoid hitting Claude.

# 1. Create a new conversation
CONV=$(curl -sX POST "$BASE/chat/conversations" \
     -H "authorization: Bearer $ACCESS" \
     -H 'content-type: application/json' \
     -d '{}' | jq -r .id)

# 2. Stream a reply via SSE (-N disables buffering)
curl -N -X POST "$BASE/chat/conversations/$CONV/messages" \
     -H "authorization: Bearer $ACCESS" \
     -H 'accept: text/event-stream' \
     -H 'content-type: application/json' \
     -d '{"content":"Teach me three Spanish words for fruit."}'
# Expect:  event: start   event: token (xN)   event: done

# 3. Or get the whole reply at once (JSON, no streaming)
curl -sX POST "$BASE/chat/conversations/$CONV/messages" \
     -H "authorization: Bearer $ACCESS" \
     -H 'content-type: application/json' \
     -d '{"content":"Another question"}' | jq
# → { userMessage, assistantMessage, conversationTitle, tokensInput, tokensOutput }

# 4. Read the conversation back
curl -s "$BASE/chat/conversations/$CONV" \
     -H "authorization: Bearer $ACCESS" | jq '.messages | map({role, content, status})'
```

### Full sign-up flow (manual OTP)
```bash
# 1. Register
curl -sX POST "$BASE/auth/register" -H 'content-type: application/json' \
     -d '{"email":"alice@example.com","password":"hunter22!"}'
# → { "userId": "...", "email": "..." }

# 2. Grab the OTP from the backend stdout, then verify
curl -sX POST "$BASE/auth/verify-email" -c cookies.txt \
     -H 'content-type: application/json' \
     -d '{"userId":"<id>","code":"123456"}'
# → { accessToken, user, needsProfile: true, welcome } + cookie set
```

---

## 6. What's NOT in this contract

Full deferral list with rationale is in [`backlog.md`](./backlog.md); this
section captures only the items that interact with this contract directly.

### Operational gaps (contract stays the same when these land)
- **Admin surface for `featured`**: today, the `featured` flag is set directly
  in the DB. A `POST /admin/decks/:id/feature` (gated on `user.role='admin'`)
  is a small post-MVP addition when curation moves out of SQL.
- **S3-backed media**: `/media/uploads` shape stays; storage backend swaps
  from local FS to S3 presigned PUTs (see `src/services/media.service.ts`
  comment header for the migration steps).

### Chat — designed-around but deferred
The `/chat/*` endpoints intentionally ship without:
- **Grounding** (auto-injecting the user's recent decks, due count, last
  mistakes into the system prompt). Hook lives at
  `src/services/chat.prompt.ts`.
- **Tool use** (`createDeck`, `addCardsToDeck`, etc.). The Anthropic SDK
  supports `tools` blocks; the provider interface accepts them when we add
  them.
- **Image / audio attachments**. `ChatMessage.content` is text-only at MVP.
- **AI-generated titles**. First-user-message truncation is the auto-title
  rule for now.

### Optional sub-stats deferred from P1
Tagged "Optional P2" in `backend-plan.md §7`; not built but can be added later
without breaking existing `/stats/*` shapes:
- `/stats/forecast` (14-day due projection)
- `/stats/study-patterns` (hour × day-of-week heatmap)
- `/stats/xp` and league/leaderboard

### Out of MVP entirely (see [`backlog.md`](./backlog.md) for full reasoning)
- Password reset / forgot-password (manual support intervention at MVP).
- Folders, leagues (leaderboard).
- WebSockets / push notifications.
- Apple / Facebook / Microsoft OAuth (only Google ships at MVP).

### Email

#### `GET|POST /email/unsubscribe?u=<userId>&t=<token>`  *(no auth)*
The unsubscribe link in reminder emails (the day-1 reminder). `t` is an HMAC
of the user id, so the link works without signing in and cannot be forged.
Sets the user's `emailReminders` to `false`. `POST` is the RFC 8058 one-click
variant mail clients call from the `List-Unsubscribe-Post` header.
Responds with a small HTML page: `200` unsubscribed, `400` invalid link.
Rate limit: 20/min/IP.
