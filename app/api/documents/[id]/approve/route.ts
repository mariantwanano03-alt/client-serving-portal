import { NextRequest, NextResponse } from 'next/server'
import { writeAudit } from '@/lib/audit'
import { createClient } from '@supabase/supabase-js'
import { supabase } from '@/lib/supabase'
import { denyBusinessOperation } from '@/lib/authz'
import { getSupabaseAdmin } from '@/lib/supabaseAdmin'
import { canAccessProject } from '@/lib/project-access'

function getAuthenticatedClient(req: NextRequest) {
  const authHeader = req.headers.get('authorization')
  if (authHeader?.startsWith('Bearer ')) {
    const token = authHeader.slice(7)
    return createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
      { global: { headers: { Authorization: `Bearer ${token}` } } }
    )
  }
  return supabase
}

// ─── POST /api/documents/[id]/approve ────────────────────────────────────────
// Approve or reject a pending document version. Any active senior_dev_pm may
// do so; admins and other roles are read-only for this operation.
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const denied = await denyBusinessOperation(req)
  if (denied) return denied
  try {
    const { id } = await params
    const client = getAuthenticatedClient(req)
    const body = await req.json()

    const { data: { user }, error: userError } = await client.auth.getUser()
    if (userError || !user) {
      return NextResponse.json({ error: 'Not authenticated.' }, { status: 401 })
    }

    const { data: profile, error: profileError } = await client
      .from('profiles')
      .select('role, is_active')
      .eq('id', user.id)
      .single()

    if (profileError || !profile) {
      return NextResponse.json({ error: 'Could not load user profile.' }, { status: 401 })
    }

    // No compulsory approval bottleneck: any active, non-client user who can
    // access the project may approve or reject. (Phase 3/4: not senior-only.)
    if (profile.role === 'client') {
      return NextResponse.json(
        { error: 'Clients cannot approve documents.' },
        { status: 403 }
      )
    }
    if (profile.is_active === false) {
      return NextResponse.json(
        { error: 'Your account is not active.' },
        { status: 403 }
      )
    }

    const { decision, comment, revision_id } = body

    if (!decision || !['approved', 'rejected'].includes(decision)) {
      return NextResponse.json({ error: 'Decision must be "approved" or "rejected".' }, { status: 400 })
    }

    // Verify document exists
    const { data: document, error: docError } = await client
      .from('documents')
      .select('id, project_id, title, status, current_revision_id')
      .eq('id', id)
      .single()

    if (docError || !document) {
      return NextResponse.json({ error: 'Document not found.' }, { status: 404 })
    }

    const admin = getSupabaseAdmin()
    if (!(await canAccessProject(admin, user.id, profile.role, document.project_id))) {
      return NextResponse.json({ error: 'You do not have access to this project.' }, { status: 403 })
    }

    // The reviewer can comment, but only the person who generated the document
    // can approve it / carry on (or choose to re-edit instead). Reviewer-only
    // access cannot approve/reject.
    const { data: originalRevision } = await admin
      .from('document_revisions')
      .select('created_by')
      .eq('document_id', id)
      .order('revision_no', { ascending: true })
      .limit(1)
      .maybeSingle()
    if (originalRevision?.created_by !== user.id) {
      return NextResponse.json(
        { error: 'Only the person who generated this document can approve it.' },
        { status: 403 }
      )
    }

    if (document.status !== 'pending_review') {
      return NextResponse.json(
        { error: 'Only documents pending review can be approved or rejected.' },
        { status: 409 }
      )
    }

    const revId = revision_id || document.current_revision_id
    if (!revId) {
      return NextResponse.json({ error: 'Document has no revision to approve.' }, { status: 400 })
    }

    // Idempotency: check if already approved/rejected
    const { data: existingApproval } = await client
      .from('approvals')
      .select('id, decision')
      .eq('revision_id', revId)
      .order('approval_date', { ascending: false })
      .limit(1)
      .maybeSingle()

    if (existingApproval && existingApproval.decision === decision) {
      return NextResponse.json({
        message: `Document already ${decision}.`,
        document_id: id,
        revision_id: revId,
      })
    }

    // Insert approval record. The creator check above is the authority
    // gate; the write uses the service role because project assignment is the
    // maker relationship, not the approver relationship.
    const { error: approvalError } = await admin.from('approvals').insert({
      revision_id: revId,
      approver_id: user.id,
      decision,
      comment: comment || null,
    })

    if (approvalError) {
      return NextResponse.json({ error: approvalError.message }, { status: 500 })
    }

    // Update revision status. The existing sync trigger mirrors this onto the
    // document, and the approval triggers reject any status write that did not
    // go through an approval record.
    const { error: revisionUpdateError } = await client
      .from('document_revisions')
      .update({ status: decision })
      .eq('id', revId)
    if (revisionUpdateError) {
      return NextResponse.json({ error: revisionUpdateError.message }, { status: 500 })
    }

    const newDocStatus = decision === 'approved' ? 'approved' : 'rejected'
    const { error: documentUpdateError } = await client
      .from('documents')
      .update({ status: newDocStatus })
      .eq('id', id)
    if (documentUpdateError) {
      return NextResponse.json({ error: documentUpdateError.message }, { status: 500 })
    }

    // Record document version snapshot
    const { data: revData } = await client
      .from('document_revisions')
      .select('revision_no, content, ai_generated')
      .eq('id', revId)
      .single()

    if (revData) {
      // Get next version number
      const { data: versions } = await client
        .from('document_versions')
        .select('version_no')
        .eq('document_id', id)
        .order('version_no', { ascending: false })
        .limit(1)

      const nextVersion = (versions?.[0]?.version_no || 0) + 1

      await client.from('document_versions').insert({
        document_id: id,
        revision_id: revId,
        version_no: nextVersion,
        title: document.title,
        content: revData.content || null,
        change_summary: `${decision}: ${comment || 'No comment'}`,
        created_by: user.id,
      })
    }

    // Audit entry
    await writeAudit(client, {
      action: `document.${decision}`,
      entity_type: 'document',
      entity_id: id,
      after_value: {
        decision,
        revision_id: revId,
        comment,
        project_id: document.project_id,
      },
    })

    return NextResponse.json({
      message: `Document ${decision}.`,
      document_id: id,
      revision_id: revId,
      decision,
    })
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Unknown error'
    return NextResponse.json({ error: msg }, { status: 500 })
  }
}
