import { NextResponse } from 'next/server'
import { requireRole, resolveCaller } from '@/lib/authz'
import { getSupabaseAdmin } from '@/lib/supabaseAdmin'

export const dynamic = 'force-dynamic'

// GET /api/reviews — documents sent for review TO the current caller.
// Returns only review rows where reviewer_id == caller. Does NOT grant project
// access, does NOT return project data, and does NOT list other reviewers.
export async function GET(req: Request) {
  const denied = await requireRole(
    req,
    ['senior_dev_pm', 'junior_developer'],
    'You do not have permission to view reviews.'
  )
  if (denied) return denied

  const resolved = await resolveCaller(req)
  if (resolved.response || !resolved.caller) return resolved.response

  try {
    const caller = resolved.caller
    const admin = getSupabaseAdmin()

    const { data: reviews } = await admin
      .from('reviews')
      .select('id, revision_id, reviewer_id, outcome, comment, review_date')
      .eq('reviewer_id', caller.user.id)
      .eq('outcome', 'sent_for_review')
      .order('review_date', { ascending: false })

    const reviewRows = reviews || []
    if (reviewRows.length === 0) {
      return NextResponse.json({ data: [] }, { headers: { 'Cache-Control': 'no-store' } })
    }

    const revisionIds = reviewRows.map((r) => r.revision_id).filter(Boolean)
    const { data: sentRevisions } = await admin
      .from('document_revisions')
      .select('id, document_id')
      .in('id', revisionIds)

    const docIds = Array.from(new Set((sentRevisions || []).map((r) => r.document_id)))
    const { data: documents } = await admin
      .from('documents')
      .select('id, title, type, status, current_revision_id')
      .in('id', docIds)

    // include ALL revisions (original sent + saved edits) so current content shows
    const { data: revisionRows } = await admin
      .from('document_revisions')
      .select('id, document_id, revision_no, created_by, content, status')
      .in('document_id', docIds)
    const revisions = revisionRows || []

    const senderIds = (revisions || [])
      .map((r) => r.created_by)
      .filter((v): v is string => Boolean(v))
    const { data: profiles } = senderIds.length
      ? await admin.from('profiles').select('id, full_name, email').in('id', senderIds)
      : { data: [] as { id: string; full_name: string | null; email: string | null }[] }

    const revisionFor = (revisionId: string) => (revisions || []).find((r) => r.id === revisionId) || null
    const docFor = (documentId: string) => (documents || []).find((d) => d.id === documentId) || null
    const currentRevisionFor = (documentId: string | null) => {
      const doc = documentId ? docFor(documentId) : null
      return (doc?.current_revision_id ? (revisions || []).find((r) => r.id === doc.current_revision_id) : null) || null
    }
    const senderFor = (userId?: string | null) =>
      profiles?.find((p) => p.id === userId)?.full_name ||
      profiles?.find((p) => p.id === userId)?.email ||
      'Unknown'

    const data = reviewRows.map((r) => {
      const revision = revisionFor(r.revision_id)
      const doc = revision ? docFor(revision.document_id) : null
      return {
        id: r.id,
        // document-only; NOT a project-access grant
        document_id: revision?.document_id ?? null,
        document_title: doc?.title ?? 'Untitled document',
        document_type: doc?.type ?? null,
        document_status: doc?.status ?? null,
        revision_id: r.revision_id,
        revision_no: revision?.revision_no ?? null,
        revision_status: revision?.status ?? null,
        // show current saved revision content; keep reviews.revision_id original
        revision_content: currentRevisionFor(revision?.document_id ?? null)?.content ?? revision?.content ?? '',
        sender_user_id: revision?.created_by ?? null,
        sender_name: senderFor(revision?.created_by),
        reviewer_id: r.reviewer_id,
        outcome: r.outcome,
        comment: r.comment,
        review_date: r.review_date,
        // no `project` object, no project access
      }
    })

    return NextResponse.json({ data }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Could not load reviews.' },
      { status: 500 }
    )
  }
}
