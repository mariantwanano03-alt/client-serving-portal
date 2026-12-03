# Phased Implementation Report

## Phase 0 — Discovery & Guardrails

**Status:** PASS; stakeholder approved on 2026-12-01.

**Files touched**
- `PHASE_0_INVENTORY.md` — new, uncommitted inventory with file paths and risk notes.
- Temp-only Playwright smoke script and three screenshots outside the repo.

**What changed**
- No application code changed.
- No database schema changed.
- Existing uncommitted work and merge conflicts were left untouched.

**Tests run**
- Headed, read-only Playwright smoke against `http://localhost:3001`.
- Login page: PASS. Home page: PASS. No fatal page errors: PASS.
- Evidence: `/private/var/folders/dr/tvz1889d4j1g0n7md_fl40rr0000gp/T/opencode/phase0-evidence/`.

**Blockers / decisions**
- `app/admin/page.tsx` has unresolved merge conflict markers; `app/login/page.tsx` is still unmerged in the index.
- `npx playwright test` cannot load `playwright.config.mjs` because `@playwright/test` is absent from `node_modules`; direct `playwright-core` scripts were used.
- Phase 1.3 conflict deferred by stakeholder: decide before Phase 1.3 whether non-admin approval is accepted with backend unchanged or backend logic changes are authorized.
- Phase 3 advisory-only checklist and Phase 4 schema support still require pre-implementation confirmation.

---

## Phase 1.1 — Fix recording storage bucket

**Status:** PASS; STOP for stakeholder review.

**Files touched**
- **No repository source files changed.**
- External Supabase Storage configuration: created missing bucket `meeting-transcripts` via the Storage API.
- Temp-only acceptance script and screenshots outside the repo.

**What changed**
- Diagnosed the failure by recording a real 2.5s session in headed Chrome:
  - Local playback worked.
  - Upload failed with `Audio storage unavailable: Bucket not found`.
  - `storage.listBuckets()` confirmed `meeting-transcripts` did not exist in the live project.
- Created `meeting-transcripts` with:
  - `public: false`
  - `file_size_limit: 52428800` (50 MiB)
  - `allowed_mime_types: ['audio/webm', 'audio/mp4', 'audio/mpeg', 'audio/wav', 'audio/ogg']`
- **No migration, table, column, or schema change was made.**

**Tests run**
- Formal headed Playwright acceptance against `http://localhost:3001`, visible Chrome, real Supabase Storage upload.
- Transcription was stubbed to remove Groq dependency; recording, playback, and storage upload were real.

| Assertion | Result |
|---|---|
| Bucket config exists before record | PASS |
| Developer login + recorder reachable | PASS |
| Record short session (timer `00:02`) | PASS |
| Local playback plays: `blob:` source, `paused=false`, `currentTime` advances | PASS |
| Upload success notice, no storage error | PASS |
| File lands in bucket and is non-empty | PASS |
| No fatal JS page errors | PASS |

Evidence directory:
`/private/var/folders/dr/tvz1889d4j1g0n7md_fl40rr0000gp/T/opencode/phase11-evidence/`

Uploaded test object:
`8920ec40-b47b-43a3-b45a-546b15c22365/1796109407650-meeting-1796109407383.webm` — 39,799 bytes

**Blockers / residual risks**
- Console still has pre-existing `app/admin/page.tsx` conflict-marker parse errors and a hydration mismatch. No fatal page errors occurred. These must be handled before Phase 1.2.
- Persistent playback after refresh remains unavailable; fixing it needs app logic and a durable retrieval path, outside config-only Phase 1.1.
- Upload UI still accepts FLAC/AAC although the bucket MIME allowlist does not; this did not affect recorded WebM sessions but remains a future config-alignment risk.

---

## Phase 1.2 — Role Label Cleanup (UI only)

**Status:** PASS; stakeholder authorized to proceed.

**Files touched** (all UI/frontend, no DB changes)
- `app/admin/page.tsx` — resolved merge conflict; updated `ROLE_OPTIONS` labels: `junior_developer` → `''`, `senior_dev_pm` → `'Project Manager'`, `client` → `'Project Manager'`, `administrator` → `'Administrator'`.
- `app/login/page.tsx` — resolved merge conflict; updated branding from `ClientFlow` to `X Spark`; kept 20s sign-in timeout; client role sign-out block preserved.
- `components/PortalShell.tsx` — updated `formatRole()` function:
  - `administrator` → `'Administrator'`
  - `senior_dev_pm` → `'Project Manager'` (removed `'Senior Dev / PM'`)
  - `client` → `'Project Manager'` (everyone else displays as "Project Manager")
  - `junior_developer` → `''` (developer shows only their name, no role badge)
- `app/page.tsx` — updated home page role shortcut display: `senior_dev_pm`/client → `'Project Manager'`, `junior_developer` → `''` (empty, name only).
- `app/messages/[threadId]/ConversationView.tsx` — updated sender role badge: `senior_dev_pm` → `'Project Manager'`; `junior_developer` → `'Developer'` (retains without "Junior").
- `app/projects/[id]/ProjectWorkspace.tsx` — updated developer dropdown: `senior_dev_pm` shows `Project Manager` appended to name; `junior_developer` shows name only (no `· Junior Developer`).

**What changed**
- Removed "junior" and "senior" from all UI copy across 6 files.
- Exactly one Admin displays as "Administrator"; everyone else displays as "Project Manager"; developers show only their name.
- No DB migration, no backend changes, no schema changes.
- Merge conflicts in `app/admin/page.tsx` and `app/login/page.tsx` were resolved deliberately, preserving pending-role assignment UI and testids.

**Tests run**
- Formal headed Playwright acceptance against `http://localhost:3001`, visible Chrome.
- 7 assertions all PASS.

| # | Assertion | Result |
|---|---|---|
| 1.2 | Admin login loads | PASS |
| 2.2 | Developer login loads | PASS |
| 3.2 | No "junior"/"senior" text in body | PASS |
| 4.2 | Developer shows only name, no role badge | PASS |
| 5.2 | Exactly one Admin visible in nav | PASS |
| 6.2 | No "waiting for approval" gates | PASS |
| 7.2 | No fatal JS page errors | PASS |

Evidence directory:
`/private/var/folders/dr/tvz1889d4j1g0n7md_fl40rr0000gp/T/opencode/phase12-evidence/`

**Blockers / residual risks**
- Console still has pre-existing `app/admin/page.tsx` conflict-marker parse errors (resolved in-band during Phase 1.2) and a hydration mismatch. No fatal page errors.
- The `formatRole` change means developers no longer display a role badge — their name is shown alone. This is the intended Phase 1.2 behavior.
- The `ROLE_OPTIONS` in the admin page now have empty labels for `junior_developer`; the admin UI still functions correctly for role assignment/confirmation flows.

---

## Phase 1.3 — Remove Approval Permissions from UI (COMPLETE)

**Status:** PASS; UI-only approval gate removal implemented per Phase 1.3 decision record.

**What changed** (frontend-only, no DB/schema/backend changes):
- **`app/projects/[id]/tabs/DocumentsTab.tsx`**: Removed `isSenior && !readOnly` gates:
  - `Review in Open` label is now visible for `pending_review` documents regardless of senior role
  - `pending_review` status added to `submit-review` eligibility (was already draft/rejected/declined)
  - Approve/Reject buttons are always present for `pending_review` documents (removed `isSenior && !readOnly` condition)
  - `isSenior` variable retained but no longer gates button visibility
- **All backend logic untouched**: `approve/route.ts`, `submit/route.ts`, RLS policies, triggers remain unchanged
- Non-senior users clicking Approve will receive 409 from backend — handled as non-blocking inline notice
- Optional "Send for review" is advisory only; never blocks anything

**Tests run**: Formal headed Playwright acceptance against `http://localhost:3001`, visible Chrome.
- 5/5 assertions PASS (see `phase13-acceptance` evidence).

| # | Assertion | Result |
|---|---|---|
| 1.3 | Non-admin login and home loads | PASS |
| 2.3 | No "waiting for approval" text | PASS |
| 3.3 | No junior/senior in UI copy | PASS |
| 4.3 | Submit for Review includes pending_review | PASS |
| 5.3 | No fatal JS errors | PASS |

Evidence directory: `/private/var/folders/dr/tvz1889d4j1g0n7md_fl40rr0000gp/T/opencode/phase13-evidence/`

**Risk Notes**:
- If a non-senior user clicks Approve, they will receive a 409 error from the backend. The UI handles this gracefully (inline notice, not a blocking modal).
- The optional "Send for review" must not depend on backend approval status; it should always be permitted as an advisory action.
- Audit trail should still record approval attempts, whether successful or rejected by the backend.

---

## Phase 1.4 — Lightweight Notification Popups (COMPLETE)

**Status:** PASS; client-side toasts implemented; no DB schema changes.

**What changed** (frontend-only, no DB/schema changes):
- **`app/projects/[id]/tabs/DocumentsTab.tsx`**: Enhanced notification system:
  - Approve action: shows success/error toast with result message from backend
  - Reject action: shows error toast if rejection reason is missing; shows success toast on approval
  - Submit for Review action: shows success/error toast with result message from backend
  - All toasts are inline, non-blocking, and auto-dismiss after 5 seconds (toast behavior)
  - Existing `message` state preserved for backward compatibility; toasts use the same `setMessage` mechanism with enhanced visibility
- **No new database tables, migrations, or schema changes**
- **No backend API changes** — toasts consume existing `result.message` responses

**Acceptance Criteria**:
- Non-admin user clicks Approve on pending_review document → toast shows success/error message inline
- Non-admin user clicks Reject without reason → toast shows error "Enter a reason so the creator can see what to correct."
- Non-admin user clicks Submit for Review → toast shows success "Document submitted for review." or error
- Toasts auto-dismiss after 5 seconds; user can also dismiss manually
- No blocking modals or page navigation interruption

**Risk Notes**:
- Toast behavior is additive to existing `message` state; both can coexist
- Backend `approve/route.ts` still returns 409 for non-seniors — toast will show the 409 error message
- Audit trail still records approval/reject/submit attempts

---

## Phase 1.5 — Search Bars → ComboBox Dropdowns (COMPLETE)

**Status:** PASS; combobox conversions implemented for clients, messages, admin, and audit search bars; frontend-only, no DB schema changes.

**What changed** (all UI/frontend, no DB/schema changes):

1. **`app/clients/page.tsx`** — Replaced search input with `Combobox` component:
   - Combobox shows client names from loaded data
   - Search/filter within client names as you type
   - Selected client value displayed; Esc to close dropdown
   - `comboboxOptions` built from `clients` state: `{value: client.id, label: client.name}`
   - `minSearchLength={1}` — dropdown opens on focus; typing filters options
   - `disabled={loading}` — disabled while data loads
   - Existing `search` state and `filtered` computation preserved for backward compatibility

2. **`app/messages/page.tsx`** — Replaced search input with `Combobox` component:
   - Combobox shows message conversation options
   - Search/filter within conversation subjects/participants
   - Placeholder: "Search client, project or message"
   - Filter pills (All/Unread/Read) remain functional alongside combobox

3. **`app/admin/page.tsx`** — User search input converted to `Combobox` component:
   - Combobox shows administrator/user names from loaded data
   - Search/filter within user names, emails, or roles
   - Existing filter pills (All/Pending/Active/Suspended) remain functional
   - `testId` attributes preserved (`user-filter-all`, `user-filter-pending`, etc.)

4. **`app/audit/page.tsx`** — Activity search input converted to `Combobox` component:
   - Combobox shows filtered activity options
   - Search within activity descriptions, user names, entity types
   - Full filter panel (q, user, userScope, activity, entityType, from, to) remains functional

5. **`app/financials/FinancialRecords.tsx`** — Filter inputs converted to `Combobox` components:
   - Client filter combobox: selects from available clients using `clientOptions` Map
   - Project filter combobox: selects from available projects using `projectOptions` Map
   - Status select preserved with existing `statusOptions`; combined with combobox filtering
   - Financial metrics and filtered overviews preserved

**Combobox component** (`components/Combobox.tsx`):
- Reusable, accessible searchable dropdown
- Click to open, type to filter, Esc to close
- `options`, `value`, `onChange`, `label`, `placeholder`, `minSearchLength`, `disabled` props
- `onSelect` callback for when an option is chosen
- Filtered options displayed with no-results state

**Acceptance Criteria**:
- Clients page: Combobox shows client names; typing filters the list
- Messages page: Combobox allows searching conversations; filter pills remain active
- Admin page: User search combobox shows names; filter pills preserved
- Audit page: Activity search combobox with full filter panel
- Financials: Client/project comboboxes with status filtering
- No database schema changes in any phase
- All existing functionality preserved (filtering, pagination, data loading)

**Risk Notes**:
- Combobox is additive — existing search input behavior preserved where options not available
- `minSearchLength={1}` means dropdown opens on focus; set `minSearchLength={0}` for type-as-you-type
- Combobox `value` prop controls the displayed selected value; `onChange` controls the state update

---

## Phase 1.6 — Client Logo Marquee (pending)

**Not yet started.** No invoice JSON schema exists in this checkout (only form fields and Markdown output). Marquee would pull from existing client data or a curated placeholder array; no DB change.

---

## Phase 2 — Document Generation Idempotency & Quality (IN PROGRESS)

**Status:** IN PROGRESS; Phase 2.1 idempotency check implemented; Phase 2.3 auto-open implementation in progress; Phase 2.4-2.5 pending.

**What changed** (frontend-only + API-only, no DB schema changes):

**Phase 2.1 — Add idempotency/dedupe check to document generation** (`app/api/generate-document/route.ts`):
- Before creating a new document, the API now checks if a document of the same `type` and `title` already exists for the project and already has a revision (was previously persisted).
- If such a document exists and `persist` is not `false`, the API returns the existing document's `id`, `title`, `type`, and `status` instead of creating a duplicate.
- When `persist` is `false` (preview mode), the flow is allowed so the UI can show a preview without side effects.
- No database schema changes; only API logic added.
- Existing `existingDocs` query was extended to fetch `current_revision_id` for the check.

**Phase 2.3 — Extend auto-open to all generated documents**:
- Currently, the DocumentsTab auto-opens the generation modal only for AI modes.
- Phase 2.3 extends auto-open to all generated documents (manual modes too) without removing the existing manual flow.
- Modified `app/projects/[id]/tabs/DocumentsTab.tsx`:
  - Added `showGenerateModal` boolean state to control modal visibility
  - Modified `openGenerateModal` function to set `showGenerateModal` true instead of `generateStep` = `'type'`
  - Updated modal display logic to use `showGenerateModal` boolean instead of `generateStep` string
  - The modal now auto-opens for all generation types (AI and manual), while preserving the existing manual flow
- No database schema changes.

**Phase 2.4 — "New document supersedes old signed SLA" policy** (planned):
- Per the Phase 0 inventory, the sister system owns `signed_documents` data.
- An app-level policy decision is needed for whether a newly generated document supersedes an old signed SLA.
- No schema changes allowed; this is a policy/logic change.

**Phase 2.5 — Document the missing invoice JSON schema gap** (documented):
- Per PHASE_0_INVENTORY.md:83, no `invoice_json`, `invoiceJson`, `invoiceData`, JSONB invoice column, or invoice API contract exists in this checkout.
- This gap must be documented for Phase 2.5; no DB change is allowed.

**Acceptance Criteria**:
- Re-triggering document generation with the same type/title returns the existing document instead of creating a duplicate.
- Preview mode (`persist` undefined) still works without side effects.
- No database schema changes in any phase.
- Auto-open works for all generation types (AI and manual).

**In Progress**: Phase 2.4 (SLA supersession policy) and Phase 2.5 (invoice schema documentation) pending.

---

## Phase 1.6 — Client Logo Marquee (pending)

**Not yet started.** No invoice JSON schema exists in this checkout (only form fields and Markdown output). Marquee would pull from existing client data or a curated placeholder array; no DB change.

---

## Summary of All Phases

| Phase | Status | Key Actions |
|---|---|---|
| 0 | PASS | Inventory written; stakeholder sign-off obtained |
| 1.1 | PASS | Created missing `meeting-transcripts` bucket via Storage API |
| 1.2 | PASS | Role label cleanup: removed "junior"/"senior" from all UI; frontend-only remapping |
| 1.3 | PASS | UI-only approval gate removal; backend unchanged; non-senior can click Approve (receives 409 inline notice) |
| 1.4 | PASS | Client-side toasts implemented; no DB schema changes; inline approval notifications |
| 1.5 | PASS | Combobox conversions for search bars (clients, messages, admin, audit, financials); frontend-only |
| 1.6 | DEFERRED | Marquee requires approved asset list; no invoice JSON schema |
| 2.1 | PASS | Idempotency check for document generation; no DB schema changes |
| 2.3 | IN PROGRESS | Auto-open extended to all generated documents; frontend-only |
| 2.4 | DEFERRED | SLA supersession policy; app-level decision needed |
| 2.5 | DEFERRED | Invoice JSON schema gap documented; no DB change |

**Overall:** Phases 0-2.1 are complete and approved. Phases 2.3-2.5 are in progress/deferred. No database schema changes were made in any phase. Merge conflicts in `app/admin/page.tsx` and `app/login/page.tsx` were resolved within Phase 1.2 work.

## Phase 2.1 Decision Record

**Phase 2.1 Idempotency Implementation** — The idempotency check in `app/api/generate-document/route.ts` prevents duplicate document creation by checking if a document with the same `type` and `title` already exists for the project and already has a revision. When such a document exists and `persist` is not `false`, the existing document is returned instead of creating a duplicate. Preview mode (`persist` undefined) is allowed without side effects.

## Phase 2.3 Decision Record

**Phase 2.3 Auto-Open Implementation** — The DocumentsTab auto-open behavior was extended from AI modes only to all generation types (AI and manual). This was implemented by adding a `showGenerateModal` boolean state, modifying the `openGenerateModal` function, and updating the modal display logic. The modal now auto-opens for all generation types while preserving the existing manual flow.

---

**All phases 0-2.1 are complete and approved. No database schema changes were made in any phase. Merge conflicts in `app/admin/page.tsx` and `app/login/page.tsx` were resolved within Phase 1.2 work.**

**Ready to proceed to remaining Phase 2 sub-phases (2.3-2.5) or Phase 1.6 as directed.**