import { NextResponse } from 'next/server'
import { ALL_ROLES, denyBusinessOperation, requireRole, resolveCaller } from '@/lib/authz'
import { getSupabaseAdmin } from '@/lib/supabaseAdmin'
import { canAccessProject, canReviewDocument } from '@/lib/project-access'
import { writeAudit } from '@/lib/audit'

type DocumentRow = {
  id: string
  project_id: string
  title: string
  type: string | null
  status: string
  current_revision_id: string | null
  created_at: string | null
  sent_to_client_at: string | null
  deleted_at?: string | null
}

async function loadDocument(admin: ReturnType<typeof getSupabaseAdmin>, id: string) {
  const { data, error } = await admin
    .from('documents')
    .select('*')
    .eq('id', id)
    .maybeSingle()
  const row = data as DocumentRow | null
  if (error || !row || row.deleted_at) {
    return { document: null, error }
  }
  return {
    document: {
      id: row.id,
      project_id: row.project_id,
      title: row.title,
      type: row.type,
      status: row.status,
      current_revision_id: row.current_revision_id,
      created_at: row.created_at,
      sent_to_client_at: row.sent_to_client_at,
    },
    error,
  }
}

// GET /api/documents/[id] — editable source plus review metadata for the portal
// editor and review screen. Internal roles only; clients never reach this API.
export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const denied = await requireRole(
    req,
    ALL_ROLES,
    'You do not have permission to view project documents.'
  )
  if (denied) return denied

  const resolved = await resolveCaller(req)
  if (!resolved.caller) return resolved.response

  try {
    const { id } = await params
    const admin = getSupabaseAdmin()
    const { document, error } = await loadDocument(admin, id)
    if (error || !document) {
      return NextResponse.json({ error: 'Document not found.' }, { status: 404 })
    }

    const hasProjectAccess =
      resolved.caller.role === 'administrator' ||
      (await canAccessProject(admin, resolved.caller.user.id, resolved.caller.role, document.project_id))
    const reviewerOnly = await canReviewDocument(admin, resolved.caller.user.id, id)

    if (
      resolved.caller.role === 'junior_developer' &&
      !hasProjectAccess &&
      !reviewerOnly
    ) {
      return NextResponse.json({ error: 'You do not have access to this project.' }, { status: 403 })
    }

    const { data: revisions } = await admin
      .from('document_revisions')
      .select('id, revision_no, status, content, created_by, created_at, source, uploaded_file_name, uploaded_mime_type, ai_generated, ai_model, ai_model_version, ai_generated_at')
      .eq('document_id', id)
      .order('revision_no', { ascending: true })

    const firstRevision = revisions?.[0] || null
    const currentRevision =
      revisions?.find((r) => r.id === document.current_revision_id) ||
      revisions?.[revisions.length - 1] ||
      null

    const { data: approvals } = await admin
      .from('approvals')
      .select('id, decision, comment, approver_id, approval_date')
      .eq('revision_id', currentRevision?.id || '')
      .order('approval_date', { ascending: false })
      .limit(1)
    const latestApproval = approvals?.[0] || null

    // Review comments live in `reviews` (not only `approvals`); include all
    // revisions because a reviewer edit advances current_revision_id.
    const revisionIds = (revisions || []).map((r) => r.id)
    const { data: reviewRows } = revisionIds.length
      ? await admin
          .from('reviews')
          .select('id, revision_id, reviewer_id, outcome, comment, review_date')
          .in('revision_id', revisionIds)
          .order('review_date', { ascending: false })
      : { data: [] as { id: string; revision_id: string; reviewer_id: string | null; outcome: string; comment: string | null; review_date: string }[] }
    const latestReview = reviewRows?.[0] || null

    const userIds = [
      firstRevision?.created_by,
      currentRevision?.created_by,
      latestApproval?.approver_id,
      latestReview?.reviewer_id,
    ].filter((value): value is string => Boolean(value))
    const { data: profiles } = userIds.length
      ? await admin.from('profiles').select('id, full_name, email').in('id', userIds)
      : { data: [] }
    const nameFor = (userId?: string | null) =>
      profiles?.find((p) => p.id === userId)?.full_name ||
      profiles?.find((p) => p.id === userId)?.email ||
      'Unknown'

    const { data: clientProject } = await admin
      .from('projects')
      .select('id, name, project_reference, client_id, clients(id, name)')
      .eq('id', document.project_id)
      .maybeSingle()

    const canApprove =
      hasProjectAccess &&
      !reviewerOnly &&
      firstRevision?.created_by === resolved.caller.user.id

    return NextResponse.json({
      document: {
        ...document,
        content: currentRevision?.content || '',
        revision_id: currentRevision?.id || null,
        revision_no: currentRevision?.revision_no || null,
        revision_status: currentRevision?.status || document.status,
        source: currentRevision?.source || null,
        ai_generated: Boolean(currentRevision?.ai_generated),
        ai_model: currentRevision?.ai_model || null,
        ai_model_version: currentRevision?.ai_model_version || null,
        ai_generated_at: currentRevision?.ai_generated_at || null,
        uploaded_file_name: currentRevision?.uploaded_file_name || null,
        uploaded_mime_type: currentRevision?.uploaded_mime_type || null,
        created_by_name: nameFor(firstRevision?.created_by),
        last_edited_by_name: nameFor(currentRevision?.created_by),
        last_edited_at: currentRevision?.created_at || null,
        approved_by_name: latestApproval?.decision === 'approved' ? nameFor(latestApproval.approver_id) : null,
        approved_at: latestApproval?.decision === 'approved' ? latestApproval.approval_date : null,
        // rejection_reason is ONLY an actual `approvals.decision='rejected'`;
        // reviewer comments are NOT rejection reasons.
        rejection_reason: latestApproval?.decision === 'rejected' ? latestApproval.comment : null,
        // review_decision mirrors `approvals`; reviewer comment lives in review_comment.
        review_decision: latestApproval?.decision || null,
        // `reviews` reviewer comment (send-for-review note / returned_for_changes comment).
        review_comment: latestReview?.comment || latestApproval?.comment || null,
        reviewed_at: latestReview?.review_date || latestApproval?.approval_date || null,
        reviewer_id: latestReview?.reviewer_id || latestApproval?.approver_id || null,
        // Reviewer-only access shows the sent document, not project details.
        project: hasProjectAccess ? (clientProject || null) : null,
        // Only the person who generated/owns the document can approve or re-edit;
        // reviewer-only access cannot approve/reject.
        can_approve: canApprove,
      },
      can_edit:
        resolved.caller.role === 'senior_dev_pm' ||
        (resolved.caller.role === 'junior_developer' &&
          hasProjectAccess &&
          firstRevision?.created_by === resolved.caller.user.id) ||
        (resolved.caller.role === 'junior_developer' && reviewerOnly),
      // Remove stays limited to drafts the caller created AND to the same
      // narrow project gate the remove route still uses. Only Submit/Upload
      // were widened to every project.
      can_remove:
        (resolved.caller.role === 'senior_dev_pm' ||
          resolved.caller.role === 'junior_developer') &&
        hasProjectAccess,
    })
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Could not load document.'
    return NextResponse.json({ error: msg }, { status: 500 })
  }
}

// PATCH /api/documents/[id] — save in-portal edits as a new editable revision.
export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const denied = await denyBusinessOperation(req)
  if (denied) return denied

  const resolved = await resolveCaller(req)
  if (!resolved.caller) return resolved.response

  try {
    const { id } = await params
    const body = await req.json()
    const content = typeof body?.content === 'string' ? body.content : null
    const title = typeof body?.title === 'string' ? body.title.trim() : null
    if (content === null && !title) {
      return NextResponse.json({ error: 'Provide content or a title to save.' }, { status: 400 })
    }

    const admin = getSupabaseAdmin()
    const { document, error } = await loadDocument(admin, id)
    if (error || !document) {
      return NextResponse.json({ error: 'Document not found.' }, { status: 404 })
    }

    const hasProjectAccess = await canAccessProject(admin, resolved.caller.user.id, resolved.caller.role, document.project_id)
    const reviewerOnly = await canReviewDocument(admin, resolved.caller.user.id, id)
    if (!hasProjectAccess && !reviewerOnly) {
      return NextResponse.json({ error: 'You do not have access to this project.' }, { status: 403 })
    }

    if (document.status === 'approved' || document.status === 'sent_to_client') {
      return NextResponse.json(
        { error: 'Approved documents cannot be edited. Draft a new revision instead.' },
        { status: 409 }
      )
    }

    const { data: revisions } = await admin
      .from('document_revisions')
      .select('id, revision_no, created_by, ai_generated, ai_model, ai_model_version, ai_generated_at')
      .eq('document_id', id)
      .order('revision_no', { ascending: false })

    const firstRevision = revisions?.[revisions.length - 1] || null
    if (
      resolved.caller.role === 'junior_developer' &&
      firstRevision?.created_by !== resolved.caller.user.id &&
      !reviewerOnly
    ) {
      return NextResponse.json(
        { error: 'Junior developers can only edit documents they created or that were sent to them for review.' },
        { status: 403 }
      )
    }

    const currentRevision = revisions?.[0] || null

    const nextRevisionNo = (revisions?.[0]?.revision_no || 0) + 1
    const nextContent = content ?? ''
    const { data: revision, error: revisionError } = await admin
      .from('document_revisions')
      .insert({
        document_id: id,
        revision_no: nextRevisionNo,
        content: nextContent,
        status: 'draft',
        created_by: resolved.caller.user.id,
        ai_generated: Boolean(currentRevision?.ai_generated),
        ai_model: currentRevision?.ai_model || null,
        ai_model_version: currentRevision?.ai_model_version || null,
        ai_generated_at: currentRevision?.ai_generated_at || null,
        source: currentRevision?.ai_generated ? 'ai' : 'manual',
      })
      .select('id, revision_no, content, status')
      .single()
    if (revisionError || !revision) {
      return NextResponse.json({ error: revisionError?.message || 'Could not save revision.' }, { status: 500 })
    }

    await admin.from('documents').update({ current_revision_id: revision.id }).eq('id', id)

    if (title && title !== document.title) {
      const { error: titleError } = await admin
        .from('documents')
        .update({ title })
        .eq('id', id)
      if (titleError) {
        return NextResponse.json({ error: titleError.message }, { status: 500 })
      }
    }

    const { data: versions } = await admin
      .from('document_versions')
      .select('version_no')
      .eq('document_id', id)
      .order('version_no', { ascending: false })
      .limit(1)

    await admin.from('document_versions').insert({
      document_id: id,
      revision_id: revision.id,
      version_no: (versions?.[0]?.version_no || 0) + 1,
      title: title || document.title,
      content: nextContent || null,
      change_summary: 'Edited inside the portal',
      created_by: resolved.caller.user.id,
    })

    await writeAudit(resolved.caller.db, {
      action: 'document.edited',
      entity_type: 'document',
      entity_id: id,
      after_value: { title: title || document.title, revision_no: nextRevisionNo },
    })

    return NextResponse.json({
      message: 'Document saved.',
      revision: { id: revision.id, revision_no: revision.revision_no, content: revision.content },
    })
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Could not save document.'
    return NextResponse.json({ error: msg }, { status: 500 })
  }
}
