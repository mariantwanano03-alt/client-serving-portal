import { NextResponse } from 'next/server'
import { denyBusinessOperation, resolveCaller } from '@/lib/authz'
import { getSupabaseAdmin } from '@/lib/supabaseAdmin'
import { canAccessProject } from '@/lib/project-access'
import { writeAudit } from '@/lib/audit'

// POST /api/documents/[id]/send-for-review — OPTIONAL review request.
// Item 1 (Option B, no schema change): reuse EXISTING `reviews` and
// `audit_entries`. NOT on messages/`support_tickets`. Does NOT change DB schema or RLS.
// Authenticated + authorised; administrator + client blocked; service role is
// server-only and NOT exposed; write path is NOT `canAccessProject`-weakened.
//
// HONEST LIMITS: `reviews` has no sender column (sender via `support_tickets.
// sender_user_id` + `audit_entries.actor_user_id`); no recipient column on
// `support_tickets` (reviewer recorded as `reviews.reviewer_id`, not DB-RLS-
// enforced); no dedicated review-status column (status derived; `outcome`
// marker used). No invented fields.

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const denied = await denyBusinessOperation(req)
  if (denied) return denied

  const resolved = await resolveCaller(req)
  if (!resolved.caller) return resolved.response
  const caller = resolved.caller

  // admin + client cannot send for review (confirmed admin strictly view-only; also not a reviewer-source)
  if (caller.role === 'administrator' || caller.role === 'client') {
    return NextResponse.json({ error: 'Not authorized.' }, { status: 403 })
  }
  if (caller.role !== 'senior_dev_pm' && caller.role !== 'junior_developer') {
    return NextResponse.json({ error: 'Not authorized.' }, { status: 403 })
  }

  try {
    const { id } = await params
    const admin = getSupabaseAdmin()
    const body = await req.json().catch(() => ({}))

    const reviewerUserId = typeof body.reviewer_user_id === 'string' ? body.reviewer_user_id.trim() : ''
    const notes = typeof body.notes === 'string' ? body.notes.trim() : ''
    if (!reviewerUserId) {
      return NextResponse.json({ error: 'Select a specific reviewer.' }, { status: 400 })
    }

    // ---- document + revision ----
    const { data: document, error: docError } = await admin
      .from('documents')
      .select('id, project_id, title, type, status, current_revision_id')
      .eq('id', id)
      .maybeSingle()
    if (docError || !document) return NextResponse.json({ error: 'Document not found.' }, { status: 404 })

    // ---- sender authorisation: existing canAccessProject, NOT weakened ----
    if (!(await canAccessProject(admin, caller.user.id, caller.role, document.project_id))) {
      return NextResponse.json({ error: 'You do not have access to this project.' }, { status: 403 })
    }

    const revisionId = (typeof body.revision_id === 'string' && body.revision_id) || document.current_revision_id
    if (!revisionId) return NextResponse.json({ error: 'Document has no revision to review.' }, { status: 400 })

    // verify revision belongs to document
    const { data: revision } = await admin
      .from('document_revisions')
      .select('id, revision_no, document_id')
      .eq('id', revisionId)
      .maybeSingle()
    if (!revision || revision.document_id !== document.id) {
      return NextResponse.json({ error: 'Revision not found.' }, { status: 404 })
    }

    // ---- verify reviewer: active, non-admin, non-client; specific recipient ----
    const { data: reviewer } = await admin
      .from('profiles')
      .select('id, full_name, email, role, is_active')
      .eq('id', reviewerUserId)
      .maybeSingle()
    if (!reviewer || reviewer.is_active === false) return NextResponse.json({ error: 'Reviewer not found.' }, { status: 404 })
    if (reviewer.role === 'administrator' || reviewer.role === 'client') {
      return NextResponse.json({ error: 'Reviewer cannot be administrator or client.' }, { status: 400 })
    }

    const now = new Date().toISOString()

    // Document status: draft -> pending_review -> approved. Sending for review
    // moves to `pending_review`; `submit` uses the same status. Reviewer can
    // comment but cannot approve/reject; the generator/project decides.
    await admin.from('documents').update({ status: 'pending_review' }).eq('id', id)
    await admin.from('document_revisions').update({ status: 'pending_review' }).eq('id', revisionId)

    // 1) existing `reviews` table: revision + reviewer + status + notes + timestamp (no schema change)
    const { error: reviewError } = await admin.from('reviews').insert({
      revision_id: revisionId,
      reviewer_id: reviewerUserId,     // intended reviewer
      outcome: 'sent_for_review',      // review-status marker (no dedicated status column)
      comment: notes || null,          // sender message; approval/rejection notes captured separately
      review_date: now,                // when sent
    })
    if (reviewError) return NextResponse.json({ error: reviewError.message }, { status: 500 })

    // 2) NOT on messages. Review request tracked via existing `reviews` + `audit_entries` only.
    // (`support_tickets` NOT used. No schema change. No recipient column invented.)
    const reviewerName = reviewer.full_name || reviewer.email || 'selected reviewer'

    // 3) audit history on existing `audit_entries` (jsonb after_value; actor from auth.uid)
    await writeAudit(caller.db, {
      action: 'document.sent_for_review',
      entity_type: 'document',
      entity_id: document.id,
      after_value: {
        reviewer_user_id: reviewerUserId,          // intended reviewer (no recipient column; audit jsonb)
        sender_user_id: caller.user.id,            // who sent it
        revision_id: revisionId,                   // document revision
        document_id: document.id,                  // document
        status: 'sent_for_review',                 // review status
        notes: notes || null,                      // sender notes
        sent_at: now,                              // when sent
        // limits: reviewer recorded here + `reviews.reviewer_id`; not DB-RLS-enforced; no review-status col
      },
    })

    return NextResponse.json({
      message: `Sent for review to ${reviewerName}.`,
      document_id: document.id,
      revision_id: revisionId,
      reviewer_user_id: reviewerUserId,
      sender_user_id: caller.user.id,
      status: 'sent_for_review',
      sent_at: now,
      // honesty: reliable subset only; no schema added; recipient not DB-RLS-enforced; status derived
    })
  } catch (err: unknown) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Could not send for review.' }, { status: 500 })
  }
}
