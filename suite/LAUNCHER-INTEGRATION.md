# LAUNCHER-INTEGRATION.md — the shared contract

**This is the single source of truth for how the personal-apps suite fits together.**
Every session — the launcher/integration session **and** each app's own session (Travel/Wayfare,
Tax (with Entities & Deals), Insurance, Recipes, Media, Money) — should read this first and keep it
accurate. If your app changes something covered here, update this file in the same change.

**One master copy (2026-12):** the master is `suite/LAUNCHER-INTEGRATION.md` in the public
`danielmlevy1/assistant-kit` repo (public so every repo's CI can read it; every app already uses the
kit). Each repo commits an identical copy, and each repo's CI runs the kit's `suite/check-shared.sh`,
which fails when a copy differs from the master (it checks the shared `auth-handoff.tsx` too). To change
the contract: edit the master in assistant-kit and merge, then in each repo run
`curl -fsSL https://raw.githubusercontent.com/danielmlevy1/assistant-kit/main/suite/check-shared.sh -o /tmp/cs.sh && bash /tmp/cs.sh --fix`
and commit. Never edit a repo's copy on its own.

---

## 1. The system at a glance

```
  You ─► Launcher (samwise.run)               Each APP (same site, /<app>)
         │  <app-agent scope="all">             │  <app-agent scope="X">  (same assistant)
         │                                      │  SSO: one sign-in for the whole suite
         └──────────────┬───────────────────────┘
                        ▼
      THE ONE ASSISTANT  (proxy POST /api/assistant; also the claude.ai "My Apps" connector, /mcp)
        one Claude tool loop, one memory, one action log, confirm card + Undo
                        │  typed tools, named <app>__<tool>
       ┌────────────────┼──────────────────────────┬──────────────────────────┐
       ▼                ▼                          ▼                          ▼
   App tool routes   Tools in the proxy         Money (its own link)       Holdings bridge
   (assistant-kit)   travel__, assistant__,     money__*                   holdings__ask → Tax's
   tax, insurance,   mail__, calendar__          GET/POST /money/api/        /tax/api/holdings-agent-task
   recipes, media                                link/assistant

  SHARED PROXY  →  https://tax-ten-mu.vercel.app
    /api/assistant     the one assistant (tool loop, proposals, execute, undo)
    /api/mcp           the same tools for the claude.ai "My Apps" connector
    /api/firestore     reads + guardrailed writes (holds the Firebase Admin service account)
    /api/gemini        model calls for apps that still use Gemini (holds the Gemini key)
    /api/agent-config  central registry (what the assistant knows about each app)
    /api/custom-token  mint a Firebase custom token for client-auth apps (Travel SSO)
```

**Three layers, deliberately separated:**
| Layer | Lives | One or many |
|---|---|---|
| Data | Each app's Firestore (`hp_`/`wf_`/`tx_`/`ins_`/`rcp_`/`md_`), Money's Postgres | per app |
| Business logic | Each app (its write cores, exposed as assistant tools) | per app |
| The assistant | One assistant in the proxy; `<app-agent>` is its chat panel everywhere | ONE |

---

## 2. Shared infrastructure (constants — do not fork)

- **Firebase project:** `travel-companion-23697` (ALL apps share it). Owner UID: `WtoffYfQTdQveyKzJnc5XRIqYRA2`.
- **Shared proxy:** `https://tax-ten-mu.vercel.app` (endpoints above). Owned by the launcher session (`~/launcher-proxy`). Apps call it; they never hold the Gemini key or the service account.
- **Agent bundle:** `https://launcher-site-nu.vercel.app/app-agent.js` — the `<app-agent>` web component. Embed it; never fork it. (It also floats the shared **Apps** + **Agent** buttons on every app — don't re-add them.)
- **Suite menu:** `https://samwise.run/suite/menu.js` — one swipe-in drawer listing the launcher and every app (2026-11-17). `app-agent.js` loads it in every app and its bottom-left **Apps** button (formerly 🏠 Portal) opens it; a swipe in from the left edge opens it too. It lists the app's own top-bar sections (`.ds-nav-links a`, or any `[data-suite-section]` link or button) above the apps, so an app's ☰ should call `window.SuiteMenu.open()` (falling back to its own drawer). Apps without `<app-agent>` add `<script src="https://samwise.run/suite/menu.js?v=1" defer>` to their root layout. On a computer (900px and wider) the same script also shows a thin side bar of app icons down the left edge (Maurice's style; the page gets a 56px left margin; the agent's Apps button steps aside). Turn it off for a page with `SuiteMenuConfig.rail = false`; keep any fixed, full-width element clear of the left 56px when it's on (`html.sm-rail-on`).
- **Design system:** `https://launcher-site-nu.vercel.app/design-tokens.css` + **`DESIGN-SYSTEM.md`** — the single source of truth for the suite's look (dark-first Inter palette, rounded cards, top-bar→hamburger nav). Every app `@import`s the tokens and references the vars; never hardcode colors/fonts/spacing or fork the token file. See DESIGN-SYSTEM.md to adopt.
- **Auth model:** all apps authenticate the same Firebase user. Cookie apps mint a `__session` cookie from an ID token; the client-auth app (Travel) uses client-side Firebase persistence.

---

## 3. The contract — what EVERY app must provide & keep working

If any of these break, the portal integration breaks silently. Treat them as public API.

### 3a. Registry entry (data model) — REQUIRED
Your app's data model lives in the central registry (`~/launcher-proxy/api/_registry.js`, served by
`/api/agent-config`). The agents route + extract fields from it. **Your app is the source of truth for
its own schema; the registry MUST mirror it.** If you add/rename/remove a collection or field, the
registry entry is now stale → the agent will mis-route or write bad data. **When your schema changes,
update the registry entry in the same change** (edit `_registry.js` and redeploy the proxy, or flag the
launcher session to do it). Keep the `dataModel` text accurate, concrete, and field-level.

### 3b. Auth — REQUIRED
- **Cookie apps (Holdings, Tax, Insurance):** keep `POST /auth/session` working — body `{ idToken }`,
  verifies via Admin `verifyIdToken`, sets the httpOnly `__session` cookie. This is how both normal
  sign-in AND the portal SSO handoff establish a session. Google sign-in enabled on the shared project.
- **Client-auth app (Travel):** keeps client-side Firebase auth (config via `NEXT_PUBLIC_FIREBASE_CONFIG`).

### 3c. SSO handoff receiver — REQUIRED (so tiles sign you in)
The portal appends a fresh ID token to your tile URL as `#__aht=<token>` (URL fragment — never sent to a
server, stripped immediately on arrival). Your app catches it on load:
- **Cookie apps:** `AuthHandoff` client component in the root layout — reads `#__aht=`, strips it,
  `POST`s `{ idToken }` to `/auth/session`, then continues signed-in.
- **Travel:** `AuthHandoff` exchanges the token via the proxy's `/api/custom-token`, then
  `signInWithCustomToken` client-side.

**One sign-in (2026-11):** the launcher keeps a site-wide `__suite` cookie (Firebase session cookie,
14 days, `Path=/`, HttpOnly) on `samwise.run` (and its own on `www.daniellevy.app`, the old address), so every cookie app opens signed in with no
sign-in page in between:
- **Minting:** the launcher POSTs its ID token to `/auth/suite` (rewrite → proxy
  `api/suite-session.js`, which checks ALLOWED_UIDS and refuses restricted accounts and other sites)
  on load every ~6 hours; `DELETE /auth/suite` on sign-out.
- **Cookie apps** (Recipes, Tax, Insurance, Media, Holdings): `middleware.ts` accepts `__session` OR
  `__suite`; `getCurrentUser()` verifies whichever is present (same project, same check);
  `clearSession()` also clears `__suite`, so signing out of any app signs out of the suite.
- **`/sign-in` is a fallback, not a step** (`app/_components/auth-handoff.tsx`, identical across cookie
  apps, keep in sync): it shows only "Signing you in…" and uses the launcher hand-off token or the
  browser's Firebase sign-in to start a session; if the browser isn't signed in at all it sends you to
  the launcher (`/?next=<path>`), which brings you back after you sign in. The app's own form appears
  only if that fails twice within 30 s. On normal pages a launcher `#__aht=` token is stripped and
  ignored (no re-sign-in, no reload). `/sign-in?signedout=1` signs the browser out and returns to the launcher.
- **Travel:** with no Travel user, copies the launcher's user into Travel's named app
  (`updateCurrentUser`, `getSuiteAuth()` in `lib/sync/client.ts`); a tile token is ignored when already
  signed in. Travel sign-out signs the suite out too.
- Server checks are unchanged: tokens and cookies are verified by the Admin SDK, and Firestore rules /
  proxy `ALLOWED_UIDS` still gate every read and write.
- **Not covered:** Money signs in with the launcher's Google account plus its own authenticator code
  (password kept as a backup); Siddur has no sign-in.

### 3d. In-app assistant panel — REQUIRED
In your root layout, mount the shared component scoped to your app. It is the same one assistant
everywhere; the scope only tells it which app you're in.
- **Cookie apps:** add `GET /api/agent-token` (reads `__session` cookie → `adminAuth().createCustomToken(uid)`
  → `{ ok, token }`, exempted in middleware) and mount `<AgentEmbed scope="X" />` which loads the bundle +
  mounts `<app-agent scope="X" token-endpoint="/api/agent-token">`.
- **Travel:** `AgentEmbed` exposes `window.appAgentGetToken = () => auth.currentUser.getIdToken()` and
  mounts `<app-agent scope="travel">` (no token-endpoint).
- A page can say what's on screen with `<app-agent context="…">` (Travel: the open trip); `?assistant=open`
  opens the panel on load. Apps have no chat of their own (Money keeps its own chat for edits only).

### 3e. Assistant tools — REQUIRED for every app the assistant can change
The assistant reaches an app ONLY through typed tools (`<app>__<tool>`). Four kinds:
- **App tool route (preferred):** `GET/POST /api/assistant` (Insurance: `/api/assistant-tools`) built with
  `@daniellevy/assistant-kit` (`defineTool`, `createAssistantRoutes`; contract v1: GET manifest, POST call /
  execute). Tools live in `lib/assistant/tools.ts`: zod schemas next to the app's write cores, so the
  manifest can't drift from the code. Registered as `assistantUrl` in the registry. Tax, Insurance,
  Recipes and Media.
- **Tools in the proxy:** when the data lives where the proxy can reach it directly (registry
  `toolsInProxy: true`): Travel (`api/_travel-tools.js`), to-dos / bills / orders (`api/_home-tools.js`),
  mail and calendar (`api/_mailcal.js`).
- **Money's link:** `money__*`, `api/_money-tools.js` → `GET/POST /money/api/link/assistant`, Bearer
  `MONEY_LINK_TOKEN`, owner only. Reads, plus proposed edits to transactions (category, business and
  investment tags) that Money signs, runs once on confirm and can undo. Money also keeps its own chat.
- **Bridge (legacy, Holdings only):** `holdings__ask` sends a sentence to Tax's
  `/tax/api/holdings-agent-task` (§4) until entities and deals get their own tools.

What each app gives the assistant. **Tests read this table** (launcher-proxy's against the registry, each kit
app's against its own tools), so a change here or in the code fails CI until the two agree:

<!-- assistant-tools:start -->
| App | How | Address | Can change things |
|---|---|---|---|
| tax | app route | `/tax/api/assistant` | yes |
| insurance | app route | `/insurance/api/assistant-tools` | yes |
| recipes | app route | `/recipes/api/assistant` | yes |
| media | app route | `/media/api/assistant` | yes |
| travel | in the proxy | `api/_travel-tools.js` | yes |
| assistant | in the proxy | `api/_home-tools.js` | yes |
| mail | in the proxy | `api/_mailcal.js` | yes |
| calendar | in the proxy | `api/_mailcal.js` | yes |
| money | Money's link | `/money/api/link/assistant` | yes |
| holdings | bridge | `/tax/api/holdings-agent-task` | yes |
<!-- assistant-tools:end -->

Who says yes (2026-12): in the in-app panel, the confirm card. In claude.ai and Duet, `suite__confirm_changes`
after he agrees in the chat, except for what the proxy keeps for his own tap on the home page
(`needsHisTap` in `api/mcp.js`: money, tax, holdings, bills, the assistant's memory, and anything that emails
someone). The assistant's own memory follows the same rule, except a "remember that…" he types himself.

Rules for every write tool: it only **proposes**; the confirm-card summary comes from the tool's
`propose`, never the model; confirm tokens are the kit's (bound to uid + app) and nonces burn once in
the app's `*_agent_nonces` (`v2-` prefix); every write has an `undo` naming its inverse (create ↔
archive, updates put back `before`) unless its summary says it's permanent, and the app's tests check
that; a Storage path the assistant passes must be the user's own (`ownPath`). Keep a `probe` on at least
one read and one write tool; `npm test` runs the kit's conformance checks with `writeInputs`, a valid input
for EVERY write tool (one left out fails), and the proxy runs the probes daily. Log errors with the kit's
`safeError` (kind, code, place), never the error or its message: those quote private records.

### 3f. The "don't break" list
- `/auth/session`, `/api/agent-token` and your assistant tool route must stay **exempt in `middleware.ts`**
  (they do their own auth).
- **No Content-Security-Policy** that blocks loading `launcher-site-nu.vercel.app/app-agent.js` or connecting
  to the proxy / gstatic (Firebase) / identitytoolkit. If you add a CSP, allow those origins.
- Don't change your production Vercel alias without telling the launcher session (tile URLs + `assistantUrl`
  point at it). Keep the alias **unprotected** (no Vercel Authentication) — the app self-auths via Firebase;
  a Vercel-auth wall breaks cross-origin API calls and the SSO fragment.
- Never hold the Firebase service account for the assistant's sake; the assistant reasons in the proxy.

---

## 4. Legacy sub-agent (`POST /api/agent-task`) — Holdings bridge only
The old browser orchestrator (`?assistant=v1`) and the per-app sub-agents were removed in 2026-12. One
sub-agent remains: Tax's `/tax/api/holdings-agent-task` (entities and deals), reached by the
`holdings__ask` bridge. Request: `Authorization: Bearer <user Firebase ID token>`,
`{ "task": "…", "intent": "query | mutate", "execute": null | <proposedAction> }`. Response:
`{ ok, app, answer, proposedActions: [{ id, description, operation, collection, docId, payload,
confirmToken }], executed, confidence }`. A mutating request writes nothing; the confirm call
re-sends exactly one signed action. Don't build new sub-agents: add assistant tools (§3e).

---

## 5. Conventions (all apps)
- Collections: `snake_case`, plural, per-app prefix (`hp_` Holdings, `wf_` Travel, `tx_` Tax, `ins_` Insurance, `rcp_` Recipes, `md_` Media). Fields: `camelCase`.
- Soft delete: `archivedAt` (ISO or null) — never hard-delete via the agent (`archive`, not `delete`).
- Money: `number`, USD. Dates: ISO 8601 instant for timestamps, `"YYYY-MM-DD"` for calendar dates. IDs: `randomUUID()`.
- `createdBy`/`createdAt`/`updatedAt` on records; the app owns access-control fields (members, `holderUserIds`, `visibility`).
- Proxy write guardrails: `wf_`/`ins_` allow top-level inserts; `hp_`/`tx_` are archive-not-delete and only allow
  agent inserts into append-only subcollections — **top-level `hp_`/`tx_` creates must go through your app's own
  create logic (its assistant tools), not the generic proxy.**

---

## 6. Division of labor
- **Launcher session:** the `<app-agent>` panel; the shared proxy (the assistant, its in-proxy tools, all
  endpoints); the central registry; SSO on the launcher; registering each app's `assistantUrl`.
- **Each app session:** upholds §3 for its app; owns its data, write cores and assistant tools; keeps the
  registry entry accurate when its schema changes.

---

## 7. Per-app status (update as things land)

| Contract item | Tax (+ Entities & Deals) | Travel (Wayfare) | Insurance | Recipes | Media | Money |
|---|---|---|---|---|---|---|
| In registry | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ (tools only) |
| Sign-in | ✅ cookie | ✅ client auth | ✅ cookie | ✅ cookie | ✅ cookie | own (Google + code) |
| Same site (basePath) | ✅ `/tax` | ✅ `/travel` | ✅ `/insurance` | ✅ `/recipes` | ✅ `/media` | ✅ `/money` |
| In-app `<AgentEmbed>` | ✅ | ✅ | ✅ | ✅ | ✅ | own chat (edits) |
| Assistant tools | ✅ `/tax/api/assistant` + `holdings__ask` | ✅ in proxy | ✅ `/api/assistant-tools` | ✅ `/api/assistant` | ✅ `/api/assistant` | ✅ its own link |
| Contract copy checked in CI | ✅ | ✅ | ✅ | ✅ | ✅ | n/a |

Charity is owned solely by **Tax** (`tx_charity_pledges`, `tx_donations`); the family's ledger (`fc_`) is a
separate launcher page and Tax never reads or writes it.

### 7b. Unified domain (Next.js Multi-Zones) — landed 2026-08-11
All 4 apps are served **same-origin** under the launcher: `launcher-site-nu.vercel.app/{holdings,travel,tax,insurance}`. Each app sets `basePath` in `next.config` + a `lib/base-path.ts` (`api()` helper); the launcher `vercel.json` rewrites `/<app>/:path*` → the app's deploy. Bare app URLs now 404 (expected). This is what makes SSO clean (same origin) and fixes mobile sign-in (no cross-site storage partitioning). **basePath rules every app must keep:** (1) middleware `nextUrl.pathname` is basePath-STRIPPED and Next re-adds basePath on redirects — never prefix `BASE` in middleware (→ `/app/app/…` 404); (2) `fetch()` is NOT auto-prefixed — wrap same-app fetches in `api()`; (3) AuthHandoff post-login redirect must re-prepend basePath and special-case root (`api('/')` = `/app/` trailing-slash 404s → send root to BASE); (4) `__session` cookie `path=/<app>` (+ matching `clearSession` delete). **Model:** suite standard is the alias `gemini-flash-latest` (off deprecated `gemini-2.5-flash`); proxy `GEMINI_MODEL` env decides — apps route model-less through `/api/gemini` or use `process.env.GEMINI_MODEL || 'gemini-flash-latest'`. The shared `app-agent.js` injects an Apps button (formerly 🏠 Portal; it opens the suite menu) in every app (hidden only on the launcher, `scope="all"`).


### 7a. Travel (Wayfare) — the proxy reads the canonical trip tree (2026-10-23)
The proxy's `api/_travel.js` maps the registry names onto Wayfare's real storage, so the agent sees and edits exactly what the app shows — **including trips shared with you** (`memberUids` contains your uid):
- `wf_trips` → `trips/{tripId}` (`{ownerUid, memberUids[], updatedAt, data}`); `wf_destinations|wf_itinerary_items|wf_expenses|wf_photo_albums` → `trips/{tripId}/destinations|itinerary|expenses|photoAlbums/{id}` (`{updatedAt, data}`). Inserts must carry the `tripId` of a trip you're a member of.
- User-global tables stay at `users/{uid}/wf_documents|wf_resources|wf_resource_links|wf_people|wf_settlements`.
- **Remove = the app's own delete, not `archivedAt`** (Wayfare ignores `archivedAt`): the proxy writes a tombstone (`trips/{tripId}/deletions/{table}__{id}` or `users/{uid}/wf_deletions/...`, `{table,rowId,deletedAt}` + a `snapshot` of the removed data for recovery) and removes the doc; every member's app applies it on sync. Only a trip's owner can remove a shared trip. `delete` is refused.
- Splits/balances: `travel__trip_balances` (`api/_travel-tools.js`) reads expenses from the tree, so balances work on shared trips too. `wf_people`/`wf_settlements` are still per-user.
- The old one-way `users/{uid}/wf_expenses` mirror is no longer read by the proxy.
- If Wayfare's storage layout changes (`src/lib/sync/engine.ts` TRIP_CHILDREN/USER_TABLES), update `api/_travel.js` in the same change.
- **The one suite assistant (2026-11-29)** reaches Travel through typed tools that run in the proxy, `api/_travel-tools.js` (`travel__list_trips`, `get_trip`, `add_itinerary_item`, `add_expense`, `add_todo`, `add_recommendation`, `save_document`, `update_record`, `remove_record`, …; registry `toolsInProxy: true`), on top of `_travel.js`. Times are given as local wall time + IANA zone and converted to UTC in code. Travel's own Assistant chat was replaced by that assistant; a trip page tells it which trip is open (`<app-agent context="…">`, `SuiteAssistantContext`).

### 7c. Holdings folded into Tax (2026-11)
Holdings' pages now live in the Tax app; the `hp_` data, Storage paths and Firebase rules did not move or change.
- Pages: `/tax/entities`, `/tax/filings/...`, `/tax/investments`, `/tax/trash`, `/tax/files/{id}/edit|download`. Entity, deal and personal-asset files show in Tax Documents. Personal-asset values live in Money (`/money/assets`).
- Old `/holdings/*` addresses forward to the matching Tax page (launcher-site `vercel.json` redirects); `/holdings/api/link/*` is rewritten to Tax.
- The registry keeps a `holdings` entry (the assistant still routes entity and deal questions to it); its `subAgentUrl` is Tax's `/tax/api/holdings-agent-task` (the `holdings__ask` bridge, §4).
- The Money link is `GET /tax/api/link/{entities,investments,assets}` with `HOLDINGS_LINK_TOKEN` (same value on the Tax and Money deployments).
- The launcher tile and suite menu entry with id `holdings` are named "Entities & Deals" and open `/tax/entities`.
- The holdings-portal deployment stays up, unlinked, until it is retired. Wherever this file says "Holdings" as a separate app, read it as these pages inside Tax.

---

## 8. When you change something — checklist
- Changed your **data model**? → update the registry entry (`_registry.js`) so the assistant stays accurate.
- Added a **write**? → put it in a shared core and expose it as an assistant tool with an `undo`.
- Changed your **Vercel alias** or added a **CSP**? → tell the launcher session; update tile URL / `assistantUrl` / CSP allowances.
- Touched `/auth/session`, `/api/agent-token`, `middleware.ts`, or the root layout? → re-verify SSO + the in-app assistant still work.
- Changed the contract or `auth-handoff.tsx`? → edit the master in assistant-kit `suite/`, then `--fix` every repo (top of this file).
