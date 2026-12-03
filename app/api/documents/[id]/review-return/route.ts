import { NextResponse } from 'next/server'
import { denyBusinessOperation, resolveCaller } from '@/lib/authz'
import { canReviewDocument } from '@/lib/project-access'
import { getSupabaseAdmin } from '@/lib/supabaseAdmin'
import { writeAudit } from '@/lib/audit'

// POST /api/documents/[id]/review-return
// A reviewer who was sent this document may edit it, comment, and send it back.
// Does NOT grant project access; uses existing `reviews`; no schema change.
export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const denied = await denyBusinessOperation(req)
  if (denied) return denied

  const resolved = await resolveCaller(req)
  if (!resolved.caller) return resolved.response
  const caller = resolved.caller

  try {
    const { id } = await params
    const admin = getSupabaseAdmin()
    const body = await req.json().catch(() => ({}))

    const comment = typeof body.comment === 'string' ? body.comment.trim() : ''
    const revisionId = typeof body.revision_id === 'string' ? body.revision_id : null

    if (!(await canReviewDocument(admin, caller.user.id, id))) {
      return NextResponse.json({ error: 'You can only return a document that was sent to you for review.' }, { status: 403 })
    }

    const { data: document } = await admin
      .from('documents')
      .select('id, title, type, status, current_revision_id, project_id')
      .eq('id', id)
      .maybeSingle()
    if (!document) return NextResponse.json({ error: 'Document not found.' }, { status: 404 })

    const effectiveRevisionId = document.current_revision_id || revisionId
    if (!effectiveRevisionId) return NextResponse.json({ error: 'Document has no revision to return.' }, { status: 400 })

    const { data: revision } = await admin
      .from('document_revisions')
      .select('id, document_id')
      .eq('id', effectiveRevisionId)
      .maybeSingle()
    if (!revision || revision.document_id !== id) {
      return NextResponse.json({ error: 'Revision not found.' }, { status: 404 })
    }

    const now = new Date().toISOString()

    await admin.from('documents').update({ status: 'pending_review' }).eq('id', id)

    const { error: reviewError } = await admin.from('reviews').insert({
      revision_id: effectiveRevisionId,
      reviewer_id: caller.user.id,
      outcome: 'returned_for_changes',
      comment: comment || null,
      review_date: now,
    })
    if (reviewError) return NextResponse.json({ error: reviewError.message }, { status: 500 })

    await writeAudit(caller.db, {
      action: 'document.review_returned',
      entity_type: 'document',
      entity_id: id,
      after_value: {
        reviewer_user_id: caller.user.id,
        revision_id: effectiveRevisionId,
        comment: comment || null,
        returned_at: now,
        // no schema; reviewer must have been sent this document
      },
    })

    return NextResponse.json({
      message: 'Returned for changes.',
      document_id: id,
      revision_id: effectiveRevisionId,
      reviewer_user_id: caller.user.id,
      status: 'returned_for_changes',
      returned_at: now,
    })
  } catch (err: unknown) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Could not return document.' }, { status: 500 })
  }
}
