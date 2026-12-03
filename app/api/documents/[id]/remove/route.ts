import { NextResponse } from 'next/server'
import { denyBusinessOperation, resolveCaller } from '@/lib/authz'
import { getSupabaseAdmin } from '@/lib/supabaseAdmin'
import { canAccessProject } from '@/lib/project-access'
import { writeAudit } from '@/lib/audit'

type DocumentRow = {
  id: string
  project_id: string
  title: string
  type: string | null
  status: string
  deleted_at?: string | null
}

type RevisionRow = {
  id: string
  created_by: string | null
  status: string | null
}

// POST /api/documents/[id]/remove — soft-remove an untouched draft only.
export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const denied = await denyBusinessOperation(req)
  if (denied) return denied

  const resolved = await resolveCaller(req)
  if (!resolved.caller) return resolved.response

  try {
    const { id } = await params
    const admin = getSupabaseAdmin()

    const { data: rawDocument, error: documentError } = await admin
      .from('documents')
      .select('*')
      .eq('id', id)
      .maybeSingle()
    if (documentError || !rawDocument) {
      return NextResponse.json({ error: 'Document not found.' }, { status: 404 })
    }

    const document = rawDocument as DocumentRow
    if (document.deleted_at) {
      return NextResponse.json({ error: 'Document not found.' }, { status: 404 })
    }

    if (
      !(await canAccessProject(admin, resolved.caller.user.id, resolved.caller.role, document.project_id))
    ) {
      return NextResponse.json({ error: 'You do not have access to this project.' }, { status: 403 })
    }

    // Strict flow: Remove button is always visible; removal only succeeds on
    // an APPROVED document. No separate draft/review/approved-revision checks.
    if (document.status !== 'draft' && document.status !== 'pending_review') {
      return NextResponse.json({ error: 'Only draft or in-review documents can be removed.' }, { status: 409 })
    }

    // Role rules: Senior Dev / PM and Junior Developer with project access.
    // Administrator and client are blocked.
    const callerRole = resolved.caller.role
    if (callerRole === 'administrator' || callerRole === 'client') {
      return NextResponse.json({ error: 'Not authorized.' }, { status: 403 })
    }
    if (callerRole !== 'senior_dev_pm' && callerRole !== 'junior_developer') {
      return NextResponse.json({ error: 'Not authorized.' }, { status: 403 })
    }

    const removedAt = new Date().toISOString()
    const { data: updated, error: updateError } = await admin
      .from('documents')
      .update({ deleted_at: removedAt, deleted_by: resolved.caller.user.id })
      .eq('id', id)
      .eq('status', document.status)
      .select('id')
      .maybeSingle()
    if (updateError) {
      return NextResponse.json({ error: updateError.message }, { status: 500 })
    }
    if (!updated) {
      return NextResponse.json({ error: 'Only draft or in-review documents can be removed.' }, { status: 409 })
    }

    await writeAudit(resolved.caller.db, {
      action: 'document.removed',
      entity_type: 'document',
      entity_id: id,
      before_value: { title: document.title, type: document.type, status: document.status },
      after_value: { project_id: document.project_id, deleted_at: removedAt },
    })

    return NextResponse.json({ message: 'Draft removed.' })
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Could not remove document.'
    return NextResponse.json({ error: msg }, { status: 500 })
  }
}
