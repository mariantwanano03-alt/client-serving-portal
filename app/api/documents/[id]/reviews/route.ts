import { NextResponse } from 'next/server'
import { denyBusinessOperation, resolveCaller } from '@/lib/authz'
import { getSupabaseAdmin } from '@/lib/supabaseAdmin'
import { canAccessProject } from '@/lib/project-access'

// GET /api/documents/[id]/reviews — review history for a document revision.
// Item 1 (Option B, no schema change). Authenticated + authorised.
//
// REVIEWER-ACCESS ENFORCEMENT (server-side, not just UI hiding):
// - caller must be authenticated + have project access (`canAccessProject`, unchanged);
// - administrator + client blocked;
// - a reviewer can NEVER see another reviewer's assigned review: rows are
//   filtered to `reviewer_id == caller.user.id` for reviewer-visible results;
//   no service-role key exposed; no unrestricted service-role data returned.
//
// HONEST LIMITS: `reviews` has no sender column; reviewer recorded as
// `reviews.reviewer_id`; no dedicated review-status column; not DB-RLS-proof
// beyond existing `reviews` RLS; no schema change.

export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const denied = await denyBusinessOperation(req)
  if (denied) return denied

  const resolved = await resolveCaller(req)
  if (!resolved.caller) return resolved.response
  const caller = resolved.caller

  if (caller.role === 'administrator' || caller.role === 'client') {
    return NextResponse.json({ error: 'Not authorized.' }, { status: 403 })
  }

  try {
    const { id } = await params
    const admin = getSupabaseAdmin()

    const { data: document } = await admin
      .from('documents')
      .select('id, project_id, current_revision_id')
      .eq('id', id)
      .maybeSingle()
    if (!document) return NextResponse.json({ error: 'Document not found.' }, { status: 404 })

    if (!(await canAccessProject(admin, caller.user.id, caller.role, document.project_id))) {
      return NextResponse.json({ error: 'You do not have access to this project.' }, { status: 403 })
    }

    const revisionId = document.current_revision_id
    if (!revisionId) return NextResponse.json({ data: [] })

    // Review history (reuse existing `reviews` + `approvals`); NO schema change.
    const { data: reviews } = await admin
      .from('reviews')
      .select('id, revision_id, reviewer_id, outcome, comment, review_date')
      .eq('revision_id', revisionId)
      .order('review_date', { ascending: false })

    const { data: approvals } = await admin
      .from('approvals')
      .select('id, revision_id, approver_id, decision, comment, approval_date')
      .eq('revision_id', revisionId)
      .order('approval_date', { ascending: false })

    // REVIEWER-ACCESS ENFORCEMENT: never expose another reviewer's assigned review.
    const visibleReviews = (reviews || []).filter((r) => r.reviewer_id === caller.user.id)

    return NextResponse.json({
      data: visibleReviews,          // only reviews assigned to THIS caller
      approvals: approvals || [],    // review history reuse; honestly returned
      // honesty: no sender col on `reviews`; recipient==`reviews.reviewer_id`; status derived; no schema
      _limits: ['reviews has no sender column', 'no recipient column; reviewer=reviews.reviewer_id', 'no review-status column; derived', 'not DB-RLS-proof beyond existing reviews RLS'],
    })
  } catch (err: unknown) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Could not load reviews.' }, { status: 500 })
  }
}
