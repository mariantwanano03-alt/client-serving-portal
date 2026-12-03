# Phase 0 Inventory — Client Serving Portal

Date: 2026-12-01  
Scope: read-only discovery for the phased master prompt. No feature code was written and no database schema was changed.

## 0.1 Document generation flow

| Item | File(s) | Current behavior | Risk for later phases |
|---|---|---|---|
| Canonical config/templates | `lib/document-generation.ts:8-17`, `:19-25`, `:30`, `:35-41`, `:59-145`, `:147-157`, `:260-312`, `:387-595`, `:601-609` | Types: `Requirements`, `Quotation`, `Proposal`, `Timeline`, `SLA`, `Purchase Order`, `Invoice`, `Other`. AI-capable: `Requirements`, `Proposal`, `Timeline`, `Quotation`, `Other`. Modes: `manual`, `auto`, `instruction`. Each type has a field map, validation, and Markdown content builder. | Type vocabulary is fragmented: legacy/manual routes also use `PRD`, `SRS`, `Handover`; discovery uses `Specification (SOW)`, `Technical Architecture`, `Handover Dossier`. Phase 2 standardization must reconcile these without breaking readiness regexes. |
| Main generation API | `app/api/generate-document/route.ts:28-33`, `:37-69`, `:80-192`, `:194-236`, `:238-317` | Auth/business gate; parses `project_id`, `type`, `title`, `mode`, `instruction`, `fields`, `persist`; reads real project/client/financial/discovery/requirement context; generates AI or Markdown; `persist:false` preview supported; inserts `documents` (status `draft`), `document_revisions` (rev 1), `document_versions` (v1), sets `current_revision_id`, writes audit. | **No idempotency key or dedupe check**; retries create duplicates. Phase 2.1 must add this additively. |
| Generation UI | `app/projects/[id]/tabs/DocumentsTab.tsx:115-288`, `:347-352`, `:555-587`, `:618-633`, `:641-740`, `:858-1057`, `:1142-1180` | Generate button and modal; dynamic fields including `line_items`/`milestones`; POST to `/api/generate-document`; upload/save/edit/submit/approve/reject/remove. Auto-open happens **only for AI modes**; manual generation does not auto-open. | Phase 2.3 must extend auto-open to all generated documents without removing the existing manual flow. |
| Persistence model | `supabase/migrations/20261026120000_full_schema.sql`; `20261110100000_workflow_restructure.sql:31-43` | `documents`, `document_revisions`, `document_versions`, approval/review/audit records. Uploads store binaries in Supabase Storage with metadata on revisions. `document_versions.content` is plain `text`. | No structured JSON document payload exists; PDF export renders Markdown/table pipes as plain text. |
| Manual document creation | `app/api/documents/route.ts:7-19`, `:59-104` | Creates documents with legacy types and accepts extra types beyond canonical config. | Does not set `documents.current_revision_id`, but `/submit` requires it — existing bug risk. Preserve behavior unless explicitly fixed. |
| Project-creation triggers | `app/api/projects/create-from-meeting/route.ts:139-203`; `app/api/discovery/approve/route.ts:233-283`; `app/api/discovery-meetings/[id]/route.ts:280-332`; `app/api/projects/route.ts:115-161` | `create-from-meeting` creates approved starter docs (`PRD`, `SRS`, `Handover`, optional `Transcript`) and no `document_versions`. Discovery approval creates drafts with `pending_review` revisions plus versions, using divergent names. Plain project creation creates no documents. | Three overlapping paths with different statuses/types/idempotency. Discovery approval is idempotent for already-approved meetings; `create-from-meeting` and plain project creation are not. Phase 2.1 must choose one parallel automatic flow and avoid duplicates. |
| SLA signed state / supersession | `lib/sla-verification.ts:29-180`; `lib/development-readiness.ts:121-148`; `supabase/migrations/20261130110000_sla_any_pulled_document.sql:8-97` | Declined statuses include `declined`, `client_declined`, `rejected`; invalid statuses include `replaced`, `superseded`, `void`, `expired`. Latest signed row chosen by `external_pulled_at || updated_at || created_at`; any pulled document counts as signed. Decline persists until regeneration changes the current revision. | No app-side writer for `signed_documents`; the sister system owns the data. Phase 2.4 “new document supersedes old signed SLA” needs an app-level policy decision; no schema change allowed. |

## 0.2 Approval flow — UI and backend touchpoints

| Area | File(s) | Current behavior | Risk for later phases |
|---|---|---|---|
| Role primitives | `lib/authz.ts:9-15`, `:43-101`; `lib/project-access.ts:7-33` | `administrator`, `senior_dev_pm`, `junior_developer`, `client`; `requireRole()`/`denyBusinessOperation()` fail closed for pending/suspended. Seniors see all projects, juniors only active assignments, admins never pass write gates. | Phase 1.2 must map labels only in client code; server role strings must keep working. |
| Document approve API | `app/api/documents/[id]/approve/route.ts:21-178` | Senior-only; requires `pending_review`; writes approval record, status/revision updates, version snapshot, audit. | **Phase 1.3 conflict:** UI-only removal cannot make a non-admin approve successfully while this backend gate remains. Need stakeholder decision. |
| Submit for review API | `app/api/documents/[id]/submit/route.ts:12-56` | Business roles + project scope; blocks already approved/sent docs; junior may submit only own created doc. | Optional advisory “Send for review” must not depend on this status gate. |
| Upload/send APIs | `app/api/documents/[id]/upload/route.ts:21-122`, `send/route.ts:27-67` | Upload always creates `pending_review`; send is senior-only and requires `approved`. | Remove UI gates without touching backend may leave these routes rejecting non-senior actions. |
| Remove API | `app/api/documents/[id]/remove/route.ts:27-110` | Draft-only; rejects approved/reviewed/history docs; junior only own drafts. | Preserve existing behavior; not part of approval-gate removal. |
| Document read/edit | `app/api/documents/[id]/route.ts:45-203`; `app/api/documents/route.ts:23-82` | Read includes approval metadata; PATCH blocks approved/sent and junior non-creator. | UI cleanup must not silently change editability rules unless explicitly approved. |
| Discovery approval | `app/api/discovery/approve/route.ts:11-88`, `:172-257`; `app/api/discovery-meetings/[id]/route.ts:54-308` | Senior-only discovery approval; duplicate auto-create paths; generated revisions become `pending_review`. | Duplicate flows already diverge in messages/authorization; avoid adding a third path. |
| Create-from-meeting | `app/api/projects/create-from-meeting/route.ts:186-196` | AI discovery documents are created already `approved`; manually edited ones go through review. | Phase 2 idempotency must cover both automatic and manual creation paths. |
| Development gate | `lib/development-readiness.ts:40-155`; `app/api/projects/[id]/development/begin/route.ts:16-115`; `app/api/projects/[id]/readiness/route.ts:16-43` | Requires approved requirements/PRD/SRS, approved quotation/proposal, verified SLA, satisfied deposits/PO; begin is senior-only and 409 when locked. | UI copy must drop “senior approval”; backend gate remains unless separately authorized. |
| DB enforcement | `supabase/migrations/20261125100000_project_assignment_and_document_workflow.sql:97-147`; `20261125110000_scope_project_and_document_access.sql:101-217`; `20261125130000_sla_verification_and_development_gate.sql:13-142` | Triggers/RLS mirror approval and readiness rules. | No schema/policy changes allowed; Phase 1 is UI-only. |
| Document UI | `app/projects/[id]/tabs/DocumentsTab.tsx:290-302`, `:340`, `:459-466`, `:574-581`, `:629`, `:660`, `:693`, `:751-772`, `:809-848`, `:981`, `:1021`, `:1036`, `:1142-1180` | Status labels/tooltips mention senior review; generate/upload hidden for readonly; approve/reject shown only `isSenior && !readOnly && pending_review`; save/edit/submit/remove are state-gated. | This is the main Phase 1.3 surface. Do not break manual generation or Remove behavior. |
| Readiness UI | `components/DevelopmentReadinessPanel.tsx:135-202` | Shows `Development: Locked`, `SLA Awaiting Client Signature`, “Development is ready for senior approval.” Begin button senior-only/disabled. | Copy must be cleaned in Phase 1.2/1.3; backend gate still applies. |
| Home/admin shortcuts | `app/page.tsx:37-78`, `:97-136`; `app/admin/page.tsx:43-48`, `:187-188`, `:323-344`, `:363-364`, `:438-455`, `:472-525` | Shortcut sets and pending/readonly states are role-aware. | Keep testids (`user-filter-pending`, `pending-user-count`, `assign-role-button`, `assign-role-select`, `user-role-select`, `user-status-badge`) stable. |

## 0.3 Roles and seniority in UI

| Surface | File(s) | Current wording / behavior | Risk for later phases |
|---|---|---|---|
| Shell nav and labels | `components/PortalShell.tsx:57-70`, `:84-133`, `:160-168`, `:193-197`, `:238-242`, `:261-279`, `:308-344`, `:400-465`, `:506`, `:575-577` | `Senior Dev / PM`, `Junior Developer`, `Administrator`, `Client`; separate nav sets; pending/suspended full-screen gates; message badge hidden for admin/pending. | Phase 1.2 must preserve behavior while showing exactly one Admin and “Project Manager” for everyone else; developers show only their name. |
| Home | `app/page.tsx:40-78`, `:117-159` | Role-specific shortcuts; label at `:157-159`. | Update label and shortcut copy without changing access logic. |
| Dashboard | `app/dashboard/page.tsx:35-72`, `:112-113`, `:151-161` | Unread-message card and role labels. | Keep unread badge behavior; relabel only. |
| Admin | `app/admin/page.tsx:3-68`, `:81`, `:192-205`, `:207-267`, `:323-344`, `:398-455`, `:472-604` | Role/status filters, user table, role dropdown, pending/awaiting copy, last-admin/self guards. | File has **unresolved merge conflict markers** at `:85`, `:119`, `:123`, `:133`, `:146`, `:152`; must be resolved before Phase 1.2. Preserve pending-role UI. |
| Project workspace | `app/projects/[id]/ProjectWorkspace.tsx:53-54`, `:96`, `:205-253` | Admin readonly banner; developer query filters `senior_dev_pm`/`junior_developer`; option label at `:233`. | Developer dropdown should show name only; backend role query can stay. |
| Conversation | `app/messages/[threadId]/ConversationView.tsx:20-21`, `:217-345` | Reply composer senior/junior only; sender-role badges. | Phase 4 must reuse messaging; Phase 1.2 must clean sender badges. |
| Audit display | `lib/audit-display.ts:32-43`, `:63-96`, `:171-196`, `:288-411` | Human-readable role labels and activity text. | Audit history copy still needs a frontend label map. |
| Shared CSS | `app/globals.css:1382`, `:2991`, `:3364-3368`, `:4899-4949` | `.role-*`, `.role-badge`, pending row/status classes. | CSS class names can remain; rendered text must be clean. |
| Tests/fixtures | `tests/master-workflow.spec.ts`, `tests/portal-redesign.spec.ts`, `tests/payment-progress.spec.ts`, `screenshots/master-workflow/*`, `screenshots/portal-redesign/*` | Hardcoded junior/senior emails, labels, screenshot names. | Not UI copy, but existing assertions will need updating when labels change. |
| Frontend mapping target | New client-safe role-label map recommended | Labels are duplicated in 6+ places; `models/index.ts:3` and `PortalShell.tsx:14` have divergent role unions. | Introduce one frontend-only display map; do not import server-only `lib/authz.ts` into client components. |
| Git state | `.git/MERGE_MSG`; `git ls-files -u` | Active merge; `app/admin/page.tsx` and `app/login/page.tsx` are unmerged. Admin has live markers; login has no markers but is still unmerged in the index. | Clear merge state deliberately; do not drop pending-role assignment UI or login client-signout block. |

## 0.4 Notification system

| Item | File(s) | Current state | Risk for later phases |
|---|---|---|---|
| `notifications` table | `supabase/migrations/20261026120000_full_schema.sql:327-336`, `:379`, `:563-569` | Table + RLS exist; INSERT policy is `with check (true)`. | Unused broad INSERT policy would allow arbitrary recipients if exposed. Client-side toasts must not write to this table. |
| TS model | `models/index.ts:284-292` | `Notification` interface exists but is unused. | No runtime system to hook into. |
| Closest active signals | `components/PortalShell.tsx:308-344`, `:575-577`; `app/dashboard/page.tsx:35-72`, `:151-161`; `app/api/messages/route.ts:29-72`; `app/messages/page.tsx:43-63` | Unread client-message badge/card/API/filter. | Can be reused as an event source, but is not a general notification system. |
| Event sources for Phase 1.4 | `app/api/financials/route.ts`; `app/financials/FinancialRecords.tsx`; `app/api/messages/route.ts`, `app/api/messages/[threadId]/reply/route.ts`; `app/api/documents/[id]/approve/route.ts`; `lib/sla-verification.ts`; `components/DevelopmentReadinessPanel.tsx` | Payment, message, and SLA events exist in UI/API paths. | Implement toasts client-side only; polling/websocket choice must avoid new DB tables. |

## 0.5 Recording storage bucket config

| Item | File(s) | Current state | Risk for later phases |
|---|---|---|---|
| Provider/client | `lib/supabase.ts:1-6`; `lib/supabaseAdmin.ts:5-10` | Supabase Storage via `supabase-js`; env names only in `.env.local`. | No provider change allowed. |
| Recording bucket | `supabase/migrations/20261110200000_discovery_audio.sql:16-25` | `meeting-transcripts`, private, 50 MiB, MIME `audio/webm`, `audio/mp4`, `audio/mpeg`, `audio/wav`, `audio/ogg`. | Tight MIME list can reject FLAC/AAC and codec-suffixed types. |
| Second bucket | `supabase/migrations/20261117100000_discovery_media_bucket.sql:5-14`, `:35-39` | `discovery-media`, private, 100 MiB, broader media MIME; unused `projects.file_*` columns. | Do not switch buckets as a “config fix” without approval; it changes the persistence model. |
| Upload path | `components/AudioRecorder.tsx:129-149` | Direct browser upload to `${userId}/${Date.now()}-${fileName}`; `cacheControl: '3600'`, `upsert: true`; success notice only, failure swallowed. | `upsert: true` needs UPDATE permission; no UPDATE policy exists. |
| MIME handling | `components/AudioRecorder.tsx:22-46`, `:287-294` | Recorder candidates include `audio/webm;codecs=opus`; file input accepts FLAC/AAC; unknown type falls back to `application/octet-stream`. | Most likely config-only fix is MIME normalization/accept-list alignment. |
| Persistence link | `app/create-project/page.tsx:126-129`, `:166-173`; `app/api/projects/create-from-meeting/route.ts:41`, `:104-110`; `app/api/discovery-meetings/route.ts:79-102` | Audio metadata is sent to create-project, but create-from-meeting only uses `audio.fileName` in free text and never writes `storageRef`/duration/content type or a `discovery_meetings` row. | This is application logic, not pure config. If a durable ref is required, STOP and report unless stakeholder allows app-code change within Phase 1.1. |
| Playback | `components/AudioRecorder.tsx:151-159`, `:76-82`, `:229-240`, `:324-330` | Local blob URL only; revoked on clear/unmount. No signed/public URL retrieval. | Playback after refresh cannot pass without a persistence/retrieval change. STOP if Phase 1.1 verification requires it and only config is allowed. |
| Storage RLS | `supabase/migrations/20261119110000_restrict_administrator.sql:130-159`; `20261123140000_pending_role_assignment.sql:71-83` | Staff-only INSERT/SELECT/DELETE for both buckets; admins/clients denied; no UPDATE policy. | If upload failure is RLS-related, fixing it would be a policy change; forbidden by hard constraint. STOP and report. |
| CORS/expiry | No CORS config in repo; `supabase/config.toml:115-129`; `app/api/transcribe/route.ts:18-23` | CORS managed by Supabase; global 50 MiB limit; transcription route 25 MiB; no lifecycle expiry or signed URL generation found. | `cacheControl: '3600'` is cache metadata, not retention. Do not claim expiry behavior without evidence. |

### Invoice JSON schema

| Item | File(s) | Current state | Risk for later phases |
|---|---|---|---|
| Invoice input fields | `lib/document-generation.ts:125-136` | `invoice_number`, `line_items`, `tax_rate`, `due_date`, `payment_details`, `notes`. | These are form fields, not a JSON schema/contract. |
| Generic field transport | `lib/document-generation.ts:147-159`; `app/api/generate-document/route.ts:66-69` | `LineItem` = `description`, `quantity`, `unit_price`; `GenerationFields = Record<string, unknown>`; API accepts a generic `fields` object. | Loose typing means external JSON cannot be validated reliably. |
| Invoice renderer | `lib/document-generation.ts:554-579` | Builds Markdown invoice text. | Not structured output; PDF export is not a formatted invoice. |
| Test fixture | `tests/generation-readiness.spec.ts:112-124` | Uses `INV-0001` as a generated field value. | Not a schema source. |
| Missing contract | No `invoice_json`, `invoiceJson`, `invoiceData`, JSONB invoice column, or invoice API contract found in working tree/git history searched; `20261110100000_workflow_restructure.sql:31-43` stores plain text. | **The “existing invoice JSON schema” in the master prompt does not exist in this checkout.** | Phase 2.5 must document this gap and STOP if an external schema is required; no DB change is allowed. |

## 0.6 Search bars / combobox targets

| Surface | File(s) | Current behavior | Risk for later phases |
|---|---|---|---|
| Clients | `app/clients/page.tsx:37`, `:68-73`, `:94-102` | Client-side filter over name, code, contact, email, phone; plain text input. | Convert to combobox while preserving filter semantics. |
| Messages | `app/messages/page.tsx:23`, `:45-63`, `:100-110`, `:112-126` | `type="search"`; filters client/project/reference/latest message/sender; plus All/Unread/Read buttons. `data-testid="messages-search"` used by tests. | Keep testid and filter buttons stable. |
| Admin users | `app/admin/page.tsx:81`, `:192-205`, `:386-394` | Client-side filter over name, email, role label, status; plus status filter. | File currently unparseable due conflict markers. |
| Audit activity | `app/audit/page.tsx:155-165`; `app/api/admin/audit/route.ts:48-56`, `:119-129` | Free-text `q` search, server-side. | Combobox needs server-backed suggestions without new schema. |
| Audit user | `app/audit/page.tsx:166-232` | Free-text user name/email plus involvement/activity/record-type/date filters. | Same as above. |
| Financial filters | `app/financials/FinancialRecords.tsx:212-279` | Selects/inputs for client, project, status, date range; not a text search. | Decide whether “every search bar” includes these filters; safer to convert them too for consistency. |
| Shared styles | `app/globals.css:2395-2427`, `:3157-3177`, `:3679`, `:4063-4068`, `:4761-4771`, `:5013-5020` | Repeated `.portal-search-*` markup/styles; no shared component. | Create one reusable combobox component rather than five bespoke ones. |

## 0.7 Every place approval blocks a user action

1. **Pending/suspended account gates:** `components/PortalShell.tsx:261-279`, `:400-465` — full-screen route block until role assignment/activation.
2. **Admin pending-user workflow:** `app/admin/page.tsx:43-48`, `:187-188`, `:363-364`, `:438-455`, `:472-525` — pending filter, empty states, Assign Role action.
3. **Document `pending_review`:** `app/projects/[id]/tabs/DocumentsTab.tsx:290-302`, `:809-810`, `:846-848`, `:1155-1171`; tooltips `:629`, `:660`, `:693`, `:981`, `:1021`, `:1036` — approve/reject only for seniors; “still needs senior review”.
4. **Document generate/upload/edit/submit/remove:** `DocumentsTab.tsx:459-466`, `:751-772`, `:821-845`, `:1142-1180` — readonly/status/creator gates.
5. **Development lock:** `components/DevelopmentReadinessPanel.tsx:135-202`; `app/api/projects/[id]/development/begin/route.ts:16-115` — senior-only begin, disabled when readiness false.
6. **Discovery approval:** `app/api/discovery/approve/route.ts:11-88`; `app/api/discovery-meetings/[id]/route.ts:54-114` — senior-only approval before project creation.
7. **Admin safeguards:** `app/admin/page.tsx:207-267`; `app/api/admin/users/[id]/route.ts:127-147`, `:161-179` — self-modification and last-admin blocks.
8. **Messaging:** `app/messages/[threadId]/ConversationView.tsx:20-21`, `:217-315`; `lib/message-server.ts:10-11`, `:31-70` — reply composer limited to senior/junior; Phase 4 needs schema check.
9. **Client role restriction:** `app/login/page.tsx:51-63`; `app/clients/page.tsx:78-107`; `app/clients/[id]/ClientDetail.tsx:77-88`; `app/projects/[id]/tabs/ClientsTab.tsx:20`, `:159-166`; `app/financials/FinancialRecords.tsx:28`, `:42`, `:158-163`, `:319-327` — role-scoped read/edit surfaces.

## Phase 0 live smoke (headed, read-only)

- Command: direct `playwright-core` script with `chromium.launch({ headless: false, channel: 'chrome' })` against `http://localhost:3001`.
- Reason for direct script: `npx playwright test --list` fails because `@playwright/test` is not installed in this checkout’s `node_modules`; `playwright.config.mjs` also hardcodes `baseURL: http://localhost:3000`.
- Assertions:
  1. `PASS` — login page returns 200, title contains “Client Serving Portal”, body visible.
  2. `PASS` — home page returns 200, title contains “Client Serving Portal”, body visible.
  3. `PASS` — no fatal page errors during the read-only tour.
- Screenshots:
  - `/private/var/folders/dr/tvz1889d4j1g0n7md_fl40rr0000gp/T/opencode/phase0-evidence/01-login-page.png`
  - `/private/var/folders/dr/tvz1889d4j1g0n7md_fl40rr0000gp/T/opencode/phase0-evidence/02-home-page.png`
  - `/private/var/folders/dr/tvz1889d4j1g0n7md_fl40rr0000gp/T/opencode/phase0-evidence/03-no-page-errors.png`
- Non-fatal console errors observed: repeated `app/admin/page.tsx` merge-confirmation parse errors and one React hydration mismatch on `<body style>`. These do not fail the read-only smoke but must be resolved before Phase 1.2/1.6 acceptance.
- Baseline checks: `npx tsc --noEmit` fails only on the six admin conflict markers; `npx eslint .` reports `35 problems (18 errors, 17 warnings)`.

## Conflicts / decisions required before implementation

1. **Phase 1.3 — UI-only vs backend authority:** master prompt says remove UI approval gates and let anyone approve, but do not touch backend approval logic. Backend `approve/route.ts` is senior-only. Confirm whether acceptance should use an account the backend already permits, or authorize a backend change (which contradicts the deferred list).
2. **Phase 1.1 — config-only recording fix:** likely root causes include missing durable storage reference and no persistent playback retrieval, which are app-code changes, plus RLS/UPDATE policy constraints, which are forbidden. Confirm the allowed scope or STOP when a non-config cause is confirmed.
3. **Phase 3 — advisory checklist:** confirm the review checklist is advisory only and never blocking, consistent with Phase 1.3.
4. **Phase 4 — schema check:** verify existing messaging schema supports developer-initiated threads before coding; STOP if not.
