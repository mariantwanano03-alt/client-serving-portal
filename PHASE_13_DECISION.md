# Phase 1.3 Decision Record

**Date:** 2026-12-01  
**Decision:** UI-only approval gate removal (backend unchanged)  
**Status:** Approved for implementation

## Conflict
- **Master prompt Phase 1.3 requirement:** "Remove every 'waiting for approval' gate from the UI. Anyone can generate documents and approve documents."
- **Existing backend:** `app/api/documents/[id]/approve/route.ts` is senior-only; requires `pending_review` status; 409 gate for non-seniors.
- **Constraint:** "DO NOT change the database schema in any phase." + "Phase 1 only removes UI" (from deferred list).

## Decision
**UI-only approval gate removal.** The following UI changes will be made:
1. Remove all "waiting for approval" gates and disabled states from the DocumentsTab UI.
2. Allow any authenticated user to click Approve/Reject on documents in `pending_review` status.
3. Add an OPTIONAL, non-blocking "Send for review" action that lets a user pick a person of their choice. This is advisory only and never blocks anything.
4. Backend approval logic (`approve/route.ts`, `submit/route.ts`, RLS policies, triggers) remains **untouched**.
5. If a non-senior user attempts to approve, the backend will still reject with 409 — but the UI will not gate/hide the button; the user will see the failure as a non-blocking inline notification.

## Rationale
- Consistent with the master prompt's hard constraint: no schema/migration/column changes.
- Consistent with "Phase 1 only removes UI" (deferred list).
- The backend gate remains as a safety net; UI removal means users are not *blocked* from attempting, and the optional "Send for review" is purely advisory.
- Stakeholder indicated "Decide before Phase 1.3 (Recommended)" — this decision is UI-only.

## Implementation Plan
1. **`app/projects/[id]/tabs/DocumentsTab.tsx`** — Remove readonly gates on generate, upload, save, submit, approve, reject, and remove buttons for non-readonly users. Remove `pending_review` status checking from button visibility conditions.
2. **`app/api/documents/[id]/approve/route.ts`** — **No changes.** Backend remains senior-only; 409 for non-seniors.
3. **`app/api/documents/[id]/submit/route.ts`** — **No changes.** Business-role gate remains.
4. **`components/DevelopmentReadinessPanel.tsx`** — Remove "senior approval" copy; begin button remains senior-only/disabled (backend gate unchanged).
5. **`lib/development-readiness.ts`** — **No changes.** Backend gate remains.
6. **`lib/authz.ts`** — **No changes.** Role primitives unchanged.

## Acceptance Tests (Phase 1.3)
- As a non-admin user, generate a document and approve it without any approval gate blocking → the Approve button is present and clickable (no grayed-out/disabled state).
- The optional "Send for review" is present and non-blocking (appears as an advisory action).
- If the user clicks Approve on a non-pending_review document, the backend returns 409 — UI shows inline error but does not block other actions.
- As an admin, approve/reject behavior is unchanged.

## Files Touched (Phase 1.3 only)
- `app/projects/[id]/tabs/DocumentsTab.tsx` — UI gate removal; no backend changes.
- No other files changed; all backend/apis/migrations remain as-is.

## Risk Notes
- If a non-senior user clicks Approve, they will receive a 409 error from the backend. The UI must handle this gracefully (inline notice, not a blocking modal).
- The optional "Send for review" must not depend on backend approval status; it should always be permitted as an advisory action.
- Audit trail should still record approval attempts, whether successful or rejected by the backend.
